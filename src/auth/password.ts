import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const KEY_LEN = 64;

export const PASSWORD_MIN = 10;

/** Aturan kata sandi; mengembalikan pesan kesalahan atau null bila sudah memenuhi. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Kata sandi minimal ${PASSWORD_MIN} karakter`;
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return "Kata sandi wajib memuat huruf dan angka";
  return null;
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, KEY_LEN);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const hash = await scrypt(pw, Buffer.from(saltHex, "hex"), KEY_LEN);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, "hex"));
}

/** Hash tiruan untuk menyamakan waktu respons saat nama pengguna tidak ditemukan. */
export const DUMMY_HASH = `${"0".repeat(32)}:${"0".repeat(KEY_LEN * 2)}`;
