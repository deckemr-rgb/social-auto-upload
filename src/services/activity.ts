import { db } from "../db.js";
import { logger } from "../utils/logger.js";

const log = logger("activity");

export type ActivityLevel = "info" | "warn" | "error";

/** Catat aktivitas pengguna/sistem. Tidak pernah melempar error (log tidak boleh mengganggu proses utama). */
export async function logActivity(
  userId: string | null | undefined,
  action: string,
  detail = "",
  level: ActivityLevel = "info",
): Promise<void> {
  try {
    await db.activity.create({ data: { userId: userId ?? null, action, detail: detail.slice(0, 500), level } });
  } catch (err) {
    log.error("gagal mencatat aktivitas", err);
  }
}
