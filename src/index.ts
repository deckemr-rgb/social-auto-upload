import path from "node:path";
import express, { type ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { authRouter, usersRouter } from "./auth/routes.js";
import { requireAuth } from "./auth/session.js";
import { csPublicRouter, csRouter } from "./api/cs.js";
import { router } from "./api/routes.js";
import { oauthApiRouter, oauthCallbackRouter } from "./oauth/routes.js";
import { startTokenRefresher } from "./services/tokens.js";
import { closeBrowser } from "./browser/runtime.js";
import { config } from "./config.js";
import { startInsightMonitor } from "./services/insights.js";
import { startScheduler, startSessionMonitor } from "./services/scheduler.js";
import { startWhatsAppIfLinked } from "./services/whatsapp.js";
import { getBotConfig, waLink } from "./services/csBot.js";
import { UPLOAD_DIR } from "./services/uploads.js";
import { encrypt } from "./utils/crypto.js";
import { logger } from "./utils/logger.js";

const log = logger("app");

// Gagal di awal kalau ENCRYPTION_KEY belum diisi, daripada gagal saat menyimpan cookie
encrypt("check");

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  next();
});
app.use(express.json({ limit: "2mb" }));

// Halaman dashboard wajib login; halaman masuk & aset (css/js) boleh diakses tanpa login
app.get(["/", "/index.html"], requireAuth);
app.use(express.static("public"));
app.use("/screenshots", requireAuth, express.static(path.join(config.dataDir, "screenshots")));
app.use("/uploads", requireAuth, express.static(UPLOAD_DIR));

app.get("/health", (_req, res) =>
  res.json({
    ok: true,
    dryRun: config.dryRun,
    headless: config.browser.headless,
    maxUploadMb: config.maxUploadMb,
    csEnabled: config.csEnabled,
  }),
);
app.use("/api/auth", authRouter);
app.use("/api/users", requireAuth, usersRouter);
if (config.csEnabled) {
  app.use("/api/cs-public", csPublicRouter); // halaman CS publik (tanpa login)
  app.use("/api/cs", requireAuth, csRouter);
}
app.use("/api/oauth", requireAuth, oauthApiRouter);
app.use("/api", requireAuth, router);
// Platform mengarahkan balik ke sini setelah anggota menekan "Izinkan" (tombol Hubungkan akun)
app.use("/oauth", oauthCallbackRouter);
if (config.csEnabled) {
  // Halaman CS untuk klien: /cs
  app.get("/cs", (_req, res) => res.sendFile(path.resolve("public/cs.html")));
  // Tautan pendek: /wa → wa.me dengan pesan pembuka terisi
  app.get("/wa", async (_req, res, next) => {
    try {
      const link = waLink(await getBotConfig());
      if (link) res.redirect(302, link);
      else res.redirect(302, "/cs");
    } catch (e) {
      next(e);
    }
  });
}

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError)
    return res.status(400).json({ error: err.issues[0]?.message ?? "Input tidak valid", issues: err.issues });
  log.error("unhandled", err);
  res.status(500).json({ error: "Terjadi kesalahan pada server" });
};
app.use(onError);

app.listen(config.port, () => {
  log.info(`server jalan di http://localhost:${config.port}`);
  startScheduler();
  startSessionMonitor();
  startInsightMonitor();
  if (config.csEnabled) startWhatsAppIfLinked();
  else log.info("CS WhatsApp dimatikan (CS_WHATSAPP_ENABLED=false)");
  startTokenRefresher();
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await closeBrowser();
    process.exit(0);
  });
}
