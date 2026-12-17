import type { Account } from "@prisma/client";
import { db } from "../db.js";
import { providerById, type RefreshedToken } from "../oauth/providers.js";
import { decrypt, encrypt } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { logActivity } from "./activity.js";

const log = logger("tokens");

/**
 * Token OAuth disimpan terenkripsi dengan awalan "enc:". Token lama yang diisi manual
 * (tanpa awalan) tetap terbaca apa adanya.
 */
const PREFIX = "enc:";
export const sealToken = (t: string | null | undefined) => (t ? PREFIX + encrypt(t) : null);
export const openToken = (t: string | null | undefined) => (!t ? null : t.startsWith(PREFIX) ? decrypt(t.slice(PREFIX.length)) : t);

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Token berumur pendek (TikTok, X: 2 jam) diperbarui bila sisa umurnya kurang dari ini. */
const SHORT_MARGIN = 10 * MIN;
/** Token 60 hari (Instagram, Threads) diperbarui saat sisa umurnya kurang dari ini. */
const LONG_MARGIN = 20 * DAY;

/** Perbarui token satu akun lewat provider-nya dan simpan. Melempar error bila gagal. */
async function refreshAccount(acc: Account): Promise<Account> {
  const provider = providerById(acc.oauthProvider);
  if (!provider?.refresh) return acc;
  let fresh: RefreshedToken;
  try {
    fresh = await provider.refresh({ accessToken: openToken(acc.accessToken) ?? "", refreshToken: openToken(acc.refreshToken) });
  } catch (err) {
    const msg = `Token ${provider.label} tidak bisa diperbarui. Tekan "Hubungkan ulang" pada akun ini.`;
    await db.account.update({ where: { id: acc.id }, data: { sessionStatus: "expired", sessionMessage: msg } });
    await logActivity(null, "account.expired", `${acc.platform} · ${acc.name}: ${(err as Error).message}`, "warn");
    throw new Error(msg);
  }
  return db.account.update({
    where: { id: acc.id },
    data: {
      accessToken: sealToken(fresh.accessToken),
      ...(fresh.refreshToken !== undefined ? { refreshToken: sealToken(fresh.refreshToken) } : {}),
      ...(fresh.tokenExpiresAt !== undefined ? { tokenExpiresAt: fresh.tokenExpiresAt } : {}),
      ...(fresh.refreshExpiresAt !== undefined ? { refreshExpiresAt: fresh.refreshExpiresAt } : {}),
      sessionStatus: "active",
      sessionMessage: null,
      sessionCheckedAt: new Date(),
    },
  });
}

const needsRefresh = (acc: Account, margin: number) =>
  Boolean(acc.oauthProvider && acc.tokenExpiresAt && acc.tokenExpiresAt.getTime() - Date.now() < margin);

/** Token akses yang siap dipakai untuk memposting; diperbarui dulu bila hampir habis. */
export async function accessTokenFor(acc: Account): Promise<string> {
  const ready = needsRefresh(acc, SHORT_MARGIN) ? await refreshAccount(acc) : acc;
  return openToken(ready.accessToken) ?? "";
}

/**
 * Pemeliharaan berkala: token 60 hari diperbarui sebelum habis, dan refresh token TikTok
 * (180 hari, berganti tiap refresh) dijaga tetap hidup walau akun jarang dipakai memposting.
 */
export async function refreshDueTokens() {
  const accounts = await db.account.findMany({ where: { authType: "token", oauthProvider: { not: null } } });
  for (const acc of accounts) {
    const longLived = acc.oauthProvider === "instagram_login" || acc.oauthProvider === "threads";
    const refreshAging = acc.refreshExpiresAt && acc.refreshExpiresAt.getTime() - Date.now() < 30 * DAY;
    if (!(longLived ? needsRefresh(acc, LONG_MARGIN) : refreshAging)) continue;
    await refreshAccount(acc).catch((err) => log.warn(`refresh ${acc.platform}/${acc.name}: ${(err as Error).message}`));
  }
}

let timer: NodeJS.Timeout | undefined;
export function startTokenRefresher() {
  if (timer) return;
  const run = () => refreshDueTokens().catch((err) => log.error("refresher", err));
  setTimeout(run, 30_000);
  timer = setInterval(run, 6 * 60 * MIN);
}
