import "dotenv/config";

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  schedulerIntervalSec: Number(env.SCHEDULER_INTERVAL_SEC ?? 30),
  /** Interval pengecekan otomatis sesi semua akun (menit). 0 = nonaktif. */
  sessionCheckIntervalMin: Number(env.SESSION_CHECK_INTERVAL_MIN ?? 360),
  /** Interval pengambilan insight (tayangan, suka, dll.) dari postingan yang sudah terbit (menit). 0 = nonaktif. */
  metricsIntervalMin: Number(env.METRICS_INTERVAL_MIN ?? 360),
  dryRun: (env.DRY_RUN ?? "true") === "true",
  maxAttempts: 3,
  /** Kunci untuk mengenkripsi cookie di database. Wajib diisi. */
  encryptionKey: env.ENCRYPTION_KEY ?? "",
  dataDir: env.DATA_DIR ?? "data",
  /** Batas ukuran satu file upload dari dashboard (MB) */
  maxUploadMb: Number(env.MAX_UPLOAD_MB ?? 500),

  browser: {
    /** true = browser jalan di latar belakang tanpa jendela */
    headless: (env.HEADLESS ?? "true") !== "false",
    /**
     * Platform yang menolak browser headless (mis. X). Untuk platform ini dipakai jendela
     * Chrome sungguhan yang langsung diperkecil (minimize), tetap berjalan di latar belakang.
     */
    minimizedPlatforms: (env.MINIMIZED_PLATFORMS ?? "x")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    /** "chrome" / "msedge" = pakai browser yang sudah terpasang; kosong = Chromium bawaan Playwright */
    channel: env.BROWSER_CHANNEL ?? "chrome",
    /** berapa browser boleh jalan bersamaan */
    concurrency: Number(env.BROWSER_CONCURRENCY ?? 4),
    /** berapa akun satu platform boleh diunggah bersamaan (1 = bergantian, paling aman dari captcha) */
    perPlatform: Math.max(1, Number(env.BROWSER_PER_PLATFORM ?? 1)),
    /** batas waktu satu proses upload (ms) */
    publishTimeoutMs: Number(env.BROWSER_PUBLISH_TIMEOUT_SEC ?? 300) * 1000,
  },

  /** Caption otomatis dengan Claude (Anthropic). */
  ai: {
    /** Aktif bila ANTHROPIC_API_KEY diisi, atau AI_CAPTION_ENABLED=true (mis. memakai profil `ant auth login`). */
    enabled: Boolean(env.ANTHROPIC_API_KEY) || env.AI_CAPTION_ENABLED === "true",
    model: env.AI_CAPTION_MODEL || "claude-opus-5-5",
  },

  meta: {
    appId: env.META_APP_ID ?? "",
    appSecret: env.META_APP_SECRET ?? "",
    graphVersion: env.META_GRAPH_VERSION ?? "v21.0",
  },
  threads: {
    appId: env.THREADS_APP_ID ?? "",
    appSecret: env.THREADS_APP_SECRET ?? "",
  },
  tiktok: {
    clientKey: env.TIKTOK_CLIENT_KEY ?? "",
    clientSecret: env.TIKTOK_CLIENT_SECRET ?? "",
  },
  x: {
    clientId: env.X_CLIENT_ID ?? "",
    clientSecret: env.X_CLIENT_SECRET ?? "",
  },
};
