import type { Account } from "@prisma/client";
import { BrowserError } from "../browser/helpers.js";
import { getDriver } from "../browser/registry.js";
import { step, timeSteps } from "../browser/timing.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { getAdapter } from "../platforms/registry.js";
import { accessTokenFor } from "./tokens.js";
import type { MediaItem, PublishInput, PublishResult } from "../platforms/types.js";
import { ApiError } from "../utils/http.js";
import { logger } from "../utils/logger.js";
import { logActivity } from "./activity.js";
import { publishViaBrowser, type BrowserPublishOutcome } from "./browserSession.js";

const log = logger("publisher");

/** Validator sesuai cara login akun: cookie → driver browser, token → adapter API. */
export function validatorFor(account: Pick<Account, "platform" | "authType">) {
  return account.authType === "token" ? getAdapter(account.platform) : getDriver(account.platform);
}

/**
 * Mengunggah satu Post ke semua target-nya. Tiap platform berjalan di latar belakang dan
 * berdiri sendiri: gagal di satu platform tidak membatalkan platform lain.
 * Jumlah browser yang jalan bersamaan dibatasi BROWSER_CONCURRENCY.
 */
export async function publishPost(postId: string): Promise<void> {
  const post = await db.post.findUnique({
    where: { id: postId },
    include: { targets: { include: { account: true } } },
  });
  if (!post) return;

  const media = JSON.parse(post.mediaJson) as MediaItem[];
  const postLabel = `"${post.title || post.caption.slice(0, 40) || "Tanpa judul"}"`;
  const pending = post.targets.filter((t) => t.status !== "published" && t.attempts < config.maxAttempts);

  await Promise.all(
    pending.map(async (target) => {
      const account = target.account;
      const input: PublishInput = { caption: post.caption, media, options: JSON.parse(target.optionsJson) };

      await db.postTarget.update({
        where: { id: target.id },
        data: {
          status: "publishing",
          attempts: { increment: 1 },
          startedAt: new Date(),
          finishedAt: null,
          step: "Menunggu giliran",
          stepsJson: "[]",
        },
      });

      // Langkah yang sedang berjalan ditulis ke DB (berurutan) supaya dasbor bisa menampilkannya langsung
      let stepWrite = Promise.resolve();
      const timer = timeSteps((name) => {
        stepWrite = stepWrite.then(() =>
          db.postTarget.update({ where: { id: target.id }, data: { step: name } }).then(
            () => {},
            () => {},
          ),
        );
      });
      const { result, error, screenshot } = await timer.run(() => runTarget(account, input, target.id));
      const steps = timer.finish();
      await stepWrite;
      const timing = { finishedAt: new Date(), step: null, stepsJson: JSON.stringify(steps) };
      const total = steps.reduce((a, s) => a + s.ms, 0) / 1000;
      log.info(
        `${account.platform}/${account.name} ${total.toFixed(1)}s: ${steps.map((s) => `${s.name} ${(s.ms / 1000).toFixed(1)}s`).join(" · ")}`,
      );

      if (result) {
        await db.postTarget.update({
          where: { id: target.id },
          data: {
            status: "published",
            externalId: result.externalId,
            url: result.url,
            error: null,
            screenshot: null,
            publishedAt: new Date(),
            ...timing,
          },
        });
        log.info(`OK ${account.platform} post=${post.id} id=${result.externalId}`);
        await logActivity(
          null,
          config.dryRun ? "publish.tested" : "publish.success",
          `${postLabel} → ${account.platform} · ${account.name}${config.dryRun ? " (mode uji)" : ""}`,
        );
        return;
      }

      const retryable =
        error instanceof ApiError || error instanceof BrowserError ? error.retryable : true;
      const detail = error instanceof ApiError && error.body ? JSON.stringify(error.body) : "";
      const message = `${error?.message.split("\n")[0] ?? "Gagal"} ${detail}`.trim();
      await db.postTarget.update({
        where: { id: target.id },
        data: {
          status: "failed",
          error: message,
          screenshot: screenshot ?? null,
          ...timing,
          // kalau bukan error sementara, jangan dicoba ulang
          ...(retryable ? {} : { attempts: config.maxAttempts }),
        },
      });
      log.error(`GAGAL ${account.platform} post=${post.id}: ${message}`);
      await logActivity(null, "publish.failed", `${postLabel} → ${account.platform} · ${account.name}: ${message}`, "error");
    }),
  );

  await finalizePost(post.id);
}

/** Unggah ke satu akun; tidak melempar error. Dijalankan di dalam pencatat langkah (timeSteps). */
async function runTarget(account: Account, input: PublishInput, targetId: string): Promise<BrowserPublishOutcome> {
  const errors = validatorFor(account).validate(input);
  if (errors.length) return { error: new ApiError(errors.join("; "), 400, null, false) };
  // mode token tidak punya cara cek sesi tanpa memposting, jadi cukup disimulasikan
  if (account.authType === "token" && config.dryRun) return { result: { externalId: `dry-run-${Date.now()}` } };
  if (account.authType === "token") {
    step("Mengirim lewat API");
    try {
      const accessToken = await accessTokenFor(account);
      const result: PublishResult = await getAdapter(account.platform).publish(
        { externalId: account.externalId, accessToken, provider: account.oauthProvider },
        input,
      );
      return { result };
    } catch (err) {
      return { error: err as Error };
    }
  }
  // mode cookie: di DRY_RUN browser tetap membuka platform & mengecek sesi, lalu berhenti sebelum posting
  return publishViaBrowser(account, input, targetId, config.dryRun);
}

/** Hitung status akhir Post; jadwalkan ulang kalau masih ada target yang bisa di-retry. */
async function finalizePost(postId: string) {
  const targets = await db.postTarget.findMany({ where: { postId } });
  const published = targets.filter((t) => t.status === "published").length;
  const retryable = targets.filter((t) => t.status === "failed" && t.attempts < config.maxAttempts);

  if (retryable.length) {
    const maxAttempt = Math.max(...retryable.map((t) => t.attempts));
    const backoffMs = 60_000 * 2 ** (maxAttempt - 1); // 1m, 2m, 4m, ...
    await db.post.update({
      where: { id: postId },
      data: { status: "scheduled", scheduledAt: new Date(Date.now() + backoffMs) },
    });
    log.warn(`post=${postId} dijadwalkan retry dalam ${backoffMs / 1000}s`);
    return;
  }

  const status = published === targets.length ? "done" : published === 0 ? "failed" : "partial";
  await db.post.update({ where: { id: postId }, data: { status } });
}
