import fs from "node:fs/promises";
import { Router } from "express";
import { z } from "zod";
import { deriveAccountId, parseCookies, REQUIRED_COOKIES } from "../browser/cookies.js";
import { getDriver } from "../browser/registry.js";
import { db } from "../db.js";
import { PLATFORMS } from "../platforms/types.js";
import { logActivity } from "../services/activity.js";
import { checkSession } from "../services/browserSession.js";
import { buildInsights, collectAll, collector, collectorStatus } from "../services/insights.js";
import { sessionMonitor } from "../services/scheduler.js";
import { config } from "../config.js";
import { validatorFor } from "../services/publisher.js";
import { aiCaptionAvailable, CaptionAiError, generateCaption, LANGUAGES, TONES } from "../services/captionAi.js";
import { isLocalUpload, localUploadPath, saveUpload, UPLOAD_URL_PREFIX, UploadError } from "../services/uploads.js";
import { encrypt } from "../utils/crypto.js";

export const router = Router();

// ---------- Platform ----------

/** Batasan tiap platform (mode cookie) + nama cookie wajib, dipakai dashboard. */
router.get("/platforms", (_req, res) => {
  res.json(
    Object.fromEntries(
      PLATFORMS.map((p) => [p, { ...getDriver(p).capabilities, requiredCookies: REQUIRED_COOKIES[p] }]),
    ),
  );
});

// ---------- Akun ----------

/** Field aman untuk dikirim ke client (cookie & token TIDAK pernah dikirim). */
const accountPublic = {
  id: true,
  platform: true,
  name: true,
  externalId: true,
  authType: true,
  sessionStatus: true,
  sessionMessage: true,
  sessionCheckedAt: true,
  profileUrl: true,
  oauthProvider: true,
  tokenExpiresAt: true,
  createdAt: true,
} as const;

/** Tautan profil: yang terbaca dari halaman platform, atau dibentuk dari ID akun bila platformnya mendukung. */
export function profileLink(a: { platform: string; externalId: string; profileUrl?: string | null }): string | null {
  if (a.profileUrl) return a.profileUrl;
  if (a.externalId.startsWith("h-")) return null;
  if (a.platform === "facebook") return `https://www.facebook.com/profile.php?id=${encodeURIComponent(a.externalId)}`;
  if (a.platform === "x") return `https://x.com/i/user/${encodeURIComponent(a.externalId)}`;
  return null;
}
const withLink = <T extends { platform: string; externalId: string; profileUrl?: string | null }>(a: T) => ({
  ...a,
  profileUrl: profileLink(a),
});

const cookieAccountSchema = z.object({
  platform: z.enum(PLATFORMS),
  name: z.string().trim().min(1),
  cookies: z.string().min(1),
});

const tokenAccountSchema = z.object({
  platform: z.enum(PLATFORMS),
  name: z.string().trim().min(1),
  externalId: z.string().min(1),
  accessToken: z.string().min(1),
});

/**
 * Tambah akun lewat cookie (utama). Kalau cookie untuk akun yang sama ditempel lagi,
 * akun lama diperbarui (dipakai saat sesi kedaluwarsa).
 * Token API resmi tetap didukung: kirim { platform, name, externalId, accessToken }.
 */
router.post("/accounts", async (req, res) => {
  if (req.body?.accessToken) {
    const data = tokenAccountSchema.parse(req.body);
    const acc = await db.account.upsert({
      where: { platform_externalId: { platform: data.platform, externalId: data.externalId } },
      create: { ...data, authType: "token", sessionStatus: "active" },
      update: { ...data, authType: "token" },
      select: accountPublic,
    });
    await logActivity(req.user?.id, "account.add", `${acc.platform} · ${acc.name} (token API)`);
    return res.status(201).json(withLink(acc));
  }

  const data = cookieAccountSchema.parse(req.body);
  let cookies;
  try {
    cookies = parseCookies(data.cookies, data.platform);
  } catch (err) {
    return res.status(422).json({ error: (err as Error).message });
  }
  const externalId = deriveAccountId(data.platform, cookies);
  const fields = {
    name: data.name,
    authType: "cookie",
    cookiesEnc: encrypt(JSON.stringify(cookies)),
    sessionStatus: "checking",
    sessionMessage: null,
  };
  const acc = await db.account.upsert({
    where: { platform_externalId: { platform: data.platform, externalId } },
    create: { platform: data.platform, externalId, ...fields },
    update: fields,
    select: accountPublic,
  });

  await logActivity(req.user?.id, "account.add", `${acc.platform} · ${acc.name}`);
  // Cek sesi di latar belakang; client memantau lewat GET /accounts
  void checkSession(acc.id);
  res.status(201).json(withLink(acc));
});

router.get("/accounts", async (_req, res) => {
  res.json((await db.account.findMany({ select: accountPublic, orderBy: { createdAt: "asc" } })).map(withLink));
});

/** Cek ulang apakah cookie masih login (jalan di latar belakang). */
router.post("/accounts/:id/check", async (req, res) => {
  const acc = await db.account.findUnique({ where: { id: req.params.id } });
  if (!acc) return res.status(404).json({ error: "Akun tidak ditemukan" });
  if (acc.authType !== "cookie") return res.status(400).json({ error: "Hanya untuk akun cookie" });
  await db.account.update({ where: { id: acc.id }, data: { sessionStatus: "checking" } });
  await logActivity(req.user?.id, "account.check", `${acc.platform} · ${acc.name}`);
  void checkSession(acc.id);
  res.status(202).json({ status: "checking" });
});

router.delete("/accounts/:id", async (req, res) => {
  const busy = await db.postTarget.count({ where: { accountId: req.params.id, status: "publishing" } });
  if (busy) return res.status(409).json({ error: "Akun sedang mengunggah, coba lagi nanti" });
  const acc = await db.account.delete({ where: { id: req.params.id } });
  await logActivity(req.user?.id, "account.delete", `${acc.platform} · ${acc.name}`, "warn");
  res.status(204).end();
});

// ---------- Upload media ----------

/** Body = isi file mentah. Header: Content-Type (tipe file), X-Filename (nama asli, URL-encoded). */
router.post("/uploads", async (req, res) => {
  try {
    res.status(201).json(await saveUpload(req));
  } catch (err) {
    if (err instanceof UploadError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

/** Hapus file yang batal dipakai (mis. dihapus dari form sebelum post dibuat). */
router.delete("/uploads/:name", async (req, res) => {
  const url = UPLOAD_URL_PREFIX + req.params.name;
  const file = localUploadPath(url);
  if (!file) return res.status(400).json({ error: "Nama file tidak valid" });
  const used = await db.post.findFirst({
    where: { mediaJson: { contains: req.params.name }, status: { in: ["scheduled", "processing"] } },
  });
  if (used) return res.status(409).json({ error: "File masih dipakai post yang belum diunggah" });
  await fs.rm(file, { force: true });
  res.status(204).end();
});

// ---------- Post ----------

const mediaUrl = z
  .string()
  .refine((u) => /^https?:\/\/\S+$/i.test(u) || localUploadPath(u) !== null, "Harus URL http(s) atau file hasil upload");

const postSchema = z.object({
  title: z.string().trim().min(1, "Judul konten wajib diisi").max(120, "Judul konten maksimal 120 karakter"),
  caption: z.string().default(""),
  media: z.array(z.object({ type: z.enum(["image", "video"]), url: mediaUrl })).default([]),
  scheduledAt: z.coerce.date().optional(), // kosong = sekarang
  targets: z
    .array(z.object({ accountId: z.string(), options: z.record(z.unknown()).default({}) }))
    .min(1),
});

// ---------- Caption AI ----------

router.get("/captions/ai-status", (_req, res) => {
  res.json({ available: aiCaptionAvailable(), tones: Object.keys(TONES), languages: Object.keys(LANGUAGES) });
});

const captionSchema = z.object({
  title: z.string().trim().min(1, "Judul konten wajib diisi sebelum membuat caption").max(200),
  brief: z.string().trim().max(1500, "Arahan maksimal 1500 karakter").optional().default(""),
  tone: z.enum(Object.keys(TONES) as [keyof typeof TONES, ...(keyof typeof TONES)[]]).default("profesional"),
  language: z.enum(["id", "en"]).default("id"),
  platforms: z.array(z.enum(PLATFORMS)).default([]),
  hashtags: z.boolean().default(true),
  emoji: z.boolean().default(true),
  media: z.array(z.string()).max(20).default([]),
});

router.post("/captions/generate", async (req, res) => {
  const body = captionSchema.parse(req.body);
  try {
    const out = await generateCaption({ ...body, platforms: [...new Set(body.platforms)] });
    await logActivity(req.user?.id, "caption.ai", `Caption AI untuk "${body.title}" (${[...out.caption].length} karakter)`);
    res.json(out);
  } catch (err) {
    if (err instanceof CaptionAiError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

router.post("/posts", async (req, res) => {
  const body = postSchema.parse(req.body);

  // File hasil upload harus masih ada di server
  for (const m of body.media) {
    const file = localUploadPath(m.url);
    if (file && !(await fs.stat(file).catch(() => null)))
      return res.status(422).json({ error: `File ${m.url} tidak ditemukan, upload ulang` });
  }
  const hasLocal = body.media.some((m) => isLocalUpload(m.url));

  // Validasi per platform sebelum disimpan, supaya error ketahuan di awal
  const accounts = await db.account.findMany({
    where: { id: { in: body.targets.map((t) => t.accountId) } },
  });
  const problems: Record<string, string[]> = {};
  for (const t of body.targets) {
    const acc = accounts.find((a) => a.id === t.accountId);
    if (!acc) {
      problems[t.accountId] = ["Akun tidak ditemukan"];
      continue;
    }
    const errs = validatorFor(acc).validate({ caption: body.caption, media: body.media, options: t.options });
    // API resmi menarik media dari URL publik, jadi tidak bisa memakai file yang hanya ada di server ini
    if (acc.authType === "token" && hasLocal)
      errs.push("Akun mode token butuh media berupa URL publik, bukan file upload");
    if (errs.length) problems[`${acc.platform}:${acc.name}`] = errs;
  }
  if (Object.keys(problems).length) return res.status(422).json({ error: "Validasi gagal", problems });

  const post = await db.post.create({
    data: {
      title: body.title,
      createdById: req.user?.id,
      caption: body.caption,
      mediaJson: JSON.stringify(body.media),
      scheduledAt: body.scheduledAt ?? new Date(),
      targets: {
        create: body.targets.map((t) => ({ accountId: t.accountId, optionsJson: JSON.stringify(t.options) })),
      },
    },
    include: { targets: true },
  });
  const when = post.scheduledAt > new Date(Date.now() + 60_000) ? `dijadwalkan ${post.scheduledAt.toISOString()}` : "segera";
  await logActivity(req.user?.id, "post.create", `"${post.title}" ke ${body.targets.length} akun, ${when}`);
  res.status(201).json(post);
});

const postInclude = {
  targets: { include: { account: { select: { platform: true, name: true, externalId: true, profileUrl: true } } } },
  createdBy: { select: { displayName: true, username: true } },
} as const;

/** Tambahkan tautan profil akun ke setiap target (untuk tombol "Buka profil" di riwayat). */
function shapePost<P extends { targets: { account: { platform: string; externalId: string; profileUrl: string | null } }[] }>(p: P) {
  return { ...p, targets: p.targets.map((t) => ({ ...t, account: withLink(t.account) })) };
}

router.get("/posts", async (_req, res) => {
  const posts = await db.post.findMany({ orderBy: { scheduledAt: "desc" }, take: 100, include: postInclude });
  res.json(posts.map(shapePost));
});

router.get("/posts/:id", async (req, res) => {
  const post = await db.post.findUnique({ where: { id: req.params.id }, include: postInclude });
  if (!post) return res.status(404).json({ error: "Publikasi tidak ditemukan" });
  res.json(shapePost(post));
});

/** Batalkan post yang belum diproses. */
router.delete("/posts/:id", async (req, res) => {
  const post = await db.post.findUnique({ where: { id: req.params.id } });
  const r = await db.post.deleteMany({ where: { id: req.params.id, status: "scheduled" } });
  if (r.count === 0) return res.status(409).json({ error: "Publikasi sudah diproses atau tidak ditemukan" });
  await logActivity(req.user?.id, "post.cancel", `"${post?.title ?? ""}" dibatalkan`, "warn");
  res.status(204).end();
});

// ---------- Peringatan, ringkasan operasional & log aktivitas ----------

/**
 * Peringatan untuk dashboard: akun dengan sesi bermasalah, publikasi terjadwal (24 jam ke depan)
 * yang akan gagal karena sesinya bermasalah, dan jumlah kegagalan 24 jam terakhir.
 */
router.get("/alerts", async (_req, res) => {
  const problem = await db.account.findMany({
    where: { authType: "cookie", sessionStatus: { in: ["expired", "error"] } },
    select: { id: true, platform: true, name: true, sessionStatus: true, sessionMessage: true, sessionCheckedAt: true },
  });
  const ids = problem.map((a) => a.id);
  const atRisk = ids.length
    ? await db.post.findMany({
        where: {
          status: "scheduled",
          scheduledAt: { lte: new Date(Date.now() + 24 * 3600_000) },
          targets: { some: { accountId: { in: ids } } },
        },
        select: { id: true, title: true, scheduledAt: true },
        orderBy: { scheduledAt: "asc" },
      })
    : [];
  const failed24h = await db.postTarget.count({
    where: { status: "failed", updatedAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
  });
  res.json({
    accounts: problem,
    atRiskPosts: atRisk,
    failed24h,
    monitor: { intervalMin: config.sessionCheckIntervalMin, ...sessionMonitor },
  });
});

/** Data "Ruang Kendali": apa yang sedang dikerjakan sistem saat ini (dipakai animasi kantor). */
router.get("/overview", async (_req, res) => {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [accounts, working, queue, todayTargets, recent] = await Promise.all([
    db.account.findMany({ select: { id: true, platform: true, name: true, sessionStatus: true } }),
    db.postTarget.findMany({
      where: { status: "publishing" },
      select: { updatedAt: true, account: { select: { platform: true, name: true } }, post: { select: { title: true } } },
    }),
    db.post.findMany({
      where: { status: { in: ["scheduled", "processing"] } },
      select: { id: true, title: true, status: true, scheduledAt: true, targets: { select: { account: { select: { platform: true } } } } },
      orderBy: { scheduledAt: "asc" },
      take: 20,
    }),
    db.postTarget.groupBy({ by: ["status"], where: { updatedAt: { gte: startOfDay } }, _count: true }),
    db.activity.findMany({
      orderBy: { createdAt: "desc" },
      take: 12,
      include: { user: { select: { displayName: true } } },
    }),
  ]);
  const count = (s: string) => todayTargets.find((g) => g.status === s)?._count ?? 0;
  res.json({
    now: new Date(),
    dryRun: config.dryRun,
    accounts,
    working: working.map((w) => ({ platform: w.account.platform, account: w.account.name, title: w.post.title, since: w.updatedAt })),
    queue: queue.map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      scheduledAt: p.scheduledAt,
      platforms: [...new Set(p.targets.map((t) => t.account.platform))],
    })),
    today: { published: count("published"), failed: count("failed") },
    monitor: { intervalMin: config.sessionCheckIntervalMin, ...sessionMonitor },
    recent: recent.map((a) => ({ ...a, user: a.user?.displayName ?? "Sistem" })),
  });
});

router.get("/activity", async (req, res) => {
  const q = z
    .object({ limit: z.coerce.number().int().min(1).max(300).default(100), level: z.enum(["info", "warn", "error"]).optional() })
    .parse(req.query);
  const items = await db.activity.findMany({
    where: q.level ? { level: q.level } : {},
    orderBy: { createdAt: "desc" },
    take: q.limit,
    include: { user: { select: { displayName: true, role: true } } },
  });
  res.json(items.map((a) => ({ ...a, user: a.user ? `${a.user.displayName}` : "Sistem", role: a.user?.role ?? "system" })));
});

// ---------- Insight ----------

/** Ringkasan insight: KPI, grafik harian, per platform, konten teratas, waktu terbaik, pengikut. */
router.get("/insights", async (req, res) => {
  const q = z
    .object({
      days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d), "Periode harus 7, 30, atau 90 hari").default(30),
      platform: z.enum(PLATFORMS).optional().or(z.literal("").transform(() => undefined)),
      accountId: z.string().max(40).optional().or(z.literal("").transform(() => undefined)),
    })
    .parse(req.query);
  res.json(await buildInsights(q));
});

/** Status pengambilan insight (untuk indikator progres). */
router.get("/insights/status", async (_req, res) => {
  res.json(await collectorStatus());
});

/** Ambil ulang insight semua akun aktif sekarang (berjalan di latar belakang). */
router.post("/insights/refresh", async (req, res) => {
  if (collector.running) return res.status(409).json({ error: "Pengambilan insight sedang berjalan" });
  void collectAll({ userId: req.user?.id ?? null });
  res.status(202).json({ status: "running" });
});
