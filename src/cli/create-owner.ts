// Buat akun Owner pertama langsung dari terminal server:
//   npm run owner:create -- <nama_pengguna> ["Nama Tampilan"]
// Dipakai saat memasang di server online: Owner dibuat SEBELUM alamat publik dibuka, sehingga
// halaman "Inisialisasi Sistem" langsung tertutup dan tidak bisa dipakai orang lain lebih dulu.
// Saat masuk pertama, Owner wajib mengganti kata sandi sementara dan mengaktifkan autentikator.

import crypto from "node:crypto";
import { db } from "../db.js";
import { hashPassword } from "../auth/password.js";
import { logActivity } from "../services/activity.js";

const username = (process.argv[2] ?? "").trim().toLowerCase();
const displayName = (process.argv[3] ?? username).trim();

if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
  console.log('Pemakaian: npm run owner:create -- <nama_pengguna> ["Nama Tampilan"]');
  console.log("Nama pengguna 3–32 karakter: huruf kecil, angka, titik, garis bawah, atau tanda hubung.");
  process.exit(1);
}

if ((await db.user.count()) > 0) {
  console.log("Sistem sudah punya pengguna. Akun Owner tidak dibuat ulang.");
  console.log("Lupa akses Owner? Jalankan: npm run owner:reset");
  await db.$disconnect();
  process.exit(1);
}

// 16 karakter acak, dijamin memuat huruf dan angka
const temp = crypto.randomBytes(12).toString("base64url").replace(/[-_]/g, "x").slice(0, 14) + "a7";

const owner = await db.user.create({
  data: { username, displayName, role: "owner", passwordHash: await hashPassword(temp), mustChangePassword: true },
});
await logActivity(owner.id, "auth.setup", `Akun Owner ${owner.username} dibuat dari terminal server`);

console.log(`
Akun Owner dibuat.
  Nama pengguna       : ${owner.username}
  Kata sandi sementara: ${temp}

Masuk dengan data di atas, lalu tetapkan kata sandi baru dan pindai kode QR autentikator.
Kata sandi sementara ini hanya ditampilkan sekali.`);
await db.$disconnect();
