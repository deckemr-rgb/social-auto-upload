import type { Account } from "@prisma/client";
import type { Page } from "playwright";
import { deriveAccountId, type StoredCookie } from "../browser/cookies.js";
import { logActivity } from "./activity.js";
import type { Platform } from "../platforms/types.js";
import { BrowserError, ensureLoggedIn } from "../browser/helpers.js";
import { getDriver } from "../browser/registry.js";
import { step } from "../browser/timing.js";
import { downloadMedia, saveScreenshot, withAccountPage } from "../browser/runtime.js";
import { db } from "../db.js";
import type { PublishInput, PublishResult } from "../platforms/types.js";
import { decrypt, encrypt } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";

const log = logger("session");

function loadCookies(account: Account): StoredCookie[] {
  if (!account.cookiesEnc) throw new BrowserError("Akun ini belum punya cookie", false, true);
  return JSON.parse(decrypt(account.cookiesEnc));
}

async function saveCookies(accountId: string, cookies: StoredCookie[]) {
  await db.account.update({ where: { id: accountId }, data: { cookiesEnc: encrypt(JSON.stringify(cookies)) } });
}

/**
 * Akun yang didaftarkan hanya dengan cookie utama mendapat ID sementara "h-…". Setelah login,
 * platform biasanya mengirim cookie berisi ID asli (twid, uid_tt, ds_user_id): pakai itu, kecuali
 * ID tersebut sudah dipakai akun lain.
 */
async function refreshExternalId(account: Account, cookies: StoredCookie[]) {
  if (!account.externalId.startsWith("h-")) return;
  const real = deriveAccountId(account.platform as Platform, cookies);
  if (real.startsWith("h-") || real === account.externalId) return;
  const taken = await db.account.findUnique({
    where: { platform_externalId: { platform: account.platform, externalId: real } },
  });
  if (taken) return;
  await db.account.update({ where: { id: account.id }, data: { externalId: real } });
  log.info(`${account.platform}/${account.name}: ID akun diperbarui ${account.externalId} -> ${real}`);
}

/** Tautan profil: dari halaman (driver) bila ada, kalau tidak dibentuk dari ID akun bila platformnya mendukung. */
async function readProfileUrl(platform: string, page: Page): Promise<string | null> {
  try {
    return (await getDriver(platform).profileUrl?.(page)) ?? null;
  } catch {
    return null;
  }
}

/** Catat perubahan status sesi yang penting (mis. aktif → kedaluwarsa) sebagai peringatan. */
async function noteSessionChange(account: Account, status: string, message: string | null, automatic: boolean) {
  const label = `${account.platform} · ${account.name}`;
  if (status === "expired" && account.sessionStatus !== "expired")
    await logActivity(null, "account.expired", `Sesi ${label} kedaluwarsa${automatic ? " (pemeriksaan otomatis)" : ""}: ${message ?? ""}`, "warn");
  else if (status === "error" && account.sessionStatus !== "error")
    await logActivity(null, "account.error", `Sesi ${label} gagal diperiksa: ${message ?? ""}`, "warn");
  else if (status === "active" && ["expired", "error"].includes(account.sessionStatus))
    await logActivity(null, "account.restored", `Sesi ${label} kembali aktif`);
}

/** Buka platform dengan cookie akun dan perbarui status sesinya. Tidak memposting apa pun. */
export async function checkSession(accountId: string, opts: { automatic?: boolean } = {}) {
  const account = await db.account.findUniqueOrThrow({ where: { id: accountId } });
  const driver = getDriver(account.platform);
  await db.account.update({ where: { id: accountId }, data: { sessionStatus: "checking", sessionMessage: null } });

  try {
    const { result, cookies } = await withAccountPage(account.platform, loadCookies(account), async (page) => {
      const state = await driver.checkLogin(page);
      return { state, profileUrl: state === "active" ? await readProfileUrl(account.platform, page) : null };
    });
    const { state } = result;
    const status = state === "active" ? "active" : "expired";
    const message =
      state === "checkpoint"
        ? "Platform meminta verifikasi. Selesaikan di browser biasa lalu tempel ulang cookie."
        : state === "expired"
          ? "Cookie tidak berlaku. Tempel ulang cookie terbaru."
          : null;
    await db.account.update({
      where: { id: accountId },
      data: {
        sessionStatus: status,
        sessionMessage: message,
        sessionCheckedAt: new Date(),
        ...(result.profileUrl ? { profileUrl: result.profileUrl } : {}),
      },
    });
    if (state === "active") {
      await saveCookies(accountId, cookies);
      await refreshExternalId(account, cookies);
    }
    await noteSessionChange(account, status, message, Boolean(opts.automatic));
    log.info(`${account.platform}/${account.name}: ${state}`);
    return { status, message };
  } catch (err) {
    const message = (err as Error).message.split("\n")[0];
    await db.account.update({
      where: { id: accountId },
      data: { sessionStatus: "error", sessionMessage: message, sessionCheckedAt: new Date() },
    });
    await noteSessionChange(account, "error", message, Boolean(opts.automatic));
    log.error(`${account.platform}/${account.name}: ${message}`);
    return { status: "error", message };
  }
}

export interface BrowserPublishOutcome {
  result?: PublishResult;
  error?: BrowserError | Error;
  screenshot?: string;
}

/**
 * Unggah satu target lewat browser headless. Tidak melempar error: hasil & screenshot dikembalikan.
 * dryRun: media disiapkan dan sesi dicek seperti biasa, tapi berhenti sebelum benar-benar memposting.
 */
export async function publishViaBrowser(
  account: Account,
  input: PublishInput,
  targetId: string,
  dryRun = false,
): Promise<BrowserPublishOutcome> {
  const driver = getDriver(account.platform);
  let media: Awaited<ReturnType<typeof downloadMedia>> | undefined;
  try {
    step("Menyiapkan materi");
    media = await downloadMedia(input.media);
    const files = media.files;
    const { result, cookies } = await withAccountPage(account.platform, loadCookies(account), async (page): Promise<BrowserPublishOutcome> => {
      try {
        step("Membuka platform & cek login");
        ensureLoggedIn(await driver.checkLogin(page));
        // Mumpung sudah di halaman yang login: perbarui tautan profil (dipakai di riwayat publikasi)
        const profileUrl = await readProfileUrl(account.platform, page);
        if (profileUrl && profileUrl !== account.profileUrl)
          await db.account.update({ where: { id: account.id }, data: { profileUrl } }).catch(() => {});
        if (dryRun) return { result: { externalId: `dry-run-${Date.now()}` } };
        step("Mengunggah");
        const published = await driver.publish(page, input, files);
        step("Menyimpan sesi");
        return { result: published };
      } catch (err) {
        return { error: err as Error, screenshot: await saveScreenshot(page, `${account.platform}-${targetId}`) };
      }
    });

    if (result.error instanceof BrowserError && result.error.sessionInvalid) {
      await db.account.update({
        where: { id: account.id },
        data: { sessionStatus: "expired", sessionMessage: result.error.message, sessionCheckedAt: new Date() },
      });
      await noteSessionChange(account, "expired", result.error.message, false);
    } else {
      await saveCookies(account.id, cookies);
      if (result.result)
        await db.account.update({
          where: { id: account.id },
          data: { sessionStatus: "active", sessionMessage: null, sessionCheckedAt: new Date() },
        });
    }
    return result;
  } catch (err) {
    return { error: err as Error };
  } finally {
    await media?.cleanup();
  }
}
