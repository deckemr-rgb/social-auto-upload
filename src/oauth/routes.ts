import crypto from "node:crypto";
import { Router, type Response } from "express";
import { config } from "../config.js";
import { db } from "../db.js";
import { PLATFORMS, type Platform } from "../platforms/types.js";
import { logActivity } from "../services/activity.js";
import { sealToken } from "../services/tokens.js";
import { ApiError } from "../utils/http.js";
import { logger } from "../utils/logger.js";
import { pkcePair, PROVIDERS, redirectUriFor } from "./providers.js";

const log = logger("oauth");

/** Permintaan penautan yang sedang berjalan (state → siapa & untuk platform apa). Berlaku 15 menit. */
const pending = new Map<string, { platform: Platform; userId: string; verifier?: string; exp: number }>();
const STATE_TTL_MS = 15 * 60_000;

function prune() {
  const now = Date.now();
  for (const [k, v] of pending) if (v.exp < now) pending.delete(k);
}

const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);

// ---------- API dasbor (wajib login) ----------

export const oauthApiRouter = Router();

/** Daftar tombol Hubungkan: platform mana yang sudah disiapkan (ID & secret terisi). */
oauthApiRouter.get("/providers", (_req, res) => {
  res.json({
    baseUrlReady: Boolean(config.publicBaseUrl),
    providers: PLATFORMS.map((p) => {
      const pr = PROVIDERS[p];
      return { platform: p, label: pr.label, note: pr.note, configured: pr.configured() && Boolean(config.publicBaseUrl) };
    }),
  });
});

/** Mulai penautan: kembalikan URL halaman izin platform. */
oauthApiRouter.post("/:platform/start", (req, res) => {
  const platform = String(req.params.platform);
  if (!isPlatform(platform)) return res.status(404).json({ error: "Platform tidak dikenal" });
  if (!["owner", "admin"].includes(req.user?.role ?? ""))
    return res.status(403).json({ error: "Hanya Owner atau Admin yang dapat menautkan akun" });
  const provider = PROVIDERS[platform];
  if (!config.publicBaseUrl)
    return res.status(409).json({ error: "PUBLIC_BASE_URL di .env belum diisi (alamat https dasbor)." });
  if (!provider.configured())
    return res.status(409).json({ error: `Aplikasi developer ${provider.label} belum diatur di .env.` });

  prune();
  const state = crypto.randomBytes(24).toString("base64url");
  const pk = provider.usesPkce ? pkcePair() : undefined;
  pending.set(state, { platform, userId: req.user!.id, verifier: pk?.verifier, exp: Date.now() + STATE_TTL_MS });
  res.json({ url: provider.authorizeUrl({ state, redirectUri: redirectUriFor(platform), codeChallenge: pk?.challenge }) });
});

// ---------- Callback dari platform (publik) ----------

export const oauthCallbackRouter = Router();

/**
 * Cookie sesi dasbor memakai SameSite=Strict, jadi tidak ikut terkirim saat platform
 * mengarahkan balik ke sini. Karena itu pengguna dikenali dari `state`, lalu halaman kecil
 * ini memindahkan browser ke dasbor (navigasi dari situs sendiri → cookie sesi terkirim lagi).
 */
function backToDashboard(res: Response, params: Record<string, string>, message: string) {
  const target = `/?${new URLSearchParams(params)}`;
  res
    .status(200)
    .type("html")
    .send(
      `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<meta http-equiv="refresh" content="0;url=${target.replace(/"/g, "&quot;")}"><title>Menautkan akun…</title></head>` +
        `<body style="font-family:system-ui;padding:2rem;text-align:center"><p>${message.replace(/[<>&]/g, "")}</p>` +
        `<p><a href="${target.replace(/"/g, "&quot;")}">Kembali ke dasbor</a></p>` +
        `<script>location.replace(${JSON.stringify(target)})</script></body></html>`,
    );
}

function describe(err: unknown): string {
  if (err instanceof ApiError) {
    const b = err.body as any;
    const detail = b?.error?.message ?? b?.error_description ?? b?.error_message ?? b?.detail ?? b?.error;
    return typeof detail === "string" ? detail : `HTTP ${err.status}`;
  }
  return (err as Error).message;
}

oauthCallbackRouter.get("/:platform/callback", async (req, res) => {
  const platform = String(req.params.platform);
  const q = req.query as Record<string, string | undefined>;
  const entry = q.state ? pending.get(q.state) : undefined;
  if (q.state) pending.delete(q.state);

  if (!isPlatform(platform) || !entry || entry.platform !== platform || entry.exp < Date.now())
    return backToDashboard(res, { link_error: "Tautan penautan sudah kedaluwarsa. Silakan tekan Hubungkan lagi." }, "Penautan kedaluwarsa.");
  const provider = PROVIDERS[platform];

  if (q.error || !q.code) {
    const why = q.error === "access_denied" || q.error_reason === "user_denied" ? "Izin tidak diberikan." : q.error_description || q.error || "Tanpa kode izin.";
    await logActivity(entry.userId, "account.link_failed", `${provider.label}: ${why}`, "warn");
    return backToDashboard(res, { link_error: `Penautan ${provider.label} dibatalkan. ${why}` }, "Penautan dibatalkan.");
  }

  try {
    const linked = await provider.exchange({ code: q.code, redirectUri: redirectUriFor(platform), codeVerifier: entry.verifier });
    const now = new Date();
    for (const a of linked) {
      const data = {
        name: a.name,
        profileUrl: a.profileUrl ?? null,
        authType: "token",
        oauthProvider: provider.id,
        accessToken: sealToken(a.accessToken),
        refreshToken: sealToken(a.refreshToken),
        tokenExpiresAt: a.tokenExpiresAt ?? null,
        refreshExpiresAt: a.refreshExpiresAt ?? null,
        sessionStatus: "active",
        sessionMessage: null,
        sessionCheckedAt: now,
        linkedById: entry.userId,
      };
      await db.account.upsert({
        where: { platform_externalId: { platform, externalId: a.externalId } },
        create: { platform, externalId: a.externalId, ...data },
        update: data,
      });
    }
    const names = linked.map((a) => a.name).join(", ");
    await logActivity(entry.userId, "account.link", `${provider.label} · ${names} (Hubungkan akun)`);
    backToDashboard(res, { linked: platform, n: String(linked.length) }, `Akun ${provider.label} berhasil ditautkan.`);
  } catch (err) {
    const why = describe(err);
    log.error(`callback ${platform}: ${why}`);
    await logActivity(entry.userId, "account.link_failed", `${provider.label}: ${why}`, "error");
    backToDashboard(res, { link_error: `Gagal menautkan ${provider.label}: ${why}` }, "Penautan gagal.");
  }
});
