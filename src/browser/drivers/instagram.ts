import type { Page } from "playwright";
import { config } from "../../config.js";
import { validateByCapabilities } from "../../platforms/base.js";
import type { PublishInput } from "../../platforms/types.js";
import { BrowserError, clickFirst, clickIfPresent, detectLogin, sidebarHref, t, typeText, waitFirst } from "../helpers.js";
import { step } from "../timing.js";
import type { BrowserDriver } from "../types.js";

/** instagram.com (web desktop): Create → pilih file → Next → Next → caption → Share */
export const instagramDriver: BrowserDriver = {
  platform: "instagram",
  capabilities: {
    maxCaptionLength: 2200,
    maxMedia: 10,
    supportsTextOnly: false,
    supportsImage: true,
    supportsVideo: true,
  },

  validate(input: PublishInput) {
    return validateByCapabilities(this.capabilities, input);
  },

  checkLogin(page: Page) {
    return detectLogin(page, "https://www.instagram.com/", {
      loggedIn: page.locator(
        'svg[aria-label="Home"], svg[aria-label="Beranda"], svg[aria-label="New post"], svg[aria-label="Postingan baru"]',
      ),
      loginUrl: /\/accounts\/login/,
      loggedOut: page.locator('input[name="pass"], input[name="password"], input[type="password"]'),
    });
  },

  profileUrl(page) {
    // Tautan profil di sidebar kiri: /<username>/ (bukan menu lain seperti /reels/ atau /explore/)
    return sidebarHref(page, /^\/[A-Za-z0-9._]+\/$/, ["/reels/", "/explore/", "/direct/inbox/"]);
  },

  async publish(page, { caption }, files) {
    step("Membuka menu buat postingan");
    // Popup "Turn on notifications", "Save login info" dsb. bisa muncul kapan saja dan menutupi tombol lain.
    // Handler ini menutupnya otomatis tepat sebelum klik berikutnya, jadi tidak perlu menunggu popup
    // yang belum tentu muncul (dulu menunggu tetap sampai 6 detik).
    const notNow = page.getByRole("button", { name: t("Not Now", "Lain Kali", "Jangan Sekarang") }).filter({ visible: true });
    await page.addLocatorHandler(notNow.first(), (btn) => btn.click(), { noWaitAfter: true });
    // Info "Video posts are now shared as reels": tombol OK, ditutup dengan cara yang sama (dulu menunggu 5 detik)
    const reelsInfo = page
      .getByRole("dialog")
      .filter({ hasText: /shared as reels?|dibagikan sebagai reel/i })
      .getByRole("button", { name: t("OK") })
      .filter({ visible: true });
    await page.addLocatorHandler(reelsInfo.first(), (btn) => btn.click(), { noWaitAfter: true });

    // Tombol buat post: dulu ikon "+" (New post/Create/Buat), sejak akhir 2026 ikon "Postingan"/"Post" di bawah sidebar
    await clickFirst(
      page,
      [
        page.locator(
          [
            'svg[aria-label="New post"]',
            'svg[aria-label="Postingan baru"]',
            'svg[aria-label="Create"]',
            'svg[aria-label="Buat"]',
            'svg[aria-label="Postingan"]',
            'svg[aria-label="Post"]',
          ].join(", "),
        ),
      ],
      "tombol Create",
    );
    // Sebagian versi menampilkan sub-menu "Post / Live / Ad" dulu; versi lain langsung membuka dialog upload
    const uploadDialog = page.getByRole("dialog").filter({ has: page.locator('input[type="file"]') });
    // Tunggu yang mana pun muncul lebih dulu (dulu selalu menunggu 4 detik bila sub-menu yang muncul)
    const subMenuPost = page.getByRole("link", { name: t("Post", "Postingan") }).filter({ visible: true });
    await uploadDialog.or(subMenuPost).first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
    if (!(await uploadDialog.first().isVisible().catch(() => false))) {
      await clickIfPresent(page, [subMenuPost, page.getByText(t("Post", "Postingan"))]);
    }

    step("Mengunggah file");

    await page.getByRole("dialog").locator('input[type="file"]').first().setInputFiles(files);

    // Tunggu pratinjau file (blob:) atau pesan penolakan, mana yang lebih dulu muncul (maks. 15 dtk)
    const rejected = page.getByRole("dialog").filter({ hasText: /File tidak bisa diunggah|couldn.t be uploaded|can.t be uploaded/i });
    const preview = page.locator('[role="dialog"] img[src^="blob:"], [role="dialog"] video[src^="blob:"], [role="dialog"] [style*="blob:"]');
    await preview.or(rejected).first().waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
    if (await rejected.first().isVisible().catch(() => false)) {
      const reason = (await rejected.first().innerText()).split("\n").slice(0, 3).join(" ");
      throw new BrowserError(`Instagram menolak file: ${reason}`, false);
    }

    // Pastikan pratinjau berasal dari file yang baru dipilih (blob:), bukan draf lama dari server Instagram
    const previews = await page.evaluate(() =>
      [...document.querySelectorAll('[role="dialog"] img, [role="dialog"] video, [role="dialog"] [style*="background-image"]')].map(
        (el) => (el as HTMLImageElement).src || (el as HTMLElement).style.backgroundImage,
      ),
    );
    if (!previews.some((s) => s.includes("blob:"))) {
      throw new BrowserError("Pratinjau Instagram tidak menampilkan file yang dipilih (mungkin draf lama). Upload dibatalkan.", false);
    }

    step("Potong & filter (Next)");
    // Info reels menutupi dialog (tombol Next jadi tidak terbaca). Tunggu yang mana pun muncul lebih dulu:
    // tombol OK info itu atau tombol Next. Tidak ada jeda tetap seperti dulu (5 detik).
    const nextBtn = page.getByRole("button", { name: t("Next", "Berikutnya", "Selanjutnya") }).filter({ visible: true });
    await reelsInfo.or(nextBtn).first().waitFor({ state: "visible", timeout: 60_000 }).catch(() => {});
    if (await reelsInfo.first().isVisible().catch(() => false)) {
      await reelsInfo.first().click();
      await reelsInfo.first().waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    }
    // Dua kali Next (potong → filter → keterangan). Setelah tiap klik, tunggu judul dialog berganti
    // alih-alih jeda tetap, supaya klik berikutnya tidak mengenai langkah yang sama.
    const heading = page.getByRole("dialog").getByRole("heading").first();
    for (let i = 0; i < 2; i++) {
      const before = await heading.innerText().catch(() => "");
      await clickFirst(page, [page.getByRole("button", { name: t("Next", "Berikutnya", "Selanjutnya") })], "tombol Next", 60_000);
      await page
        .waitForFunction(
          (prev) => {
            const h = document.querySelector('[role="dialog"] [role="heading"], [role="dialog"] h1');
            return !h || h.textContent !== prev;
          },
          before,
          { timeout: 4000, polling: 100 },
        )
        .catch(() => {});
    }

    step("Menulis caption");
    if (caption) {
      const box = await waitFirst(
        page,
        [page.locator('div[aria-label^="Write a caption"], div[aria-label^="Tulis keterangan"], div[role="textbox"]')],
        "kolom caption",
      );
      await typeText(page, box, caption);
    }

    step("Membagikan & menunggu konfirmasi");
    await clickFirst(page, [page.getByRole("button", { name: t("Share", "Bagikan") })], "tombol Share");

    // Tunggu hasil: konfirmasi berhasil, ATAU penolakan/verifikasi (langsung gagal, tidak menunggu sampai habis waktu)
    const shared = page.getByText(/has been shared|telah dibagikan|sudah dibagikan/i);
    const failed = page.getByText(/tidak bisa dibagikan|couldn.t be shared|could not be shared|can.t be shared/i);
    const outcome = await Promise.race([
      shared.first().waitFor({ state: "visible", timeout: config.browser.publishTimeoutMs }).then(() => "ok" as const),
      failed.first().waitFor({ state: "visible", timeout: config.browser.publishTimeoutMs }).then(() => "rejected" as const),
      page.waitForURL(/challenge|checkpoint|captcha|suspended/i, { timeout: config.browser.publishTimeoutMs }).then(() => "checkpoint" as const),
    ]).catch(() => "timeout" as const);
    if (outcome === "rejected")
      throw new BrowserError(
        "Instagram menolak postingan (\"Postingan Anda tidak bisa dibagikan\"). Biasanya karena pembatasan sementara akun; coba lagi nanti.",
        false,
      );
    if (outcome === "checkpoint")
      throw new BrowserError(
        "Platform meminta verifikasi (checkpoint/captcha). Selesaikan manual di browser biasa, lalu perbarui cookie.",
        false,
        true,
      );
    if (outcome === "timeout") throw new BrowserError("Tidak menemukan konfirmasi post terbagikan di halaman (UI platform mungkin berubah)");
    return { externalId: `ig-web-${Date.now()}` };
  },
};
