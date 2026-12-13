import crypto from "node:crypto";
import { Router } from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { db } from "../db.js";
import { logActivity } from "../services/activity.js";
import { decrypt, encrypt } from "../utils/crypto.js";
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { currentUser, endSession, requireAuth, requireOwner, revokeUserSessions, startSession } from "./session.js";
import { generateSecret, otpauthUrl, verifyCode } from "./totp.js";

export const ISSUER = "Devanagari Studio";
export const MAX_ADMINS = 2;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;
const ENROLL_TTL_MS = 10 * 60 * 1000;

/**
 * Tiket aktivasi TOTP: dibuat setelah kata sandi benar tapi TOTP belum aktif.
 * Secret baru disimpan ke database hanya setelah pengguna memasukkan kode yang benar.
 */
const enrollTickets = new Map<string, { userId: string; secret: string; expires: number }>();
/** Langkah TOTP terakhir yang dipakai per pengguna, supaya satu kode tidak bisa dipakai dua kali. */
const lastStep = new Map<string, number>();
/** Percobaan kode salah di jalur "lupa kata sandi", terpisah dari penguncian login. */
const recoverFails = new Map<string, { count: number; until: number }>();

const userPublic = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  totpEnabled: true,
  active: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, "Nama pengguna 3–32 karakter: huruf kecil, angka, titik, garis bawah, atau tanda hubung");

async function enrollPayload(user: { id: string; username: string; mustChangePassword: boolean }) {
  for (const [k, v] of enrollTickets) if (v.expires < Date.now() || v.userId === user.id) enrollTickets.delete(k);
  const secret = generateSecret();
  const ticket = crypto.randomBytes(24).toString("base64url");
  enrollTickets.set(ticket, { userId: user.id, secret, expires: Date.now() + ENROLL_TTL_MS });
  const url = otpauthUrl(secret, user.username, ISSUER);
  return {
    step: "enroll" as const,
    ticket,
    secret,
    otpauthUrl: url,
    qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }),
    mustChangePassword: user.mustChangePassword,
  };
}

function useCode(userId: string, secret: string, code: string): boolean {
  const step = verifyCode(secret, code);
  if (step === null || (lastStep.get(userId) ?? -1) >= step) return false;
  lastStep.set(userId, step);
  return true;
}

export const authRouter = Router();

/** Status untuk halaman masuk: apakah perlu membuat akun Owner, dan siapa yang sedang masuk. */
authRouter.get("/status", async (req, res) => {
  const users = await db.user.count();
  res.json({ needsSetup: users === 0, user: await currentUser(req) });
});

/** Pendaftaran Owner pertama. Hanya bisa dipakai saat belum ada pengguna sama sekali. */
authRouter.post("/setup", async (req, res) => {
  const body = z
    .object({ username: usernameSchema, displayName: z.string().trim().min(2).max(60), password: z.string() })
    .parse(req.body);
  const problem = passwordProblem(body.password);
  if (problem) return res.status(422).json({ error: problem });
  if ((await db.user.count()) > 0) return res.status(409).json({ error: "Akun Owner sudah dibuat. Silakan masuk." });

  const user = await db.user.create({
    data: { username: body.username, displayName: body.displayName, role: "owner", passwordHash: await hashPassword(body.password) },
  });
  await logActivity(user.id, "auth.setup", `Akun Owner ${user.username} dibuat`);
  res.status(201).json(await enrollPayload(user));
});

authRouter.post("/login", async (req, res) => {
  const body = z.object({ username: z.string().trim().toLowerCase(), password: z.string(), code: z.string().optional() }).parse(req.body);
  const user = await db.user.findUnique({ where: { username: body.username } });
  const invalid = () => res.status(401).json({ error: "Nama pengguna, kata sandi, atau kode autentikasi tidak sesuai" });

  if (!user) {
    await verifyPassword(body.password, DUMMY_HASH); // samakan waktu respons
    return invalid();
  }
  if (!user.active) return res.status(403).json({ error: "Akun ini dinonaktifkan. Hubungi Owner." });
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const min = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    return res.status(429).json({ error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${min} menit.` });
  }

  const fail = async (reason: string) => {
    const failed = user.failedLogins + 1;
    const lock = failed >= MAX_FAILED;
    await db.user.update({
      where: { id: user.id },
      data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MS) : null },
    });
    await logActivity(user.id, "auth.failed", reason + (lock ? " — akun dikunci 15 menit" : ""), "warn");
    return invalid();
  };

  if (!(await verifyPassword(body.password, user.passwordHash))) return fail("Kata sandi salah");

  // TOTP belum aktif (akun baru / direset Owner): wajib aktivasi dulu
  if (!user.totpEnabled || !user.totpSecretEnc) return res.json(await enrollPayload(user));

  if (!body.code) return res.json({ step: "totp" });
  if (!useCode(user.id, decrypt(user.totpSecretEnc), body.code)) return fail("Kode autentikasi salah");

  await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await startSession(req, res, user.id);
  await logActivity(user.id, "auth.login", `Masuk dari ${req.ip ?? "-"}`);
  res.json({ step: "done" });
});

/** Aktivasi TOTP: cocokkan kode pertama dari aplikasi autentikator, lalu langsung masuk. */
authRouter.post("/enroll", async (req, res) => {
  const body = z.object({ ticket: z.string(), code: z.string(), newPassword: z.string().optional() }).parse(req.body);
  const t = enrollTickets.get(body.ticket);
  if (!t || t.expires < Date.now()) {
    enrollTickets.delete(body.ticket);
    return res.status(410).json({ error: "Waktu aktivasi habis. Silakan masuk ulang." });
  }
  const user = await db.user.findUniqueOrThrow({ where: { id: t.userId } });

  let passwordHash: string | undefined;
  if (user.mustChangePassword) {
    if (!body.newPassword) return res.status(422).json({ error: "Kata sandi baru wajib diisi" });
    const problem = passwordProblem(body.newPassword);
    if (problem) return res.status(422).json({ error: problem });
    if (await verifyPassword(body.newPassword, user.passwordHash))
      return res.status(422).json({ error: "Kata sandi baru harus berbeda dari kata sandi sementara" });
    passwordHash = await hashPassword(body.newPassword);
  }
  if (!useCode(user.id, t.secret, body.code))
    return res.status(401).json({ error: "Kode autentikasi tidak sesuai. Pastikan jam perangkat Anda akurat." });

  enrollTickets.delete(body.ticket);
  await db.user.update({
    where: { id: user.id },
    data: {
      totpSecretEnc: encrypt(t.secret),
      totpEnabled: true,
      mustChangePassword: false,
      failedLogins: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
      ...(passwordHash ? { passwordHash } : {}),
    },
  });
  await startSession(req, res, user.id);
  await logActivity(user.id, "auth.totp_enabled", "Autentikasi dua langkah (TOTP) diaktifkan");
  await logActivity(user.id, "auth.login", `Masuk dari ${req.ip ?? "-"}`);
  res.json({ step: "done" });
});

/**
 * Lupa kata sandi: atur ulang memakai kode dari aplikasi autentikator yang sudah aktif.
 * Berlaku untuk Owner maupun Admin. Gagal 5 kali (digabung dengan gagal masuk) → dikunci 15 menit.
 * Semua sesi lama diakhiri, lalu pengguna langsung masuk dengan kata sandi baru.
 */
authRouter.post("/recover", async (req, res) => {
  const body = z
    .object({ username: z.string().trim().toLowerCase(), code: z.string(), newPassword: z.string() })
    .parse(req.body);
  const invalid = () =>
    res.status(401).json({
      error: "Nama pengguna atau kode autentikasi tidak sesuai. Periksa ejaan nama pengguna dan pastikan jam ponsel Anda akurat.",
    });

  // Cek kekuatan kata sandi lebih dulu, supaya kode TOTP tidak terbuang karena kata sandi lemah.
  const problem = passwordProblem(body.newPassword);
  if (problem) return res.status(422).json({ error: problem });

  const user = await db.user.findUnique({ where: { username: body.username } });
  if (!user) {
    await verifyPassword(body.newPassword, DUMMY_HASH); // samakan waktu respons
    return invalid();
  }
  if (!user.active) return res.status(403).json({ error: "Akun ini dinonaktifkan. Hubungi Owner." });
  // Penguncian karena salah kata sandi TIDAK menghalangi jalur ini (orang yang lupa sandi wajar salah
  // beberapa kali). Jalur ini punya batas sendiri untuk menebak kode TOTP.
  const rl = recoverFails.get(user.id);
  if (rl && rl.until > Date.now()) {
    const min = Math.ceil((rl.until - Date.now()) / 60000);
    return res.status(429).json({ error: `Terlalu banyak kode salah. Coba lagi dalam ${min} menit.` });
  }
  if (!user.totpEnabled || !user.totpSecretEnc)
    return res.status(409).json({
      error: "Autentikasi dua langkah akun ini belum aktif, jadi kata sandi tidak bisa diatur ulang di sini. Hubungi Owner.",
    });

  if (!useCode(user.id, decrypt(user.totpSecretEnc), body.code)) {
    const count = (rl?.count ?? 0) + 1;
    const lock = count >= MAX_FAILED;
    recoverFails.set(user.id, { count: lock ? 0 : count, until: lock ? Date.now() + LOCK_MS : 0 });
    await logActivity(user.id, "auth.failed", "Kode autentikasi salah saat atur ulang kata sandi" + (lock ? " — atur ulang dikunci 15 menit" : ""), "warn");
    return lock
      ? res.status(429).json({ error: "Terlalu banyak kode salah. Coba lagi dalam 15 menit." })
      : invalid();
  }
  recoverFails.delete(user.id);

  await db.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await hashPassword(body.newPassword),
      mustChangePassword: false,
      failedLogins: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
    },
  });
  await revokeUserSessions(user.id);
  await startSession(req, res, user.id);
  await logActivity(user.id, "auth.password_recovered", `Kata sandi diatur ulang memakai autentikator dari ${req.ip ?? "-"}`, "warn");
  res.json({ step: "done" });
});

authRouter.post("/logout", async (req, res) => {
  const user = await currentUser(req);
  await endSession(req, res);
  if (user) await logActivity(user.id, "auth.logout", "Keluar");
  res.status(204).end();
});

authRouter.get("/me", requireAuth, (req, res) => res.json(req.user));

/** Ganti kata sandi sendiri. Wajib kata sandi lama + kode TOTP. Sesi lain ikut diakhiri. */
authRouter.post("/password", requireAuth, async (req, res) => {
  const body = z.object({ currentPassword: z.string(), newPassword: z.string(), code: z.string() }).parse(req.body);
  const user = await db.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(body.currentPassword, user.passwordHash)))
    return res.status(401).json({ error: "Kata sandi saat ini tidak sesuai" });
  if (!user.totpSecretEnc || !useCode(user.id, decrypt(user.totpSecretEnc), body.code))
    return res.status(401).json({ error: "Kode autentikasi tidak sesuai" });
  const problem = passwordProblem(body.newPassword);
  if (problem) return res.status(422).json({ error: problem });
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  await revokeUserSessions(user.id);
  await startSession(req, res, user.id);
  await logActivity(user.id, "auth.password_changed", "Kata sandi diperbarui");
  res.status(204).end();
});

// ================= Manajemen pengguna (Owner) =================

export const usersRouter = Router();
usersRouter.use(requireOwner);

usersRouter.get("/", async (_req, res) => {
  res.json({ users: await db.user.findMany({ select: userPublic, orderBy: { createdAt: "asc" } }), maxAdmins: MAX_ADMINS });
});

/** Tambah Admin dengan kata sandi sementara. Admin wajib mengganti kata sandi & mengaktifkan TOTP saat pertama masuk. */
usersRouter.post("/", async (req, res) => {
  const body = z
    .object({ username: usernameSchema, displayName: z.string().trim().min(2).max(60), password: z.string() })
    .parse(req.body);
  const problem = passwordProblem(body.password);
  if (problem) return res.status(422).json({ error: problem });
  if ((await db.user.count({ where: { role: "admin" } })) >= MAX_ADMINS)
    return res.status(409).json({ error: `Jumlah Admin sudah mencapai batas (${MAX_ADMINS})` });
  if (await db.user.findUnique({ where: { username: body.username } }))
    return res.status(409).json({ error: "Nama pengguna sudah digunakan" });

  const user = await db.user.create({
    data: {
      username: body.username,
      displayName: body.displayName,
      role: "admin",
      passwordHash: await hashPassword(body.password),
      mustChangePassword: true,
    },
    select: userPublic,
  });
  await logActivity(req.user!.id, "user.create", `Admin ${user.username} ditambahkan`);
  res.status(201).json(user);
});

async function findAdmin(id: string) {
  const user = await db.user.findUnique({ where: { id } });
  return user && user.role === "admin" ? user : null;
}

/** Aktifkan / nonaktifkan Admin. Menonaktifkan langsung mengakhiri semua sesinya. */
usersRouter.patch("/:id", async (req, res) => {
  const body = z.object({ active: z.boolean() }).parse(req.body);
  const user = await findAdmin(req.params.id);
  if (!user) return res.status(404).json({ error: "Admin tidak ditemukan" });
  await db.user.update({ where: { id: user.id }, data: { active: body.active } });
  if (!body.active) await revokeUserSessions(user.id);
  await logActivity(req.user!.id, body.active ? "user.activate" : "user.deactivate", `Admin ${user.username}`);
  res.status(204).end();
});

/** Atur ulang Admin: kata sandi sementara baru + TOTP harus diaktifkan ulang. */
usersRouter.post("/:id/reset", async (req, res) => {
  const body = z.object({ password: z.string() }).parse(req.body);
  const problem = passwordProblem(body.password);
  if (problem) return res.status(422).json({ error: problem });
  const user = await findAdmin(req.params.id);
  if (!user) return res.status(404).json({ error: "Admin tidak ditemukan" });
  await db.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await hashPassword(body.password),
      totpEnabled: false,
      totpSecretEnc: null,
      mustChangePassword: true,
      failedLogins: 0,
      lockedUntil: null,
    },
  });
  await revokeUserSessions(user.id);
  await logActivity(req.user!.id, "user.reset", `Akses Admin ${user.username} diatur ulang`, "warn");
  res.status(204).end();
});

usersRouter.delete("/:id", async (req, res) => {
  const user = await findAdmin(req.params.id);
  if (!user) return res.status(404).json({ error: "Admin tidak ditemukan" });
  await db.user.delete({ where: { id: user.id } });
  await logActivity(req.user!.id, "user.delete", `Admin ${user.username} dihapus`, "warn");
  res.status(204).end();
});
