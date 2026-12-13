import type { Locator, Page } from "playwright";

/** Error dari otomasi browser. retryable=false untuk masalah yang tidak hilang dengan dicoba ulang. */
export class BrowserError extends Error {
  constructor(
    message: string,
    public retryable = true,
    /** true kalau sesi/cookie tidak berlaku lagi */
    public sessionInvalid = false,
  ) {
    super(message);
  }
}

export type LoginState = "active" | "expired" | "checkpoint";

/** Kata yang sering muncul di URL saat platform meminta verifikasi manual. */
const CHECKPOINT_URL = /challenge|checkpoint|two_factor|suspended|captcha|verify/i;

/**
 * Buka `url` lalu tentukan status login:
 * - URL berisi pola login / login form muncul → expired
 * - URL verifikasi → checkpoint (harus diselesaikan manual di browser biasa)
 * - indikator "sudah login" muncul → active
 */
export async function detectLogin(
  page: Page,
  url: string,
  opts: {
    loggedIn: Locator;
    loginUrl: RegExp;
    /** penanda halaman belum login (mis. tombol "Log in") untuk situs yang tidak redirect ke URL login */
    loggedOut?: Locator;
    timeoutMs?: number;
  },
): Promise<LoginState> {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
  } catch (err) {
    if (/ERR_HTTP_RESPONSE_CODE_FAILURE/.test((err as Error).message))
      throw new BrowserError(
        "Platform menolak browser headless (HTTP 403). Jalankan dengan HEADLESS=false atau pakai token API resmi untuk platform ini.",
        false,
      );
    throw new BrowserError(`Gagal membuka ${new URL(url).host}: ${(err as Error).message.split("\n")[0]}`);
  }
  const deadline = Date.now() + (opts.timeoutMs ?? 25_000);
  while (Date.now() < deadline) {
    const current = page.url();
    if (CHECKPOINT_URL.test(current)) return "checkpoint";
    if (opts.loginUrl.test(current)) return "expired";
    // filter visible: halaman sering punya elemen kembar yang tersembunyi
    if (await opts.loggedIn.filter({ visible: true }).count().catch(() => 0)) return "active";
    if (opts.loggedOut && (await opts.loggedOut.filter({ visible: true }).count().catch(() => 0))) return "expired";
    await page.waitForTimeout(250);
  }
  return "expired";
}

export function ensureLoggedIn(state: LoginState): void {
  if (state === "expired")
    throw new BrowserError("Sesi kedaluwarsa: tempel ulang cookie akun ini", false, true);
  if (state === "checkpoint")
    throw new BrowserError(
      "Platform meminta verifikasi (checkpoint/captcha). Selesaikan manual di browser biasa, lalu perbarui cookie.",
      false,
      true,
    );
}

/** Klik elemen pertama yang terlihat dari beberapa kandidat (UI sering beda per bahasa/versi). */
export async function clickFirst(page: Page, candidates: Locator[], what: string, timeoutMs = 15_000) {
  const loc = await waitFirst(page, candidates, what, timeoutMs);
  await loc.click();
  return loc;
}

/**
 * Tunggu salah satu kandidat terlihat. Berbasis event (Playwright memeriksa tiap frame), jadi lanjut
 * begitu elemen muncul, tanpa jeda polling tetap.
 */
export async function waitFirst(_page: Page, candidates: Locator[], what: string, timeoutMs = 15_000) {
  const any = candidates.reduce((a, b) => a.or(b)).filter({ visible: true }).first();
  try {
    await any.waitFor({ state: "visible", timeout: timeoutMs });
    return any;
  } catch {
    throw new BrowserError(`Tidak menemukan ${what} di halaman (UI platform mungkin berubah)`);
  }
}

/** Coba klik kalau ada, abaikan kalau tidak muncul (mis. popup opsional). */
export async function clickIfPresent(page: Page, candidates: Locator[], timeoutMs = 3000) {
  try {
    await clickFirst(page, candidates, "popup", timeoutMs);
    return true;
  } catch {
    return false;
  }
}

/** Ketik teks multi-baris ke editor (textarea/contenteditable), mendukung emoji. */
export async function typeText(page: Page, target: Locator, text: string) {
  await target.click();
  const lines = text.split("\n");
  for (const [i, line] of lines.entries()) {
    if (line) await page.keyboard.insertText(line);
    if (i < lines.length - 1) await page.keyboard.press("Shift+Enter");
  }
}

/** Tunggu tombol bisa diklik (mis. setelah upload video selesai). */
export async function waitEnabled(page: Page, loc: Locator, what: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const el = loc.first();
    const disabled =
      (await el.isDisabled().catch(() => true)) || (await el.getAttribute("aria-disabled").catch(() => null)) === "true";
    if (!disabled) return el;
    await page.waitForTimeout(250);
  }
  throw new BrowserError(`${what} tidak kunjung aktif (upload terlalu lama?)`);
}

/**
 * Cari tautan di sidebar kiri (posisi x < maxLeft) yang href-nya cocok dengan pola,
 * mis. tautan profil. Mengembalikan URL absolut atau null.
 */
export async function sidebarHref(page: Page, pattern: RegExp, exclude: string[] = [], maxLeft = 140): Promise<string | null> {
  const links = await page
    .locator("a[href]")
    .evaluateAll((els) => els.map((e) => [e.getAttribute("href") ?? "", e.getBoundingClientRect().left] as const))
    .catch(() => [] as (readonly [string, number])[]);
  const hit = links.find(([href, left]) => left < maxLeft && pattern.test(href) && !exclude.includes(href));
  return hit ? new URL(hit[0], page.url()).toString() : null;
}

/** Regex nama tombol dalam bahasa Inggris & Indonesia. */
export const t = (...words: string[]) => new RegExp(`^\\s*(${words.join("|")})\\s*$`, "i");
