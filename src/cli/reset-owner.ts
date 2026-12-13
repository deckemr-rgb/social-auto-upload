// Pemulihan darurat akun Owner, dijalankan langsung di komputer server:
//   npm run owner:reset
// Dipakai bila Owner lupa kata sandi DAN kehilangan aplikasi autentikator.
// Membuat kata sandi sementara baru, menonaktifkan TOTP, dan mengakhiri semua sesi Owner.
// Saat masuk berikutnya Owner wajib mengganti kata sandi dan mengaktifkan ulang autentikator.

import crypto from "node:crypto";
import { db } from "../db.js";
import { hashPassword } from "../auth/password.js";
import { revokeUserSessions } from "../auth/session.js";
import { logActivity } from "../services/activity.js";

const owner = await db.user.findFirst({ where: { role: "owner" } });
if (!owner) {
  console.log("Belum ada akun Owner. Buka dasbor untuk membuatnya lewat halaman Inisialisasi Sistem.");
  process.exit(0);
}

// 16 karakter acak, dijamin memuat huruf dan angka
const temp = crypto.randomBytes(12).toString("base64url").replace(/[-_]/g, "x").slice(0, 14) + "a7";

await db.user.update({
  where: { id: owner.id },
  data: {
    passwordHash: await hashPassword(temp),
    totpEnabled: false,
    totpSecretEnc: null,
    mustChangePassword: true,
    failedLogins: 0,
    lockedUntil: null,
    active: true,
  },
});
await revokeUserSessions(owner.id);
await logActivity(owner.id, "auth.owner_reset", "Akses Owner diatur ulang dari komputer server", "warn");

console.log(`
Akses Owner diatur ulang.
  Nama pengguna       : ${owner.username}
  Kata sandi sementara: ${temp}

Masuk dengan data di atas, lalu tetapkan kata sandi baru dan pindai ulang kode QR autentikator.
Kata sandi sementara ini hanya ditampilkan sekali.`);
await db.$disconnect();
