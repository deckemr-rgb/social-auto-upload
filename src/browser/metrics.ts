// Pembaca insight per platform (mode cookie). Hanya MEMBACA halaman profil / studio akun sendiri:
// tidak mengeklik suka, tidak berkomentar, tidak memposting apa pun.
//
// Tiap pembaca mengembalikan daftar postingan terbaru akun beserta angkanya. Pencocokan dengan
// publikasi di dasbor dilakukan di services/insights.ts (berdasarkan teks caption & waktu terbit).

import type { Page, Response } from "playwright";
import { BrowserError } from "./helpers.js";

export interface FeedPost {
  /** id postingan di platform (shortcode IG/Threads, id video TikTok, id status X, post_id FB) */
  id: string;
  url?: string;
  text: string;
  createdAt?: Date;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
}

export interface FeedResult {
  followers?: number;
  posts: FeedPost[];
}

export interface MetricsAccount {
  platform: string;
  profileUrl: string | null;
}

type Reader = (page: Page, account: MetricsAccount) => Promise<FeedResult>;

// ---------------------------------------------------------------- utilitas

/** "1,258" → 1258 · "1.2K" → 1200 · "12,5 rb" → 12500 · "3 jt" → 3000000 */
export function parseCount(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = raw.toLowerCase().replace(/\s+/g, " ").match(/(\d[\d.,]*)\s*(k|rb|ribu|m|jt|juta|b|mlyr|miliar)?\b/);
  if (!m) return null;
  const mult: Record<string, number> = { k: 1e3, rb: 1e3, ribu: 1e3, m: 1e6, jt: 1e6, juta: 1e6, b: 1e9, mlyr: 1e9, miliar: 1e9 };
  if (m[2]) return Math.round(parseFloat(m[1].replace(",", ".")) * mult[m[2]]);
  return Number(m[1].replace(/[.,]/g, "")) || 0;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Telusuri semua objek di dalam JSON. */
function walk(o: unknown, visit: (obj: Record<string, unknown>) => void, depth = 0) {
  if (!o || typeof o !== "object" || depth > 60) return;
  if (Array.isArray(o)) {
    for (const v of o) walk(v, visit, depth + 1);
    return;
  }
  visit(o as Record<string, unknown>);
  for (const v of Object.values(o)) if (v && typeof v === "object") walk(v, visit, depth + 1);
}

function find<T>(o: unknown, pick: (obj: Record<string, unknown>) => T | null | undefined): T | undefined {
  let hit: T | undefined;
  walk(o, (obj) => {
    if (hit !== undefined) return;
    const v = pick(obj);
    if (v !== null && v !== undefined) hit = v;
  });
  return hit;
}

/** Kumpulkan semua respons JSON (XHR/fetch) yang URL-nya cocok, selama halaman terbuka. */
function captureJson(page: Page, url: RegExp) {
  const bodies: unknown[] = [];
  const pending: Promise<void>[] = [];
  const onResponse = (r: Response) => {
    const type = r.request().resourceType();
    if ((type !== "xhr" && type !== "fetch") || !url.test(r.url())) return;
    // Batas waktu: sebagian koneksi (long-poll / streaming) tidak pernah selesai
    const body = Promise.race([r.text(), new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000))]);
    pending.push(
      body
        .then((text) => {
          // Meta mengirim beberapa objek JSON per baris, kadang diawali "for (;;);"
          for (const line of text.replace(/^for \(;;\);/, "").split("\n")) {
            if (!line.trim()) continue;
            try {
              bodies.push(JSON.parse(line));
            } catch {
              /* bukan JSON */
            }
          }
        })
        .catch(() => {}),
    );
  };
  page.on("response", onResponse);
  return async () => {
    page.off("response", onResponse);
    await Promise.all(pending);
    return bodies;
  };
}

/** JSON yang ditanam di halaman (<script type="application/json">). */
async function embeddedJson(page: Page): Promise<unknown[]> {
  const texts = await page
    .$$eval('script[type="application/json"]', (els) => els.map((e) => e.textContent ?? ""))
    .catch(() => [] as string[]);
  const out: unknown[] = [];
  for (const t of texts) {
    try {
      out.push(JSON.parse(t));
    } catch {
      /* lewati */
    }
  }
  return out;
}

async function open(page: Page, url: string, loginUrl: RegExp) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  if (loginUrl.test(page.url())) throw new BrowserError("Sesi kedaluwarsa: tempel ulang cookie akun ini", false, true);
}

async function scrollAFewTimes(page: Page, times = 2) {
  for (let i = 0; i < times; i++) {
    await page.mouse.wheel(0, 1800);
    await page.waitForTimeout(2500);
  }
}

const handleOf = (profileUrl: string | null, re: RegExp) => (profileUrl ? new URL(profileUrl).pathname.match(re)?.[1] ?? null : null);

function mergeInto(map: Map<string, FeedPost>, post: FeedPost) {
  const prev = map.get(post.id);
  if (!prev) return void map.set(post.id, post);
  for (const [k, v] of Object.entries(post) as [keyof FeedPost, never][]) {
    if (v !== null && v !== undefined && (prev[k] === null || prev[k] === undefined || prev[k] === "")) (prev[k] as unknown) = v;
  }
}

function requireProfile(account: MetricsAccount, platform: string): string {
  if (!account.profileUrl)
    throw new BrowserError(`Tautan profil ${platform} belum diketahui. Jalankan "Validasi sesi" pada akun ini terlebih dahulu.`, false);
  return account.profileUrl;
}

// ---------------------------------------------------------------- Instagram

const instagram: Reader = async (page, account) => {
  const profileUrl = requireProfile(account, "Instagram");
  const handle = handleOf(profileUrl, /^\/([^/]+)/);
  const done = captureJson(page, /\/graphql|\/api\/v1\//);
  await open(page, profileUrl, /\/accounts\/login/);
  await page.waitForTimeout(6000);
  await scrollAFewTimes(page);

  // Data profil resmi web (pengikut + 12 postingan terbaru beserta jumlah tayangan video)
  const profile = handle
    ? await page
        .evaluate(async (username) => {
          const r = await fetch(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`, {
            headers: { "X-IG-App-ID": "936619743392459" },
            credentials: "include",
            signal: AbortSignal.timeout(15000),
          });
          return r.ok ? r.json() : null;
        }, handle)
        .catch(() => null)
    : null;
  const bodies = [...(await done()), profile];

  const posts = new Map<string, FeedPost>();
  for (const body of bodies) {
    walk(body, (o) => {
      // API baru (graphql timeline / v1)
      if (typeof o.code === "string" && "like_count" in o && "taken_at" in o) {
        const owner = (o.user ?? o.owner) as Record<string, unknown> | undefined;
        if (handle && owner?.username && owner.username !== handle) return;
        const caption = o.caption as Record<string, unknown> | null;
        const isReel = o.product_type === "clips" || o.media_type === 2;
        mergeInto(posts, {
          id: o.code,
          url: `https://www.instagram.com/${isReel ? "reel" : "p"}/${o.code}/`,
          text: typeof caption?.text === "string" ? caption.text : "",
          createdAt: num(o.taken_at) ? new Date((o.taken_at as number) * 1000) : undefined,
          likes: num(o.like_count),
          comments: num(o.comment_count),
          views: num(o.play_count) ?? num(o.ig_play_count) ?? num(o.view_count),
        });
      }
      // web_profile_info (format lama: shortcode + edge_*)
      if (typeof o.shortcode === "string" && "edge_liked_by" in o) {
        const cap = find(o.edge_media_to_caption, (x) => (typeof x.text === "string" ? x.text : null));
        mergeInto(posts, {
          id: o.shortcode,
          url: `https://www.instagram.com/${o.is_video ? "reel" : "p"}/${o.shortcode}/`,
          text: cap ?? "",
          createdAt: num(o.taken_at_timestamp) ? new Date((o.taken_at_timestamp as number) * 1000) : undefined,
          likes: num((o.edge_liked_by as Record<string, unknown>)?.count),
          comments: num((o.edge_media_to_comment as Record<string, unknown>)?.count),
          views: num(o.video_view_count),
        });
      }
    });
  }
  const followers =
    find(bodies, (o) => (o.username === handle && num(o.follower_count) !== null ? (o.follower_count as number) : null)) ??
    find(bodies, (o) =>
      o.username === handle ? num((o.edge_followed_by as Record<string, unknown> | undefined)?.count) : null,
    );
  return { followers, posts: [...posts.values()] };
};

// ---------------------------------------------------------------- Threads

const threads: Reader = async (page, account) => {
  const profileUrl = requireProfile(account, "Threads");
  const handle = handleOf(profileUrl, /^\/@([^/]+)/);
  const done = captureJson(page, /\/graphql|\/api\//);
  await open(page, profileUrl, /\/login/);
  await page.waitForTimeout(6000);
  await scrollAFewTimes(page);
  const bodies = [...(await done()), ...(await embeddedJson(page))];

  const posts = new Map<string, FeedPost>();
  for (const body of bodies) {
    walk(body, (o) => {
      if (typeof o.code !== "string" || !("like_count" in o) || !o.text_post_app_info) return;
      const user = o.user as Record<string, unknown> | undefined;
      if (handle && user?.username && user.username !== handle) return;
      const info = o.text_post_app_info as Record<string, unknown>;
      const caption = o.caption as Record<string, unknown> | null;
      const reposts = num(info.repost_count);
      const quotes = num(info.quote_count);
      mergeInto(posts, {
        id: o.code,
        url: `https://www.threads.com/@${handle ?? (user?.username as string) ?? "_"}/post/${o.code}`,
        text: typeof caption?.text === "string" ? caption.text : "",
        createdAt: num(o.taken_at) ? new Date((o.taken_at as number) * 1000) : undefined,
        likes: num(o.like_count),
        comments: num(info.direct_reply_count),
        shares: reposts === null && quotes === null ? null : (reposts ?? 0) + (quotes ?? 0),
        views: null,
      });
    });
  }
  const followers = find(bodies, (o) =>
    o.username === handle && num(o.follower_count) !== null ? (o.follower_count as number) : null,
  );
  return { followers, posts: [...posts.values()] };
};

// ---------------------------------------------------------------- X

const x: Reader = async (page, account) => {
  const profileUrl = requireProfile(account, "X");
  const handle = handleOf(profileUrl, /^\/([^/]+)/);
  await open(page, profileUrl, /\/i\/flow\/login|\/login/);
  await page.locator('article a[href*="/status/"]').first().waitFor({ timeout: 20_000 }).catch(() => {});

  const posts = new Map<string, FeedPost>();
  for (let round = 0; round < 3; round++) {
    // Struktur X berubah-ubah: ambil tiap <article>, tautan status pertamanya, teks ([lang]) dan
    // ringkasan angka pada [role=group][aria-label].
    const rows = await page.$$eval("article", (articles) =>
      articles.map((a) => {
        const link = [...a.querySelectorAll('a[href*="/status/"]')].find((l) => /\/status\/\d+$/.test(l.getAttribute("href") ?? ""));
        const group = a.querySelector('[role="group"][aria-label]');
        return {
          href: link?.getAttribute("href") ?? "",
          time: a.querySelector("time")?.getAttribute("datetime") ?? "",
          text: (a.querySelector('[data-testid="tweetText"], div[lang]') as HTMLElement | null)?.innerText ?? "",
          stats: group?.getAttribute("aria-label") ?? "",
        };
      }),
    );
    for (const r of rows) {
      const m = r.href.match(/^\/([^/]+)\/status\/(\d+)/);
      if (!m || (handle && m[1].toLowerCase() !== handle.toLowerCase())) continue; // lewati repost milik orang lain
      // aria-label, mis. "2 balasan, 1 posting ulang, 5 suka, 1 markah, 120 tayangan" (angka 0 tidak disebut)
      const stat = { comments: 0, shares: 0, likes: 0, saves: 0, views: 0 };
      for (const part of r.stats.split(",")) {
        const n = parseCount(part) ?? 0;
        if (/balas|repl/i.test(part)) stat.comments = n;
        else if (/posting ulang|repost|retweet|kutip|quote/i.test(part)) stat.shares += n;
        else if (/suka|like/i.test(part)) stat.likes = n;
        else if (/markah|bookmark/i.test(part)) stat.saves = n;
        else if (/tayang|tampil|view/i.test(part)) stat.views = n;
      }
      mergeInto(posts, {
        id: m[2],
        url: `https://x.com/${m[1]}/status/${m[2]}`,
        text: r.text,
        // ID status X = snowflake: waktu pembuatan terkandung di dalamnya
        createdAt: r.time ? new Date(r.time) : new Date(Number(BigInt(m[2]) >> 22n) + 1288834974657),
        ...(r.stats ? stat : {}),
      });
    }
    await scrollAFewTimes(page, 1);
  }
  const followersText = handle
    ? await page
        .locator(`a[href="/${handle}/verified_followers"], a[href="/${handle}/followers"]`)
        .first()
        .innerText({ timeout: 3000 })
        .catch(() => "")
    : "";
  return { followers: parseCount(followersText) ?? undefined, posts: [...posts.values()] };
};

// ---------------------------------------------------------------- TikTok

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, mei: 4, may: 4, jun: 5, jul: 6, agu: 7, agt: 7, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, des: 11, dec: 11,
};

/** "8 Des 6.18 PM" / "31 Okt 2025 3.40 PM" / "Dec 8, 6:18 PM" → Date (zona waktu browser = Asia/Jakarta). */
export function parseStudioDate(s: string, now = new Date()): Date | undefined {
  const t = s.toLowerCase();
  let day: number | undefined, month: number | undefined;
  const dm = t.match(/(\d{1,2})\s+([a-z]{3})[a-z]*/) ;
  const md = t.match(/([a-z]{3})[a-z]*\s+(\d{1,2})/);
  if (dm && MONTHS[dm[2]] !== undefined) [day, month] = [Number(dm[1]), MONTHS[dm[2]]];
  else if (md && MONTHS[md[1]] !== undefined) [day, month] = [Number(md[2]), MONTHS[md[1]]];
  if (day === undefined || month === undefined) return undefined;
  const year = Number(t.match(/\b(20\d{2})\b/)?.[1] ?? now.getFullYear());
  const tm = t.match(/(\d{1,2})[.:](\d{2})\s*(am|pm)?/);
  let hour = tm ? Number(tm[1]) : 0;
  if (tm?.[3] === "pm" && hour < 12) hour += 12;
  if (tm?.[3] === "am" && hour === 12) hour = 0;
  // Waktu yang ditampilkan TikTok Studio = waktu lokal Asia/Jakarta (UTC+7)
  const d = new Date(Date.UTC(year, month, day, hour - 7, tm ? Number(tm[2]) : 0));
  if (!t.match(/\b20\d{2}\b/) && d.getTime() > now.getTime() + 2 * 86400e3) d.setUTCFullYear(year - 1);
  return d;
}

const tiktok: Reader = async (page) => {
  const done = captureJson(page, /tiktok\.com\/.*(relation|user)/);
  await open(page, "https://www.tiktok.com/tiktokstudio/content", /\/login/);
  const linkSel = 'a[data-tt="components_PostInfoCell_a"]';
  await page.locator(linkSel).first().waitFor({ timeout: 25_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.locator(linkSel).first().hover().catch(() => {});

  // Tabel memakai daftar virtual: baris yang sudah lewat dibuang saat digulir. Baca di tiap posisi
  // gulir lalu gabungkan.
  const posts = new Map<string, FeedPost>();
  for (let round = 0; round < 3; round++) {
    const rows = await page.$$eval(linkSel, (links) =>
      links.map((link) => {
        // Naik ke baris tabel: elemen terdekat yang memuat ≥3 sel angka (Tayangan, Suka, Komentar)
        const COUNT = /^\d[\d.,]*\s*(k|m|b|rb|jt)?$/i; // tanpa fungsi bernama: tsx menyisipkan __name yang tidak ada di halaman
        let row: HTMLElement | null = link as HTMLElement;
        for (let i = 0; i < 12 && row; i++) {
          const lines = row.innerText.split("\n").map((l) => l.trim()).filter(Boolean);
          if (lines.filter((l) => COUNT.test(l)).length >= 3) break;
          row = row.parentElement;
        }
        const lines = row ? row.innerText.split("\n").map((l) => l.trim()).filter(Boolean) : [];
        const text = (link as HTMLElement).innerText.trim();
        const after = lines.slice(lines.indexOf(text) + 1);
        return { href: link.getAttribute("href") ?? "", text, date: after[0] ?? "", counts: lines.filter((l) => COUNT.test(l)) };
      }),
    );
    for (const r of rows) {
      const m = r.href.match(/\/(@[^/]+)\/video\/(\d+)/);
      if (!m) continue;
      mergeInto(posts, {
        id: m[2],
        url: `https://www.tiktok.com/${m[1]}/video/${m[2]}`,
        text: r.text,
        createdAt: parseStudioDate(r.date),
        views: parseCount(r.counts[0]),
        likes: parseCount(r.counts[1]),
        comments: parseCount(r.counts[2]),
      });
    }
    await scrollAFewTimes(page, 1);
  }
  const bodies = await done();
  const followers = find(bodies, (o) => {
    for (const [k, v] of Object.entries(o)) if (/^follower_?count$/i.test(k) && num(v) !== null) return v as number;
    return null;
  });
  return { followers, posts: [...posts.values()] };
};

// ---------------------------------------------------------------- Facebook (terbatas)

const facebook: Reader = async (page, account) => {
  const done = captureJson(page, /\/api\/graphql/);
  await open(page, account.profileUrl ?? "https://www.facebook.com/me", /\/login/);
  await page.waitForTimeout(6000);
  await scrollAFewTimes(page, 3);
  const bodies = [...(await done()), ...(await embeddedJson(page))];

  const posts = new Map<string, FeedPost>();
  for (const body of bodies) {
    walk(body, (o) => {
      if (typeof o.post_id !== "string" || !o.comet_sections) return;
      const created = find(o, (x) => num(x.creation_time));
      const text = find(o, (x) => {
        const msg = x.message as Record<string, unknown> | undefined;
        return msg && typeof msg.text === "string" ? msg.text : null;
      });
      const likes = find(o, (x) => num((x.reaction_count as Record<string, unknown> | undefined)?.count));
      const shares = find(o, (x) => num((x.share_count as Record<string, unknown> | undefined)?.count));
      const comments = find(o, (x) => {
        const c = x.comments as Record<string, unknown> | undefined;
        return c ? num(c.total_count) : num(x.total_comment_count);
      });
      const views = find(o, (x) => num(x.video_view_count) ?? num(x.play_count));
      const url = find(o, (x) =>
        typeof x.url === "string" && /facebook\.com\/.+\/(posts|videos|reel)\/|story_fbid|permalink/.test(x.url) ? x.url : null,
      );
      mergeInto(posts, {
        id: o.post_id,
        url: url ?? `https://www.facebook.com/${o.post_id}`,
        text: text ?? "",
        createdAt: created ? new Date(created * 1000) : undefined,
        likes: likes ?? null,
        comments: comments ?? null,
        shares: shares ?? null,
        views: views ?? null,
      });
    });
  }
  return { posts: [...posts.values()] };
};

const readers: Record<string, Reader> = { instagram, threads, x, tiktok, facebook };

/** Batas waktu satu akun, agar satu halaman yang macet tidak menahan akun lain. */
const READ_TIMEOUT_MS = 150_000;

export function getMetricsReader(platform: string): Reader {
  const r = readers[platform];
  if (!r) throw new Error(`Insight belum tersedia untuk platform ${platform}`);
  return (page, account) =>
    Promise.race([
      r(page, account),
      new Promise<never>((_, rej) =>
        setTimeout(() => rej(new BrowserError("Halaman platform terlalu lama dimuat; dicoba lagi pada pengambilan berikutnya")), READ_TIMEOUT_MS),
      ),
    ]);
}
