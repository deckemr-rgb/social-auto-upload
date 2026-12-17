import crypto from "node:crypto";
import { config } from "../config.js";
import type { Platform } from "../platforms/types.js";
import { requestJson } from "../utils/http.js";

/**
 * Tombol "Hubungkan akun": OAuth 2.0 authorization code ke API resmi tiap platform.
 * Anggota hanya perlu aplikasi/akun sosmed yang sudah login — tanpa cookie, password, atau OTP di dasbor.
 * Di HP, halaman izin platform biasanya langsung membuka aplikasinya (TikTok, Instagram, Facebook, X).
 */

/** Satu akun hasil penautan (Facebook bisa menghasilkan beberapa Halaman sekaligus). */
export interface LinkedAccount {
  externalId: string;
  name: string;
  profileUrl?: string | null;
  accessToken: string;
  refreshToken?: string | null;
  /** null = tidak kedaluwarsa (mis. token Halaman Facebook) */
  tokenExpiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
}

/** Token baru hasil refresh. */
export interface RefreshedToken {
  accessToken: string;
  refreshToken?: string | null;
  tokenExpiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
}

export interface OAuthProvider {
  platform: Platform;
  /** disimpan di Account.oauthProvider, dipakai adapter untuk memilih host API */
  id: string;
  label: string;
  /** catatan singkat untuk anggota (syarat akun) */
  note: string;
  configured(): boolean;
  usesPkce: boolean;
  authorizeUrl(p: { state: string; redirectUri: string; codeChallenge?: string }): string;
  exchange(p: { code: string; redirectUri: string; codeVerifier?: string }): Promise<LinkedAccount[]>;
  /** null = token tidak bisa/perlu di-refresh */
  refresh?(t: { accessToken: string; refreshToken: string | null }): Promise<RefreshedToken>;
}

const inSec = (s: number | undefined | null) => (s ? new Date(Date.now() + Number(s) * 1000) : null);
const form = (o: Record<string, string>) => new URLSearchParams(o);
const url = (base: string, q: Record<string, string>) => `${base}?${new URLSearchParams(q)}`;

// ---------------- TikTok (Login Kit for Web + Content Posting API) ----------------
// access token 2 jam, refresh token 180 hari & berganti setiap refresh.

const TIKTOK_API = "https://open.tiktokapis.com/v2";

type TikTokToken = {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
  open_id: string;
};

async function tiktokToken(body: Record<string, string>): Promise<TikTokToken> {
  const r = await requestJson<TikTokToken & { error?: string; error_description?: string }>(`${TIKTOK_API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_key: config.tiktok.clientKey, client_secret: config.tiktok.clientSecret, ...body }),
  });
  if (!r.access_token) throw new Error(`TikTok menolak token: ${r.error_description ?? r.error ?? "tanpa keterangan"}`);
  return r;
}

const tiktokTokens = (t: TikTokToken) => ({
  accessToken: t.access_token,
  refreshToken: t.refresh_token,
  tokenExpiresAt: inSec(t.expires_in),
  refreshExpiresAt: inSec(t.refresh_expires_in),
});

const tiktok: OAuthProvider = {
  platform: "tiktok",
  id: "tiktok",
  label: "TikTok",
  note: "Akun pribadi maupun bisnis. Sebelum aplikasi lolos audit TikTok, postingan hanya bisa privat.",
  usesPkce: false,
  configured: () => Boolean(config.tiktok.clientKey && config.tiktok.clientSecret),
  authorizeUrl: ({ state, redirectUri }) =>
    url("https://www.tiktok.com/v2/auth/authorize/", {
      client_key: config.tiktok.clientKey,
      scope: config.tiktok.scopes,
      response_type: "code",
      redirect_uri: redirectUri,
      state,
    }),
  async exchange({ code, redirectUri }) {
    const t = await tiktokToken({ code, grant_type: "authorization_code", redirect_uri: redirectUri });
    const fields = config.tiktok.scopes.includes("user.info.profile")
      ? "open_id,display_name,username"
      : "open_id,display_name";
    const me = await requestJson<{ data: { user: { open_id: string; display_name?: string; username?: string } } }>(
      `${TIKTOK_API}/user/info/?fields=${fields}`,
      { headers: { Authorization: `Bearer ${t.access_token}` } },
    ).catch(() => null);
    const u = me?.data?.user;
    return [
      {
        externalId: t.open_id,
        name: u?.display_name || u?.username || `TikTok ${t.open_id.slice(0, 8)}`,
        profileUrl: u?.username ? `https://www.tiktok.com/@${u.username}` : null,
        ...tiktokTokens(t),
      },
    ];
  },
  async refresh({ refreshToken }) {
    if (!refreshToken) throw new Error("Refresh token TikTok tidak ada");
    return tiktokTokens(await tiktokToken({ grant_type: "refresh_token", refresh_token: refreshToken }));
  },
};

// ---------------- Instagram (Instagram API dengan login Instagram) ----------------
// token pendek 1 jam → ditukar token panjang 60 hari → di-refresh sebelum habis.

const IG_GRAPH = "https://graph.instagram.com";

const instagram: OAuthProvider = {
  platform: "instagram",
  id: "instagram_login",
  label: "Instagram",
  note: "Khusus akun Profesional (Bisnis/Kreator). Akun pribadi bisa diubah gratis di Pengaturan Instagram.",
  usesPkce: false,
  configured: () => Boolean(config.instagram.appId && config.instagram.appSecret),
  authorizeUrl: ({ state, redirectUri }) =>
    url("https://www.instagram.com/oauth/authorize", {
      client_id: config.instagram.appId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: config.instagram.scopes,
      state,
    }),
  async exchange({ code, redirectUri }) {
    const short = await requestJson<any>("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: form({
        client_id: config.instagram.appId,
        client_secret: config.instagram.appSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: code.replace(/#_$/, ""),
      }),
    });
    const shortToken: string = short.access_token ?? short.data?.[0]?.access_token;
    const long = await requestJson<{ access_token: string; expires_in: number }>(
      url(`${IG_GRAPH}/access_token`, {
        grant_type: "ig_exchange_token",
        client_secret: config.instagram.appSecret,
        access_token: shortToken,
      }),
    );
    const meRaw = await requestJson<any>(
      url(`${IG_GRAPH}/${config.meta.graphVersion}/me`, { fields: "user_id,username,name", access_token: long.access_token }),
    );
    const me = meRaw.data?.[0] ?? meRaw;
    const id = String(me.user_id ?? me.id);
    return [
      {
        externalId: id,
        name: me.name || me.username || `Instagram ${id}`,
        profileUrl: me.username ? `https://www.instagram.com/${me.username}/` : null,
        accessToken: long.access_token,
        tokenExpiresAt: inSec(long.expires_in),
      },
    ];
  },
  async refresh({ accessToken }) {
    const r = await requestJson<{ access_token: string; expires_in: number }>(
      url(`${IG_GRAPH}/refresh_access_token`, { grant_type: "ig_refresh_token", access_token: accessToken }),
    );
    return { accessToken: r.access_token, tokenExpiresAt: inSec(r.expires_in) };
  },
};

// ---------------- Facebook Halaman (Login Facebook) ----------------
// token pengguna → token panjang → token tiap Halaman (tidak kedaluwarsa). Profil pribadi tidak bisa diposting via API.

const fbGraph = () => `https://graph.facebook.com/${config.meta.graphVersion}`;

const facebook: OAuthProvider = {
  platform: "facebook",
  id: "facebook_page",
  label: "Facebook",
  note: "Untuk Halaman (Page) Facebook yang Anda kelola. Profil pribadi tidak bisa diposting lewat API.",
  usesPkce: false,
  configured: () => Boolean(config.meta.appId && config.meta.appSecret),
  authorizeUrl: ({ state, redirectUri }) =>
    url(`https://www.facebook.com/${config.meta.graphVersion}/dialog/oauth`, {
      client_id: config.meta.appId,
      redirect_uri: redirectUri,
      state,
      scope: config.meta.scopes,
      response_type: "code",
    }),
  async exchange({ code, redirectUri }) {
    const user = await requestJson<{ access_token: string }>(
      url(`${fbGraph()}/oauth/access_token`, {
        client_id: config.meta.appId,
        client_secret: config.meta.appSecret,
        redirect_uri: redirectUri,
        code,
      }),
    );
    const long = await requestJson<{ access_token: string }>(
      url(`${fbGraph()}/oauth/access_token`, {
        grant_type: "fb_exchange_token",
        client_id: config.meta.appId,
        client_secret: config.meta.appSecret,
        fb_exchange_token: user.access_token,
      }),
    );
    const pages = await requestJson<{ data: { id: string; name: string; access_token: string; link?: string }[] }>(
      url(`${fbGraph()}/me/accounts`, { fields: "id,name,access_token,link", limit: "100", access_token: long.access_token }),
    );
    if (!pages.data?.length)
      throw new Error("Tidak ada Halaman Facebook yang dipilih. Ulangi dan centang Halaman yang ingin dihubungkan.");
    return pages.data.map((p) => ({
      externalId: p.id,
      name: p.name,
      profileUrl: p.link ?? `https://www.facebook.com/${p.id}`,
      accessToken: p.access_token,
      tokenExpiresAt: null,
    }));
  },
};

// ---------------- Threads ----------------
// token pendek → token panjang 60 hari → di-refresh sebelum habis.

const THREADS_GRAPH = "https://graph.threads.net";

const threads: OAuthProvider = {
  platform: "threads",
  id: "threads",
  label: "Threads",
  note: "Masuk dengan akun Instagram yang terhubung ke Threads.",
  usesPkce: false,
  configured: () => Boolean(config.threads.appId && config.threads.appSecret),
  authorizeUrl: ({ state, redirectUri }) =>
    url("https://threads.com/oauth/authorize", {
      client_id: config.threads.appId,
      redirect_uri: redirectUri,
      scope: config.threads.scopes,
      response_type: "code",
      state,
    }),
  async exchange({ code, redirectUri }) {
    const short = await requestJson<{ access_token: string }>(`${THREADS_GRAPH}/oauth/access_token`, {
      method: "POST",
      body: form({
        client_id: config.threads.appId,
        client_secret: config.threads.appSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: code.replace(/#_$/, ""),
      }),
    });
    const long = await requestJson<{ access_token: string; expires_in: number }>(
      url(`${THREADS_GRAPH}/access_token`, {
        grant_type: "th_exchange_token",
        client_secret: config.threads.appSecret,
        access_token: short.access_token,
      }),
    );
    // id diambil dari /me (user_id di respons token bisa kehilangan presisi di JavaScript)
    const me = await requestJson<{ id: string; username?: string }>(
      url(`${THREADS_GRAPH}/v1.0/me`, { fields: "id,username", access_token: long.access_token }),
    );
    return [
      {
        externalId: String(me.id),
        name: me.username ? `@${me.username}` : `Threads ${me.id}`,
        profileUrl: me.username ? `https://www.threads.com/@${me.username}` : null,
        accessToken: long.access_token,
        tokenExpiresAt: inSec(long.expires_in),
      },
    ];
  },
  async refresh({ accessToken }) {
    const r = await requestJson<{ access_token: string; expires_in: number }>(
      url(`${THREADS_GRAPH}/refresh_access_token`, { grant_type: "th_refresh_token", access_token: accessToken }),
    );
    return { accessToken: r.access_token, tokenExpiresAt: inSec(r.expires_in) };
  },
};

// ---------------- X (OAuth 2.0 + PKCE) ----------------
// access token 2 jam; refresh token (scope offline.access) berganti setiap refresh.

const X_API = "https://api.x.com/2";
const xBasic = () => "Basic " + Buffer.from(`${config.x.clientId}:${config.x.clientSecret}`).toString("base64");

type XToken = { access_token: string; refresh_token?: string; expires_in: number };

async function xToken(body: Record<string, string>): Promise<XToken> {
  return requestJson<XToken>(`${X_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: xBasic() },
    body: form({ client_id: config.x.clientId, ...body }),
  });
}

const x: OAuthProvider = {
  platform: "x",
  id: "x",
  label: "X",
  note: "Posting lewat API X memerlukan paket API X yang mendukung penulisan post.",
  usesPkce: true,
  configured: () => Boolean(config.x.clientId && config.x.clientSecret),
  authorizeUrl: ({ state, redirectUri, codeChallenge }) =>
    url("https://x.com/i/oauth2/authorize", {
      response_type: "code",
      client_id: config.x.clientId,
      redirect_uri: redirectUri,
      scope: config.x.scopes,
      state,
      code_challenge: codeChallenge ?? "",
      code_challenge_method: "S256",
    }),
  async exchange({ code, redirectUri, codeVerifier }) {
    const t = await xToken({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier ?? "",
    });
    const me = await requestJson<{ data: { id: string; name: string; username: string } }>(`${X_API}/users/me`, {
      headers: { Authorization: `Bearer ${t.access_token}` },
    });
    return [
      {
        externalId: me.data.id,
        name: me.data.name || `@${me.data.username}`,
        profileUrl: `https://x.com/${me.data.username}`,
        accessToken: t.access_token,
        refreshToken: t.refresh_token ?? null,
        tokenExpiresAt: inSec(t.expires_in),
      },
    ];
  },
  async refresh({ refreshToken }) {
    if (!refreshToken) throw new Error("Refresh token X tidak ada (izin offline.access tidak diberikan)");
    const t = await xToken({ grant_type: "refresh_token", refresh_token: refreshToken });
    return { accessToken: t.access_token, refreshToken: t.refresh_token ?? refreshToken, tokenExpiresAt: inSec(t.expires_in) };
  },
};

export const PROVIDERS: Record<Platform, OAuthProvider> = { tiktok, instagram, facebook, threads, x };

export function providerById(id: string | null | undefined): OAuthProvider | undefined {
  return Object.values(PROVIDERS).find((p) => p.id === id);
}

export function redirectUriFor(platform: Platform): string {
  return `${config.publicBaseUrl}/oauth/${platform}/callback`;
}

export function pkcePair() {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}
