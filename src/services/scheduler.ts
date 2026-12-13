import { config } from "../config.js";
import { db } from "../db.js";
import { logger } from "../utils/logger.js";
import { checkSession } from "./browserSession.js";
import { publishPost } from "./publisher.js";

const log = logger("scheduler");
let running = false;

/**
 * Scheduler sederhana berbasis polling database.
 * Cukup untuk 1 instance. Kalau nanti butuh banyak worker / volume besar,
 * ganti dengan antrian (mis. BullMQ + Redis) — publishPost() tetap dipakai.
 */
export function startScheduler() {
  log.info(`aktif, cek tiap ${config.schedulerIntervalSec}s (dryRun=${config.dryRun})`);
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = await db.post.findMany({
        where: { status: "scheduled", scheduledAt: { lte: new Date() } },
        orderBy: { scheduledAt: "asc" },
        take: 10,
      });
      for (const post of due) {
        // klaim post supaya tidak diproses dua kali
        const claimed = await db.post.updateMany({
          where: { id: post.id, status: "scheduled" },
          data: { status: "processing" },
        });
        if (claimed.count === 0) continue;
        log.info(`memproses post=${post.id}`);
        await publishPost(post.id);
      }
    } catch (err) {
      log.error("tick gagal", err);
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, config.schedulerIntervalSec * 1000);
}

let monitoring = false;
export const sessionMonitor = { lastRunAt: null as Date | null, nextRunAt: null as Date | null };

/**
 * Pemantau sesi: cek ulang akun cookie yang terakhir dicek lebih lama dari interval.
 * Dijalankan satu per satu supaya tidak membuka banyak browser sekaligus.
 * Akun yang berubah menjadi kedaluwarsa dicatat sebagai peringatan & tampil di dashboard.
 */
export function startSessionMonitor() {
  const intervalMs = config.sessionCheckIntervalMin * 60 * 1000;
  if (intervalMs <= 0) return log.info("pemantau sesi nonaktif (SESSION_CHECK_INTERVAL_MIN=0)");
  log.info(`pemantau sesi aktif, tiap ${config.sessionCheckIntervalMin} menit`);

  const run = async () => {
    if (monitoring) return;
    monitoring = true;
    try {
      const stale = await db.account.findMany({
        where: {
          authType: "cookie",
          sessionStatus: { not: "checking" },
          OR: [{ sessionCheckedAt: null }, { sessionCheckedAt: { lt: new Date(Date.now() - intervalMs) } }],
        },
      });
      for (const acc of stale) {
        // Jangan ganggu akun yang sedang mengunggah
        const busy = await db.postTarget.count({ where: { accountId: acc.id, status: "publishing" } });
        if (!busy) await checkSession(acc.id, { automatic: true });
      }
      sessionMonitor.lastRunAt = new Date();
    } catch (err) {
      log.error("pemantau sesi gagal", err);
    } finally {
      monitoring = false;
      sessionMonitor.nextRunAt = new Date(Date.now() + CHECK_EVERY_MS);
    }
  };
  // Periksa tiap 10 menit apakah ada akun yang sudah waktunya dicek; pertama kali 1 menit setelah server menyala
  const CHECK_EVERY_MS = Math.min(intervalMs, 10 * 60 * 1000);
  sessionMonitor.nextRunAt = new Date(Date.now() + 60_000);
  setTimeout(() => {
    void run();
    setInterval(run, CHECK_EVERY_MS);
  }, 60_000);
}
