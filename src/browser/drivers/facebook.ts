import type { Page } from "playwright";
import { config } from "../../config.js";
import { validateByCapabilities } from "../../platforms/base.js";
import type { PublishInput } from "../../platforms/types.js";
import { BrowserError, clickFirst, clickIfPresent, detectLogin, t, typeText, waitEnabled, waitFirst } from "../helpers.js";
import type { BrowserDriver } from "../types.js";

/**
 * facebook.com: posting ke profil yang sedang aktif di sesi cookie.
 * Untuk posting sebagai Page, alihkan profil ke Page di browser sebelum mengambil cookie,
 * atau isi opsi `pageUrl` (dibuka dulu sebelum menulis post).
 */
export const facebookDriver: BrowserDriver = {
  platform: "facebook",
  capabilities: {
    maxCaptionLength: 63206,
    maxMedia: 10,
    supportsTextOnly: true,
    supportsImage: true,
    supportsVideo: true,
  },

  validate(input: PublishInput) {
    const errors = validateByCapabilities(this.capabilities, input);
    if (input.media.some((m) => m.type === "video") && input.media.length > 1)
      errors.push("Video harus diunggah sendiri (1 media)");
    return errors;
  },

  checkLogin(page: Page) {
    return detectLogin(page, "https://www.facebook.com/", {
      loggedIn: page.getByText(/What's on your mind|Apa yang Anda pikirkan/i),
      loginUrl: /\/login/,
      loggedOut: page.locator('input[name="email"][type="text"], input[name="pass"]'),
    });
  },

  async publish(page, { caption, options }, files) {
    if (typeof options.pageUrl === "string" && options.pageUrl.startsWith("https://www.facebook.com/")) {
      await page.goto(options.pageUrl, { waitUntil: "domcontentloaded" });
    }

    await clickFirst(page, [page.getByText(/What's on your mind|Apa yang Anda pikirkan/i)], "kolom buat postingan");
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("textbox") }).last();
    await dialog.waitFor();

    if (files.length) {
      // Tombol "Photo/video" memunculkan input file
      await clickIfPresent(page, [dialog.getByLabel(/Photo\/video|Foto\/video/i)]);
      const input = dialog.locator('input[type="file"]').first();
      if (!(await input.count())) throw new BrowserError("Input file Facebook tidak ditemukan");
      await input.setInputFiles(files);
    }

    if (caption) await typeText(page, dialog.getByRole("textbox").first(), caption);

    // Composer baru kadang punya langkah "Next" sebelum "Post"
    await clickIfPresent(page, [dialog.getByRole("button", { name: t("Next", "Berikutnya", "Selanjutnya") })], 3000);
    const postBtn = await waitFirst(
      page,
      [page.getByRole("button", { name: t("Post", "Posting", "Kirim", "Bagikan") })],
      "tombol Post",
    );
    await (await waitEnabled(page, postBtn, "Tombol Post", config.browser.publishTimeoutMs)).click();

    await dialog.waitFor({ state: "hidden", timeout: config.browser.publishTimeoutMs });
    return { externalId: `fb-web-${Date.now()}` };
  },
};
