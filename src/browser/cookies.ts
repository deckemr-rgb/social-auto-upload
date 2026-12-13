import crypto from "node:crypto";
import type { Platform } from "../platforms/types.js";

/** Bentuk cookie yang diterima Playwright context.addCookies() */
export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number; // detik epoch, -1 = cookie sesi
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

export const COOKIE_DOMAIN: Record<Platform, string> = {
  instagram: ".instagram.com",
  facebook: ".facebook.com",
  tiktok: ".tiktok.com",
  x: ".x.com",
  threads: ".threads.com",
};

/** Cookie minimum yang menandakan akun sedang login. */
export const REQUIRED_COOKIES: Record<Platform, string[]> = {
  instagram: ["sessionid"],
  facebook: ["c_user", "xs"],
  tiktok: ["sessionid"],
  x: ["auth_token"],
  threads: ["sessionid"],
};

/**
 * Terima cookie dalam 2 format:
 *  1. JSON hasil export ekstensi (Cookie-Editor, EditThisCookie, dsb.) — array atau { cookies: [...] }
 *  2. String header: "sessionid=abc; csrftoken=def; ..." (boleh diawali "Cookie:")
 */
export function parseCookies(raw: string, platform: Platform): StoredCookie[] {
  const text = raw.trim();
  const baseDomain = COOKIE_DOMAIN[platform];
  let cookies: StoredCookie[];

  if (text.startsWith("[") || text.startsWith("{")) {
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("Format JSON cookie tidak valid");
    }
    const list: any[] = Array.isArray(data) ? data : (data.cookies ?? []);
    cookies = list
      .filter((c) => c && c.name && c.value !== undefined)
      .map((c) => {
        const sameSite = normalizeSameSite(c.sameSite);
        const expires = Number(c.expirationDate ?? c.expires ?? -1);
        return {
          name: String(c.name),
          value: String(c.value),
          domain: String(c.domain ?? baseDomain),
          path: String(c.path ?? "/"),
          expires: Number.isFinite(expires) && expires > 0 ? Math.floor(expires) : -1,
          httpOnly: Boolean(c.httpOnly),
          // SameSite=None wajib secure
          secure: sameSite === "None" ? true : Boolean(c.secure ?? true),
          sameSite,
        };
      });
  } else {
    cookies = text
      .replace(/^cookie:\s*/i, "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const i = part.indexOf("=");
        if (i <= 0) throw new Error(`Bagian cookie tidak valid: "${part.slice(0, 30)}"`);
        return {
          name: part.slice(0, i).trim(),
          value: part.slice(i + 1).trim(),
          domain: baseDomain,
          path: "/",
          expires: -1,
          httpOnly: false,
          secure: true,
          sameSite: "Lax" as const,
        };
      });
  }

  // Buang cookie milik domain lain (mis. export yang tercampur)
  const root = baseDomain.replace(/^\./, "");
  cookies = cookies.filter((c) => c.domain.replace(/^\./, "").endsWith(root));

  const names = new Set(cookies.map((c) => c.name));
  const missing = REQUIRED_COOKIES[platform].filter((n) => !names.has(n));
  if (missing.length)
    throw new Error(`Cookie wajib untuk ${platform} tidak ditemukan: ${missing.join(", ")}`);
  return cookies;
}

function normalizeSameSite(v: unknown): StoredCookie["sameSite"] {
  const s = String(v ?? "").toLowerCase();
  if (s === "strict") return "Strict";
  if (s === "none" || s === "no_restriction") return "None";
  return "Lax";
}

/** Ambil id akun dari cookie supaya akun yang sama tidak terdaftar dua kali. */
export function deriveAccountId(platform: Platform, cookies: StoredCookie[]): string {
  const get = (n: string) => cookies.find((c) => c.name === n)?.value;
  const decoded = (v?: string) => (v ? decodeURIComponent(v) : undefined);

  let id: string | undefined;
  if (platform === "instagram" || platform === "threads")
    id = get("ds_user_id") ?? decoded(get("sessionid"))?.split(":")[0];
  else if (platform === "facebook") id = get("c_user");
  else if (platform === "x") id = decoded(get("twid"))?.replace(/^u=/, "");
  else if (platform === "tiktok") id = get("uid_tt");

  if (id && /^[\w-]+$/.test(id)) return id;
  const main = get(REQUIRED_COOKIES[platform][0]) ?? "";
  return "h-" + crypto.createHash("sha256").update(main).digest("hex").slice(0, 16);
}
