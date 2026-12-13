import type { Locator, Page } from "playwright";
import { config } from "../../config.js";
import { validateByCapabilities } from "../../platforms/base.js";
import type { PublishInput } from "../../platforms/types.js";
import { clickIfPresent, detectLogin, t, waitEnabled, waitFirst } from "../helpers.js";
import type { BrowserDriver } from "../types.js";

/**
 * Klik di bilah atas halaman (tengah, dekat tepi atas): area kosong yang jauh dari tombol
 * Edit/Suara/Teks dan tombol lain, dipakai untuk menutup popup/tooltip yang hilang saat klik di luar.
 */
async function clickBlankArea(page: Page) {
  const size = page.viewportSize() ?? { width: 1280, height: 900 };
  await page.mouse.click(Math.round(size.width / 2), 12);
}

/** TikTok Studio (tiktok.com/tiktokstudio/upload): pilih video → caption → Post. Web hanya mendukung video. */
export const tiktokDriver: BrowserDriver = {
  platform: "tiktok",
  capabilities: {
    maxCaptionLength: 2200,
    maxMedia: 1,
    supportsTextOnly: false,
    supportsImage: false,
    supportsVideo: true,
  },

  validate(input: PublishInput) {
    return validateByCapabilities(this.capabilities, input);
  },

  checkLogin(page: Page) {
    return detectLogin(page, "https://www.tiktok.com/tiktokstudio/upload", {
      // Input file-nya tersembunyi (display:none), jadi pakai elemen yang terlihat:
      // tombol "Pilih video"/"Select video" atau kotak unggahan yang membungkus input tersebut.
      loggedIn: page
        .getByRole("button", { name: t("Pilih video", "Select video", "Select file", "Pilih file") })
        .or(page.locator('[data-e2e="select_video_button"]'))
        .or(page.locator('div:has(> input[type="file"][accept*="video"])')),
      loginUrl: /\/login/,
      loggedOut: page.getByRole("button", { name: t("Log in", "Masuk") }),
    });
  },

  async publish(page, input, files) {
    const postBtn = await prepareTiktokUpload(page, input, files);
    await postBtn.click();

    // Kadang muncul konfirmasi "Post now" (mis. pemeriksaan konten belum selesai)
    await clickIfPresent(page, [page.getByRole("button", { name: t("Post now", "Posting sekarang", "Unggah sekarang") })], 5000);

    await Promise.race([
      page.waitForURL(/tiktokstudio\/content/, { timeout: config.browser.publishTimeoutMs }),
      waitFirst(page, [page.getByText(/video (has been|telah) (uploaded|posted|diunggah|diposting)/i)], "konfirmasi", config.browser.publishTimeoutMs),
    ]);
    return { externalId: `tt-web-${Date.now()}` };
  },
};

/**
 * Masukkan video, tutup popup, isi caption, lalu tunggu tombol Post aktif. Belum memposting:
 * mengembalikan tombol Post supaya pemanggil yang mengkliknya (dipakai juga untuk uji tanpa posting).
 */
export async function prepareTiktokUpload(page: Page, { caption }: PublishInput, files: string[]): Promise<Locator> {
  // Setelah video masuk, TikTok menampilkan tur panduan (react-joyride), mis. "Fitur pengeditan baru
  // ditambahkan". Lapisan gelapnya menghalangi semua klik, termasuk tombol Post. Tombol "Mengerti" di
  // tur itu bernama aksesibilitas "Last"/"Next", jadi dicari lewat data-test-id-nya. JANGAN klik tombol
  // Edit / Suara / Teks yang ditunjuk tur karena akan membuka editor.
  const tour = page.locator(".react-joyride__overlay, .__floater__open").filter({ visible: true });
  const tourBtn = page
    .locator(
      ['[data-test-id="button-skip"]', '[data-test-id="button-close"]', '[data-test-id="button-primary"]']
        .map((sel) => `#react-joyride-portal ${sel}, .__floater__open ${sel}`)
        .join(", "),
    )
    .filter({ visible: true });
  const dismissTour = async () => {
    // Tur bisa terdiri dari beberapa langkah: tekan tombolnya sampai tur hilang
    for (let i = 0; i < 6 && (await tour.count()); i++) {
      if (await tourBtn.count()) await tourBtn.first().click({ force: true, timeout: 3000 }).catch(() => {});
      else await page.keyboard.press("Escape");
      await tour.first().waitFor({ state: "hidden", timeout: 1500 }).catch(() => {});
    }
    if (await tour.count()) await clickBlankArea(page);
  };
  // Menutup tur otomatis kapan pun muncul sebelum aksi berikutnya
  await page.addLocatorHandler(tour.first(), dismissTour, { noWaitAfter: true });

  await page.locator('input[type="file"][accept*="video"]').first().setInputFiles(files[0]);

  const editor = await waitFirst(page, [page.locator('div[contenteditable="true"]')], "kolom caption", 60_000);

  // Tur bisa muncul beberapa detik setelah editor siap: tunggu sebentar lalu tutup kalau ada
  if (await tour.first().waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await dismissTour();
  // Tooltip biru "Gunakan suara ini…" di sidebar hilang dengan klik di area kosong
  if (await page.getByRole("tooltip").filter({ hasText: /suara|sound/i }).first().isVisible().catch(() => false)) {
    await clickBlankArea(page);
  }

  // Caption editor (Draft.js) sudah terisi nama file: kosongkan dulu
  await editor.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Backspace");
  if (caption) {
    const lines = caption.split("\n");
    for (const [i, line] of lines.entries()) {
      if (line) await page.keyboard.insertText(line);
      if (i < lines.length - 1) {
        // Baris yang diakhiri #hashtag/@mention membuka daftar saran; Enter akan memilih saran itu
        // dan membuang baris berikutnya. Spasi menutup daftar saran dulu.
        if (/[#@]\S*$/.test(line)) {
          await page.keyboard.insertText(" ");
          await page.waitForTimeout(300);
        }
        await page.keyboard.press("Enter");
      }
    }
    // Tutup dropdown saran hashtag/mention kalau terbuka
    await page.keyboard.press("Escape");
  }

  const postBtn = page
    .locator('button[data-e2e="post_video_button"]')
    .or(page.getByRole("button", { name: t("Post", "Posting", "Unggah") }))
    .filter({ visible: true });
  return waitEnabled(page, postBtn, "Tombol Post", config.browser.publishTimeoutMs);
}
