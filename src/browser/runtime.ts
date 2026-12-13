import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { config } from "../config.js";
import type { MediaItem } from "../platforms/types.js";
import { localUploadPath } from "../services/uploads.js";
import { logger } from "../utils/logger.js";
import type { StoredCookie } from "./cookies.js";
import { step } from "./timing.js";

const log = logger("browser");

// ---------- Browser dipakai bersama, tiap akun dapat context terpisah ----------
// "headless"  = tanpa jendela sama sekali (default)
// "minimized" = Chrome sungguhan (untuk platform yang menolak headless) yang dibuka di luar layar lalu
//               diperkecil, sehingga tidak pernah tampil di desktop
// "visible"   = jendela terlihat (HEADLESS=false, untuk debugging)

type Mode = "headless" | "minimized" | "visible";
const browsers = new Map<Mode, Promise<Browser>>();

export function modeFor(platform: string): Mode {
  if (!config.browser.headless) return "visible";
  return config.browser.minimizedPlatforms.includes(platform) ? "minimized" : "headless";
}

function getBrowser(mode: Mode): Promise<Browser> {
  let p = browsers.get(mode);
  if (!p) {
    log.info(`menjalankan browser (mode=${mode}, channel=${config.browser.channel || "chromium"})`);
    p = chromium
      .launch({
        headless: mode === "headless",
        channel: config.browser.channel || undefined,
        args:
          mode === "minimized"
            ? [
                // Semua jendela dibuat di luar area layar sejak awal: tidak ada kilasan jendela di desktop
                "--window-position=-32000,-32000",
                "--start-minimized",
                // Jendela tersembunyi tetap bekerja penuh (tidak diperlambat Chrome)
                "--disable-backgrounding-occluded-windows",
                "--disable-renderer-backgrounding",
                "--disable-background-timer-throttling",
              ]
            : [],
      })
      .then((b) => {
        b.on("disconnected", () => browsers.delete(mode));
        return b;
      })
      .catch((err) => {
        browsers.delete(mode);
        throw err;
      });
    browsers.set(mode, p);
  }
  return p;
}

export async function closeBrowser() {
  await Promise.all([...browsers.values()].map(async (p) => (await p).close().catch(() => {})));
  browsers.clear();
}

/** Perkecil jendela halaman ini (tiap context baru membuka jendela sendiri). */
async function minimize(page: Page) {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
    await cdp.detach();
  } catch (err) {
    log.warn(`gagal memperkecil jendela: ${(err as Error).message}`);
  }
}

// ---------- Batasi jumlah browser yang jalan bersamaan ----------
// Platform berbeda boleh jalan bersamaan (hingga BROWSER_CONCURRENCY), tetapi akun-akun dari platform
// yang SAMA diproses bergantian: unggahan serentak dari satu IP ke satu platform terlihat seperti spam
// dan memicu verifikasi/captcha (sering terjadi di Instagram).

let active = 0;
const waiting: { platform: string; resolve: () => void }[] = [];
const busyPlatforms = new Map<string, number>();

function tryStart(platform: string) {
  if (active >= config.browser.concurrency || (busyPlatforms.get(platform) ?? 0) >= config.browser.perPlatform) return false;
  active++;
  busyPlatforms.set(platform, (busyPlatforms.get(platform) ?? 0) + 1);
  return true;
}
async function acquire(platform: string) {
  if (tryStart(platform)) return;
  await new Promise<void>((resolve) => waiting.push({ platform, resolve }));
}
function release(platform: string) {
  active--;
  busyPlatforms.set(platform, Math.max(0, (busyPlatforms.get(platform) ?? 1) - 1));
  // Jalankan antrean pertama yang platformnya sedang bebas
  for (let i = 0; i < waiting.length; i++) {
    if (tryStart(waiting[i].platform)) {
      const [w] = waiting.splice(i, 1);
      w.resolve();
      i--;
    }
  }
}

/**
 * Buka halaman dengan cookie akun, jalankan `fn`, lalu kembalikan cookie terbaru
 * (platform sering memperbarui cookie sesi; menyimpannya membuat login awet lebih lama).
 */
export async function withAccountPage<T>(
  platform: string,
  cookies: StoredCookie[],
  fn: (page: Page) => Promise<T>,
  /** background: pekerjaan rutin (mis. insight) tidak memunculkan jendela; mode "visible" diganti "minimized". */
  opts: { background?: boolean } = {},
): Promise<{ result: T; cookies: StoredCookie[] }> {
  step("Menunggu giliran browser");
  await acquire(platform);
  step("Membuka browser");
  const base = modeFor(platform);
  const mode: Mode = opts.background && base === "visible" ? "minimized" : base;
  const browser = await getBrowser(mode).catch((e) => {
    release(platform);
    throw e;
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
  });
  try {
    await context.addCookies(cookies);
    const page = await context.newPage();
    if (mode === "minimized") await minimize(page);
    page.setDefaultTimeout(30_000);
    const result = await fn(page);
    const updated = (await context.cookies()) as StoredCookie[];
    return { result, cookies: updated.length ? updated : cookies };
  } finally {
    await context.close().catch(() => {});
    release(platform);
  }
}

// ---------- Media: unduh URL ke file lokal (browser upload butuh file) ----------

const EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
};

export async function downloadMedia(media: MediaItem[]): Promise<{ files: string[]; cleanup: () => Promise<void> }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sau-"));
  const files: string[] = [];
  try {
    for (const [i, m] of media.entries()) {
      // File hasil upload dashboard sudah ada di disk: pakai langsung
      const local = localUploadPath(m.url);
      if (local) {
        if (!(await fs.stat(local).catch(() => null))) throw new Error(`File upload tidak ditemukan: ${m.url}`);
        files.push(path.resolve(local));
        continue;
      }
      const res = await fetch(m.url);
      if (!res.ok) throw new Error(`Gagal mengunduh media (${res.status}): ${m.url}`);
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
      const ext = EXT[type] ?? (path.extname(new URL(m.url).pathname) || (m.type === "video" ? ".mp4" : ".jpg"));
      const file = path.join(dir, `media-${i}${ext}`);
      await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
      files.push(file);
    }
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
  return { files, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

// ---------- Screenshot untuk debugging ----------

export async function saveScreenshot(page: Page, name: string): Promise<string | undefined> {
  try {
    const dir = path.join(config.dataDir, "screenshots");
    await fs.mkdir(dir, { recursive: true });
    const file = `${name}-${Date.now()}.png`;
    await page.screenshot({ path: path.join(dir, file), fullPage: false });
    return file;
  } catch {
    return undefined;
  }
}
