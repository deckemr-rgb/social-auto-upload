import type { Locator, Page } from "playwright";
import { config } from "../../config.js";
import { validateByCapabilities } from "../../platforms/base.js";
import type { PublishInput } from "../../platforms/types.js";
import { BrowserError, clickFirst, detectLogin, sidebarHref, t, typeText, waitEnabled, waitFirst } from "../helpers.js";
import type { BrowserDriver } from "../types.js";

/** threads.com: klik "What's new?" → tulis → lampirkan media → Post. */
export const threadsDriver: BrowserDriver = {
  platform: "threads",
  capabilities: {
    maxCaptionLength: 500,
    maxMedia: 10,
    supportsTextOnly: true,
    supportsImage: true,
    supportsVideo: true,
  },

  validate(input: PublishInput) {
    return validateByCapabilities(this.capabilities, input);
  },

  checkLogin(page: Page) {
    return detectLogin(page, "https://www.threads.com/", {
      loggedIn: page.locator('svg[aria-label="Create"], svg[aria-label="Buat"]').or(page.getByText(/What's new\?|Apa yang baru\?/i)),
      loginUrl: /\/login/,
      loggedOut: page.locator('a[href^="/login"]'),
    });
  },

  profileUrl(page) {
    return sidebarHref(page, /^\/@[\w.]+\/?$/);
  },

  async publish(page, input, files) {
    const { postButton, dialog } = await prepareThreadsPost(page, input, files);
    await postButton.click();
    await dialog.waitFor({ state: "hidden", timeout: config.browser.publishTimeoutMs });
    // Notifikasi "Diposting" biasanya memuat tautan "Lihat" ke thread yang baru dibuat
    const link = page.locator('a[href*="/post/"]').filter({ hasText: /^(Lihat|View)$/i });
    const href = await link.first().getAttribute("href", { timeout: 8000 }).catch(() => null);
    const id = href?.match(/\/post\/([\w-]+)/)?.[1];
    return id ? { externalId: id, url: new URL(href!, "https://www.threads.com").toString() } : { externalId: `th-web-${Date.now()}` };
  },
};

/**
 * Buka dialog tulis thread, isi teks & lampirkan media, lalu tunggu tombol Post aktif.
 * Belum memposting: pemanggil yang mengklik tombolnya (dipakai juga untuk uji tanpa posting).
 */
export async function prepareThreadsPost(
  page: Page,
  { caption }: PublishInput,
  files: string[],
): Promise<{ postButton: Locator; dialog: Locator }> {
  await clickFirst(
    page,
    [page.getByText(/What's new\?|Apa yang baru\?/i), page.locator('svg[aria-label="Create"], svg[aria-label="Buat"]')],
    "tombol buat thread",
  );
  const dialog = page.getByRole("dialog").last();
  await dialog.waitFor();

  const box = await waitFirst(page, [dialog.locator('[contenteditable="true"]')], "kolom tulis thread");
  if (caption) await typeText(page, box, caption);

  if (files.length) {
    const input = dialog.locator('input[type="file"]').first();
    if (!(await input.count())) throw new BrowserError("Input file Threads tidak ditemukan");
    await input.setInputFiles(files);
  }

  const btn = dialog.getByRole("button", { name: t("Post", "Posting", "Kirim") });
  return { postButton: await waitEnabled(page, btn, "Tombol Post", config.browser.publishTimeoutMs), dialog };
}
