// Insight konten: ambil angka (tayangan, suka, komentar, dibagikan, disimpan) dari postingan yang sudah
// terbit, simpan riwayatnya, dan olah menjadi ringkasan untuk halaman Insight.
//
// Satu kunjungan per akun: halaman profil / studio memuat postingan terbaru sekaligus, lalu tiap
// postingan dicocokkan dengan publikasi di dasbor berdasarkan teks caption dan waktu terbit.

import type { Account, PostTarget } from "@prisma/client";
import { BrowserError } from "../browser/helpers.js";
import { getMetricsReader, type FeedPost, type FeedResult } from "../browser/metrics.js";
import { withAccountPage } from "../browser/runtime.js";
import type { StoredCookie } from "../browser/cookies.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { decrypt, encrypt } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { logActivity } from "./activity.js";
import { analyze } from "./insightAnalysis.js";

const log = logger("insight");
const DAY = 86400e3;
/** Postingan yang lebih tua dari ini tidak lagi dipantau (angkanya tetap tersimpan). */
const TRACK_DAYS = 90;

// ================================================================ pengambilan

export const collector = {
  running: false,
  total: 0,
  done: 0,
  current: null as string | null,
  startedAt: null as Date | null,
  finishedAt: null as Date | null,
  nextRunAt: null as Date | null,
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Caption dianggap sama bila awalannya sama (platform kadang memotong teks panjang). */
function sameText(a: string, b: string) {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const k = Math.min(na.length, nb.length, 48);
  return k >= 6 && na.slice(0, k) === nb.slice(0, k);
}

type TrackedTarget = PostTarget & { post: { caption: string; scheduledAt: Date } };

/** Pilih postingan platform untuk tiap publikasi yang belum tertaut. */
function matchPosts(targets: TrackedTarget[], feed: FeedPost[]) {
  const byId = new Map(feed.map((p) => [p.id, p]));
  const used = new Set<string>();
  const pairs: [TrackedTarget, FeedPost][] = [];
  // 1) yang sudah tertaut sebelumnya: cocokkan lewat id
  for (const t of targets) {
    const p = t.externalId ? byId.get(t.externalId) : undefined;
    if (p) {
      pairs.push([t, p]);
      used.add(p.id);
    }
  }
  // 2) sisanya: caption + waktu terbit (yang paling dekat waktunya menang)
  const open = targets.filter((t) => !pairs.some(([x]) => x.id === t.id));
  for (const t of open.sort((a, b) => +(b.publishedAt ?? 0) - +(a.publishedAt ?? 0))) {
    const at = (t.publishedAt ?? t.post.scheduledAt).getTime();
    const caption = t.post.caption.trim();
    let best: FeedPost | undefined;
    let bestGap = Infinity;
    for (const p of feed) {
      if (used.has(p.id)) continue;
      const gap = p.createdAt ? Math.abs(p.createdAt.getTime() - at) : NaN;
      if (caption && p.text) {
        if (!sameText(caption, p.text)) continue;
        if (!Number.isNaN(gap) && gap > 6 * 3600e3) continue;
      } else {
        // tanpa caption: hanya waktu, harus sangat dekat
        if (Number.isNaN(gap) || gap > 30 * 60e3) continue;
      }
      const score = Number.isNaN(gap) ? 12 * 3600e3 : gap;
      if (score < bestGap) [best, bestGap] = [p, score];
    }
    if (best) {
      pairs.push([t, best]);
      used.add(best.id);
    }
  }
  return pairs;
}

const METRIC_KEYS = ["views", "likes", "comments", "shares", "saves"] as const;

async function storeTarget(t: TrackedTarget, p: FeedPost) {
  const values = Object.fromEntries(METRIC_KEYS.map((k) => [k, p[k] ?? null])) as Record<(typeof METRIC_KEYS)[number], number | null>;
  await db.postTarget.update({
    where: { id: t.id },
    data: { externalId: p.id, url: p.url ?? t.url, metricsAt: new Date(), ...values },
  });
  // Riwayat: simpan bila angka berubah, atau minimal satu titik per 6 jam
  const last = await db.postMetric.findFirst({ where: { targetId: t.id }, orderBy: { collectedAt: "desc" } });
  const changed = !last || METRIC_KEYS.some((k) => (last[k] ?? null) !== values[k]);
  if (changed || Date.now() - last.collectedAt.getTime() > 6 * 3600e3)
    await db.postMetric.create({ data: { targetId: t.id, ...values } });
}

/** Isi publishedAt untuk publikasi lama (sebelum kolom ini ada): updatedAt saat itu = waktu terbit. */
async function backfillPublishedAt() {
  const old = await db.postTarget.findMany({ where: { status: "published", publishedAt: null, metricsAt: null } });
  for (const t of old) await db.postTarget.update({ where: { id: t.id }, data: { publishedAt: t.updatedAt } });
}

/** Ambil insight satu akun. Tidak melempar error: kegagalan dicatat di akun. */
export async function collectAccount(accountId: string) {
  const account = await db.account.findUniqueOrThrow({ where: { id: accountId } });
  const targets = (await db.postTarget.findMany({
    where: {
      accountId,
      status: "published",
      NOT: { externalId: { startsWith: "dry-run" } },
      publishedAt: { gte: new Date(Date.now() - TRACK_DAYS * DAY) },
    },
    include: { post: { select: { caption: true, scheduledAt: true } } },
  })) as TrackedTarget[];

  try {
    if (account.authType !== "cookie" || !account.cookiesEnc) throw new BrowserError("Insight hanya tersedia untuk akun mode cookie", false);
    const reader = getMetricsReader(account.platform);
    const cookies = JSON.parse(decrypt(account.cookiesEnc)) as StoredCookie[];
    const read = () =>
      withAccountPage(
        account.platform,
        cookies,
        (page) => reader(page, { platform: account.platform, profileUrl: account.profileUrl }),
        { background: true },
      );
    // Browser bisa tertutup/crash di tengah jalan (mis. Chrome dimatikan atau kehabisan memori). Itu bukan
    // masalah akun: coba sekali lagi dengan browser baru sebelum mencatatnya sebagai gagal.
    const { result, cookies: fresh } = await read().catch(async (err: Error) => {
      if (!/has been closed|Target crashed|browser has disconnected/i.test(err.message)) throw err;
      log.warn(`${account.platform}/${account.name}: browser tertutup saat membaca insight, mencoba ulang`);
      return read();
    });
    const feed: FeedResult = result;
    const pairs = matchPosts(targets, feed.posts);
    for (const [t, p] of pairs) await storeTarget(t, p);

    if (feed.followers !== undefined) {
      const last = await db.accountMetric.findFirst({ where: { accountId }, orderBy: { collectedAt: "desc" } });
      if (!last || last.followers !== feed.followers || Date.now() - last.collectedAt.getTime() > 6 * 3600e3)
        await db.accountMetric.create({ data: { accountId, followers: feed.followers } });
    }
    await db.account.update({
      where: { id: accountId },
      data: {
        metricsAt: new Date(),
        metricsError: null,
        cookiesEnc: encrypt(JSON.stringify(fresh)),
        ...(feed.followers !== undefined ? { followers: feed.followers } : {}),
      },
    });
    log.info(`${account.platform}/${account.name}: ${feed.posts.length} postingan terbaca, ${pairs.length}/${targets.length} publikasi tertaut`);
    return { ok: true, read: feed.posts.length, matched: pairs.length, tracked: targets.length };
  } catch (err) {
    const message = (err as Error).message.split("\n")[0];
    await db.account.update({ where: { id: accountId }, data: { metricsAt: new Date(), metricsError: message } });
    log.warn(`${account.platform}/${account.name}: ${message}`);
    return { ok: false, error: message };
  }
}

async function eligibleAccounts(staleBefore?: Date): Promise<Account[]> {
  return db.account.findMany({
    where: {
      authType: "cookie",
      sessionStatus: "active",
      ...(staleBefore ? { OR: [{ metricsAt: null }, { metricsAt: { lt: staleBefore } }] } : {}),
    },
    orderBy: { platform: "asc" },
  });
}

/** Ambil insight beberapa akun berurutan (satu browser pada satu waktu). */
export async function collectAll(opts: { staleBefore?: Date; userId?: string | null } = {}) {
  if (collector.running) return false;
  collector.running = true;
  try {
    await backfillPublishedAt();
    const accounts = await eligibleAccounts(opts.staleBefore);
    Object.assign(collector, { total: accounts.length, done: 0, startedAt: new Date(), finishedAt: null });
    let failed = 0;
    for (const acc of accounts) {
      // Jangan ganggu akun yang sedang mengunggah
      if (await db.postTarget.count({ where: { accountId: acc.id, status: "publishing" } })) continue;
      collector.current = `${acc.platform} · ${acc.name}`;
      const r = await collectAccount(acc.id);
      if (!r.ok) failed++;
      collector.done++;
    }
    if (opts.userId !== undefined || accounts.length)
      await logActivity(
        opts.userId ?? null,
        "insight.collected",
        `Insight diperbarui untuk ${accounts.length} akun${failed ? `, ${failed} gagal` : ""}`,
        failed ? "warn" : "info",
      );
  } catch (err) {
    log.error("pengambilan insight gagal", err);
  } finally {
    Object.assign(collector, { running: false, current: null, finishedAt: new Date() });
  }
  return true;
}

/** Pemantau rutin: ambil ulang insight akun yang datanya lebih tua dari METRICS_INTERVAL_MIN. */
export function startInsightMonitor() {
  const intervalMs = config.metricsIntervalMin * 60e3;
  if (intervalMs <= 0) return log.info("pengambilan insight otomatis nonaktif (METRICS_INTERVAL_MIN=0)");
  log.info(`pengambilan insight otomatis tiap ${config.metricsIntervalMin} menit`);
  const CHECK_EVERY = Math.min(intervalMs, 15 * 60e3);
  const run = async () => {
    // Hanya bila ada publikasi yang masih dipantau
    const tracked = await db.postTarget.count({
      where: { status: "published", publishedAt: { gte: new Date(Date.now() - TRACK_DAYS * DAY) } },
    });
    if (tracked || (await db.postTarget.count({ where: { status: "published", publishedAt: null } })))
      await collectAll({ staleBefore: new Date(Date.now() - intervalMs) });
    collector.nextRunAt = new Date(Date.now() + CHECK_EVERY);
  };
  collector.nextRunAt = new Date(Date.now() + 3 * 60e3);
  setTimeout(() => {
    void run();
    setInterval(run, CHECK_EVERY);
  }, 3 * 60e3);
}

// ================================================================ ringkasan untuk dasbor

const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
const interactions = (m: { likes: number | null; comments: number | null; shares: number | null; saves: number | null }) =>
  sum([m.likes, m.comments, m.shares, m.saves]);

/** Tanggal (YYYY-MM-DD) dalam zona Asia/Jakarta. */
const dayKey = (d: Date) => new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10);

/** Status pengambilan + waktu pengambilan terakhir (dari database, tetap ada setelah server dijalankan ulang). */
export async function collectorStatus() {
  const last = await db.account.aggregate({ _max: { metricsAt: true } });
  return { ...collector, finishedAt: collector.finishedAt ?? last._max.metricsAt, intervalMin: config.metricsIntervalMin };
}

export async function buildInsights(opts: { days: number; platform?: string; accountId?: string }) {
  const now = Date.now();
  const from = new Date(now - opts.days * DAY);
  const prevFrom = new Date(now - 2 * opts.days * DAY);
  const accountWhere = {
    ...(opts.platform ? { platform: opts.platform } : {}),
    ...(opts.accountId ? { id: opts.accountId } : {}),
  };

  const targets = await db.postTarget.findMany({
    where: { status: "published", NOT: { externalId: { startsWith: "dry-run" } }, account: accountWhere },
    include: {
      post: { select: { id: true, title: true, caption: true, mediaJson: true, scheduledAt: true, createdBy: { select: { displayName: true } } } },
      account: { select: { id: true, name: true, platform: true } },
      metrics: { where: { collectedAt: { gte: prevFrom } }, orderBy: { collectedAt: "asc" } },
    },
  });
  // Nilai terakhir sebelum jendela perbandingan, sebagai titik awal pertumbuhan
  const baselines = new Map<string, { views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null }>();
  for (const t of targets) {
    const b = await db.postMetric.findFirst({ where: { targetId: t.id, collectedAt: { lt: prevFrom } }, orderBy: { collectedAt: "desc" } });
    if (b) baselines.set(t.id, b);
  }

  // ---- pertumbuhan harian dari riwayat angka
  type Vals = { views: number; likes: number; comments: number; shares: number; saves: number };
  const zero = (): Vals => ({ views: 0, likes: 0, comments: 0, shares: 0, saves: 0 });
  const daily = new Map<string, Vals>();
  for (let t = prevFrom.getTime(); t <= now; t += DAY) daily.set(dayKey(new Date(t)), zero());
  for (const t of targets) {
    const pub = (t.publishedAt ?? t.post.scheduledAt).getTime();
    let prev: Vals | null = baselines.has(t.id)
      ? Object.fromEntries(METRIC_KEYS.map((k) => [k, baselines.get(t.id)![k] ?? 0])) as Vals
      : null;
    for (const m of t.metrics) {
      const cur = Object.fromEntries(METRIC_KEYS.map((k) => [k, m[k] ?? 0])) as Vals;
      // Titik pertama: dihitung sebagai pertumbuhan hanya bila postingan masih baru (≤7 hari);
      // postingan lama yang baru mulai dipantau tidak menumpahkan seluruh angkanya ke satu hari.
      const base = prev ?? (m.collectedAt.getTime() - pub <= 7 * DAY ? zero() : null);
      if (base) {
        const bucket = daily.get(dayKey(m.collectedAt));
        if (bucket) for (const k of METRIC_KEYS) bucket[k] += Math.max(0, cur[k] - base[k]);
      }
      prev = cur;
    }
  }
  const days = [...daily.entries()].sort(([a], [b]) => a.localeCompare(b));
  const fromKey = dayKey(from);
  const series = days.filter(([d]) => d > fromKey).map(([date, v]) => ({ date, ...v, interactions: v.likes + v.comments + v.shares + v.saves }));
  const prevSeries = days.filter(([d]) => d <= fromKey).map(([, v]) => v);
  const kpi = Object.fromEntries(
    METRIC_KEYS.map((k) => [k, { value: sum(series.map((s) => s[k])), previous: sum(prevSeries.map((s) => s[k])) }]),
  ) as Record<(typeof METRIC_KEYS)[number], { value: number; previous: number }>;

  // ---- konten yang terbit dalam periode
  const inRange = targets.filter((t) => (t.publishedAt ?? t.post.scheduledAt) >= from);
  const inPrev = targets.filter((t) => {
    const at = t.publishedAt ?? t.post.scheduledAt;
    return at >= prevFrom && at < from;
  });
  const er = (list: typeof targets) => {
    const withViews = list.filter((t) => (t.views ?? 0) > 0);
    const v = sum(withViews.map((t) => t.views));
    return v ? sum(withViews.map((t) => interactions(t))) / v : null;
  };

  const posts = inRange
    .map((t) => {
      const media = (() => {
        try {
          return (JSON.parse(t.post.mediaJson) as { type: string; url: string }[])[0] ?? null;
        } catch {
          return null;
        }
      })();
      return {
        targetId: t.id,
        postId: t.post.id,
        title: t.post.title || t.post.caption.split("\n")[0].slice(0, 80) || "(tanpa judul)",
        platform: t.account.platform,
        account: t.account.name,
        creator: t.post.createdBy?.displayName ?? null,
        publishedAt: t.publishedAt ?? t.post.scheduledAt,
        url: t.url,
        media,
        views: t.views,
        likes: t.likes,
        comments: t.comments,
        shares: t.shares,
        saves: t.saves,
        interactions: t.metricsAt ? interactions(t) : null,
        er: t.views ? interactions(t) / t.views : null,
        metricsAt: t.metricsAt,
      };
    })
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || (b.interactions ?? -1) - (a.interactions ?? -1));

  // ---- per platform (angka terkini konten dalam periode)
  const platforms = [...new Set(inRange.map((t) => t.account.platform))].map((platform) => {
    const list = inRange.filter((t) => t.account.platform === platform);
    return {
      platform,
      posts: list.length,
      tracked: list.filter((t) => t.metricsAt).length,
      views: sum(list.map((t) => t.views)),
      likes: sum(list.map((t) => t.likes)),
      comments: sum(list.map((t) => t.comments)),
      shares: sum(list.map((t) => t.shares)),
      saves: sum(list.map((t) => t.saves)),
      er: er(list),
    };
  });

  // ---- waktu terbit terbaik: hari × blok 3 jam, rata-rata interaksi per konten
  const heat: { posts: number; interactions: number }[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 8 }, () => ({ posts: 0, interactions: 0 })),
  );
  for (const t of targets.filter((x) => x.metricsAt)) {
    const local = new Date((t.publishedAt ?? t.post.scheduledAt).getTime() + 7 * 3600e3);
    const cell = heat[(local.getUTCDay() + 6) % 7][Math.floor(local.getUTCHours() / 3)];
    cell.posts++;
    cell.interactions += interactions(t);
  }

  // ---- pengikut per akun
  const accounts = await db.account.findMany({
    where: accountWhere,
    select: {
      id: true, name: true, platform: true, followers: true, metricsAt: true, metricsError: true, authType: true, sessionStatus: true,
      metrics: { where: { collectedAt: { gte: prevFrom } }, orderBy: { collectedAt: "asc" }, select: { followers: true, collectedAt: true } },
    },
    orderBy: [{ platform: "asc" }, { name: "asc" }],
  });
  const followerRows = accounts.map((a) => {
    const inWin = a.metrics.filter((m) => m.collectedAt >= from);
    const start = a.metrics.filter((m) => m.collectedAt < from).at(-1) ?? inWin[0];
    return {
      id: a.id,
      name: a.name,
      platform: a.platform,
      followers: a.followers,
      change: a.followers !== null && start ? a.followers - start.followers : null,
      trend: inWin.map((m) => ({ t: m.collectedAt, v: m.followers })),
      metricsAt: a.metricsAt,
      metricsError: a.metricsError,
      supported: a.authType === "cookie",
      sessionActive: a.sessionStatus === "active",
    };
  });
  const followersNow = sum(followerRows.map((r) => r.followers));
  const followersChange = followerRows.some((r) => r.change !== null) ? sum(followerRows.map((r) => r.change)) : null;

  // ---- keberhasilan publikasi
  const attempts = await db.postTarget.groupBy({
    by: ["status"],
    where: { account: accountWhere, post: { scheduledAt: { gte: from } }, NOT: { externalId: { startsWith: "dry-run" } } },
    _count: true,
  });
  const count = (s: string) => attempts.find((a) => a.status === s)?._count ?? 0;

  // ---- rincian tambahan & temuan otomatis
  const attemptRows = await db.postTarget.findMany({
    where: { account: accountWhere, post: { scheduledAt: { gte: from } }, NOT: { externalId: { startsWith: "dry-run" } } },
    select: { status: true, error: true, account: { select: { platform: true } } },
  });
  const analysis = analyze({
    days: opts.days,
    from,
    inRange: inRange.map((t) => ({
      platform: t.account.platform,
      accountId: t.account.id,
      account: t.account.name,
      publishedAt: t.publishedAt ?? t.post.scheduledAt,
      mediaJson: t.post.mediaJson,
      caption: t.post.caption,
      title: t.post.title || t.post.caption.split("\n")[0].slice(0, 80) || "(tanpa judul)",
      creator: t.post.createdBy?.displayName ?? null,
      tracked: Boolean(t.metricsAt),
      views: t.views,
      likes: t.likes,
      comments: t.comments,
      shares: t.shares,
      saves: t.saves,
    })),
    attempts: attemptRows.map((a) => ({ platform: a.account.platform, status: a.status, error: a.error })),
    followers: followerRows,
    heat,
    kpi: {
      views: kpi.views,
      interactions: {
        value: kpi.likes.value + kpi.comments.value + kpi.shares.value + kpi.saves.value,
        previous: kpi.likes.previous + kpi.comments.previous + kpi.shares.previous + kpi.saves.previous,
      },
    },
  });

  return {
    range: { days: opts.days, from, to: new Date(now) },
    kpi: {
      ...kpi,
      interactions: {
        value: kpi.likes.value + kpi.comments.value + kpi.shares.value + kpi.saves.value,
        previous: kpi.likes.previous + kpi.comments.previous + kpi.shares.previous + kpi.saves.previous,
      },
      er: { value: er(inRange), previous: er(inPrev) },
      posts: { value: inRange.length, previous: inPrev.length },
      followers: { value: followersNow, change: followersChange },
    },
    series,
    platforms,
    posts: posts.slice(0, 50),
    heat,
    followers: followerRows,
    publishing: { published: count("published"), failed: count("failed"), pending: count("pending") + count("publishing") },
    coverage: { published: inRange.length, tracked: inRange.filter((t) => t.metricsAt).length },
    collector: await collectorStatus(),
    ...analysis,
  };
}
