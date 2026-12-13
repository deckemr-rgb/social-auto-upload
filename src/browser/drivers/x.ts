import type { Locator, Page } from "playwright";
import { config } from "../../config.js";
import { validateByCapabilities } from "../../platforms/base.js";
import type { PublishInput } from "../../platforms/types.js";
import { detectLogin, t, typeText, waitEnabled, waitFirst } from "../helpers.js";
import type { BrowserDriver } from "../types.js";

/**
 * x.com/compose/post: tulis teks → lampirkan media → Posting.
 * Sejak akhir 2026 X membuang hampir semua data-testid, jadi selektor memakai href, aria-label
 * dan teks tombol (Inggris & Indonesia). Selektor data-testid lama tetap disertakan sebagai cadangan.
 */
export const xDriver: BrowserDriver = {
  platform: "x",
  capabilities: {
    maxCaptionLength: 280, // akun Premium bisa lebih panjang
    maxMedia: 4,
    supportsTextOnly: true,
    supportsImage: true,
    supportsVideo: true,
  },

  validate(input: PublishInput) {
    const errors = validateByCapabilities(this.capabilities, input);
    if (input.media.some((m) => m.type === "video") && input.media.length > 1)
      errors.push("X: video tidak bisa digabung dengan media lain");
    return errors;
  },

  checkLogin(page: Page) {
    return detectLogin(page, "https://x.com/home", {
      // Tautan "Post" di sidebar & tombol menu akun hanya ada saat login
      loggedIn: page.locator(
        [
          'nav a[href="/compose/post"]',
          'button[aria-label="Menu akun"]',
          'button[aria-label="Account menu"]',
          '[data-testid="SideNav_NewTweet_Button"]',
          '[data-testid="AppTabBar_Home_Link"]',
        ].join(", "),
      ),
      loginUrl: /\/i\/flow\/login|\/login/,
      loggedOut: page
        .locator('a[href="/login"], a[href="/i/flow/login"], [data-testid="loginButton"], input[autocomplete="username"]')
        .or(page.getByRole("link", { name: t("Masuk", "Log in", "Sign in") })),
    });
  },

  async profileUrl(page) {
    const href = await page
      .locator('a[aria-label="Profil"], a[aria-label="Profile"]')
      .first()
      .getAttribute("href", { timeout: 3000 })
      .catch(() => null);
    return href ? new URL(href, "https://x.com").toString() : null;
  },

  async publish(page, input, files) {
    const { postButton, textbox } = await prepareXPost(page, input, files);
    await postButton.click();

    // Berhasil = dialog tulis tertutup; toast "Postingan Anda telah dikirim" kadang berisi link ke post
    const link = page.locator('[role="alert"] a[href*="/status/"], [data-testid="toast"] a[href*="/status/"]');
    await Promise.race([
      link.first().waitFor({ timeout: config.browser.publishTimeoutMs }),
      textbox.waitFor({ state: "detached", timeout: config.browser.publishTimeoutMs }),
    ]);
    const href = await link.first().getAttribute("href", { timeout: 5000 }).catch(() => null);
    const id = href?.match(/status\/(\d+)/)?.[1];
    return id ? { externalId: id, url: `https://x.com${href}` } : { externalId: `x-web-${Date.now()}` };
  },
};

/**
 * Buka halaman tulis post, isi teks & lampirkan media, lalu tunggu tombol Posting aktif.
 * Belum memposting: pemanggil yang mengklik tombolnya (dipakai juga untuk uji tanpa posting).
 */
export async function prepareXPost(
  page: Page,
  { caption }: PublishInput,
  files: string[],
): Promise<{ postButton: Locator; textbox: Locator }> {
  await page.goto("https://x.com/compose/post", { waitUntil: "domcontentloaded" });
  // /compose/post membuka dialog di atas beranda; beranda juga punya kolom tulis sendiri, jadi batasi ke dialog
  const dialog = page.getByRole("dialog");
  const textbox = await waitFirst(
    page,
    [dialog.locator("textarea"), dialog.locator('[data-testid="tweetTextarea_0"]'), dialog.locator('[role="textbox"]')],
    "kolom tulis post",
  );
  if (caption) await typeText(page, textbox, caption);
  if (files.length) await dialog.locator('input[type="file"]').first().setInputFiles(files);

  const postButton = dialog
    .getByRole("button", { name: t("Posting", "Post", "Kirim") })
    .or(dialog.locator('[data-testid="tweetButton"]'));
  return { postButton: await waitEnabled(page, postButton, "Tombol Posting", config.browser.publishTimeoutMs), textbox };
}
