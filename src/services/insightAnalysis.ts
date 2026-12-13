// Rincian tambahan & temuan otomatis untuk halaman Insight.
// Semua temuan dihitung dari data yang sudah masuk (tanpa AI), dengan tingkat keyakinan berdasarkan
// jumlah sampel, supaya pemilik akun tidak mengambil keputusan dari data yang terlalu sedikit.

type Num = number | null;

export interface AnalyzedTarget {
  platform: string;
  accountId: string;
  account: string;
  publishedAt: Date;
  mediaJson: string;
  caption: string;
  title: string;
  creator: string | null;
  tracked: boolean;
  views: Num;
  likes: Num;
  comments: Num;
  shares: Num;
  saves: Num;
}

export interface AttemptRow {
  platform: string;
  status: string;
  error: string | null;
}

export interface FollowerRow {
  id: string;
  name: string;
  platform: string;
  followers: Num;
  change: Num;
  sessionActive: boolean;
  supported: boolean;
}

export interface Finding {
  tone: "good" | "warn" | "info" | "tip";
  icon: string;
  title: string;
  detail: string;
  action: string;
  confidence: "awal" | "sedang" | "kuat";
}

const PLATFORM_LABEL: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", x: "X", threads: "Threads" };
const DAYS_LONG = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const nf = (n: number) => Math.round(n).toLocaleString("id-ID");
const pct = (r: number) => `${(r * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
const sum = (xs: Num[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
const inter = (t: AnalyzedTarget) => sum([t.likes, t.comments, t.shares, t.saves]);
/** Tanggal (YYYY-MM-DD) dalam zona WIB. */
const dayKey = (d: Date) => new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
const confidence = (n: number): Finding["confidence"] => (n >= 15 ? "kuat" : n >= 6 ? "sedang" : "awal");

function formatOf(mediaJson: string): "video" | "gambar" | "carousel" | "teks" {
  try {
    const media = JSON.parse(mediaJson) as { type: string }[];
    if (!media.length) return "teks";
    if (media.length > 1) return "carousel";
    return media[0].type === "video" ? "video" : "gambar";
  } catch {
    return "teks";
  }
}

const captionBucket = (c: string) => {
  const n = [...c.trim()].length;
  return n < 80 ? "pendek" : n <= 300 ? "sedang" : "panjang";
};
const CAPTION_LABEL: Record<string, string> = {
  pendek: "Pendek (< 80 karakter)",
  sedang: "Sedang (80–300 karakter)",
  panjang: "Panjang (> 300 karakter)",
};
const FORMAT_LABEL: Record<string, string> = { video: "Video", gambar: "Gambar tunggal", carousel: "Carousel (beberapa media)", teks: "Teks saja" };

/** Kelompokkan konten yang sudah terbaca angkanya dan hitung rata-rata per konten. */
function group<K extends string>(list: AnalyzedTarget[], key: (t: AnalyzedTarget) => K) {
  const map = new Map<K, AnalyzedTarget[]>();
  for (const t of list) map.set(key(t), [...(map.get(key(t)) ?? []), t]);
  return [...map.entries()].map(([k, items]) => {
    const tracked = items.filter((t) => t.tracked);
    const withViews = tracked.filter((t) => (t.views ?? 0) > 0);
    const views = sum(withViews.map((t) => t.views));
    return {
      key: k,
      posts: items.length,
      tracked: tracked.length,
      views: sum(tracked.map((t) => t.views)),
      interactions: sum(tracked.map(inter)),
      avgInteractions: tracked.length ? sum(tracked.map(inter)) / tracked.length : null,
      avgViews: withViews.length ? views / withViews.length : null,
      er: views ? sum(withViews.map(inter)) / views : null,
    };
  });
}

export function analyze(input: {
  days: number;
  from: Date;
  inRange: AnalyzedTarget[];
  attempts: AttemptRow[];
  followers: FollowerRow[];
  heat: { posts: number; interactions: number }[][];
  kpi: { views: { value: number; previous: number }; interactions: { value: number; previous: number } };
}) {
  const { days, inRange, attempts, followers, heat, kpi } = input;
  const tracked = inRange.filter((t) => t.tracked);

  // ---------------- rincian
  const formats = group(inRange, (t) => formatOf(t.mediaJson)).map((r) => ({ ...r, label: FORMAT_LABEL[r.key] }));
  const captions = group(inRange, (t) => captionBucket(t.caption))
    .map((r) => ({ ...r, label: CAPTION_LABEL[r.key] }))
    .sort((a, b) => ["pendek", "sedang", "panjang"].indexOf(a.key) - ["pendek", "sedang", "panjang"].indexOf(b.key));
  const accounts = group(inRange, (t) => t.accountId as string).map((r) => {
    const t = inRange.find((x) => x.accountId === r.key)!;
    const f = followers.find((x) => x.id === r.key);
    return { ...r, name: t.account, platform: t.platform, followers: f?.followers ?? null, followersChange: f?.change ?? null };
  });
  const team = group(inRange, (t) => (t.creator ?? "Tidak tercatat") as string)
    .map((r) => ({ ...r, name: r.key, platforms: new Set(inRange.filter((t) => (t.creator ?? "Tidak tercatat") === r.key).map((t) => t.platform)).size }))
    .sort((a, b) => b.posts - a.posts);

  // Konten terbit per hari (WIB)
  const cadenceMap = new Map<string, number>();
  for (let t = input.from.getTime() + 86400e3; t <= Date.now() + 1; t += 86400e3) cadenceMap.set(dayKey(new Date(t)), 0);
  // Satu publikasi ke 5 kanal = 1 konten; hitung per judul+waktu agar tidak berlipat
  const seen = new Set<string>();
  for (const t of inRange) {
    const k = `${t.title}|${t.publishedAt.toISOString().slice(0, 16)}`;
    const day = dayKey(t.publishedAt);
    if (!seen.has(k) && cadenceMap.has(day)) cadenceMap.set(day, (cadenceMap.get(day) ?? 0) + 1);
    seen.add(k);
  }
  const cadence = [...cadenceMap.entries()].map(([date, posts]) => ({ date, posts }));

  // Keandalan publikasi per platform
  const reliability = [...new Set(attempts.map((a) => a.platform))].map((platform) => {
    const rows = attempts.filter((a) => a.platform === platform);
    const failed = rows.filter((a) => a.status === "failed");
    const errors = new Map<string, number>();
    for (const f of failed) if (f.error) errors.set(f.error.slice(0, 120), (errors.get(f.error.slice(0, 120)) ?? 0) + 1);
    const topError = [...errors.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      platform,
      published: rows.filter((a) => a.status === "published").length,
      failed: failed.length,
      pending: rows.filter((a) => a.status === "pending" || a.status === "publishing").length,
      topError,
    };
  });

  // ---------------- temuan
  const findings: Finding[] = [];
  const platforms = group(inRange, (t) => t.platform as string);

  // 0) kematangan data: jumlah konten terbaca & rentang hari terbit
  const publishDays = new Set(inRange.map((t) => dayKey(t.publishedAt))).size;
  if (tracked.length < 6 || publishDays < 4)
    findings.push({
      tone: "info",
      icon: "clock",
      title: "Data masih tahap awal",
      detail: `Baru ${tracked.length} konten terbaca, terbit dalam ${publishDays} hari berbeda. Temuan di bawah bersifat petunjuk awal dan akan makin akurat seiring data bertambah.`,
      action: "Terbitkan konten secara rutin minimal 2–3 minggu agar pola (platform, format, jam terbaik) bisa dipastikan.",
      confidence: "awal",
    });

  // 1) tren jangkauan
  if (kpi.views.previous > 0) {
    const ch = (kpi.views.value - kpi.views.previous) / kpi.views.previous;
    findings.push({
      tone: ch >= 0 ? "good" : "warn",
      icon: "eye",
      title: ch >= 0 ? `Jangkauan naik ${pct(ch)}` : `Jangkauan turun ${pct(-ch)}`,
      detail: `${nf(kpi.views.value)} tayangan baru dalam ${days} hari, dibanding ${nf(kpi.views.previous)} pada periode sebelumnya.`,
      action: ch >= 0 ? "Pertahankan frekuensi dan jenis konten yang sedang berjalan." : "Periksa apakah frekuensi terbit berkurang atau format konten berubah pada periode ini.",
      confidence: confidence(tracked.length),
    });
  }

  // 2) platform terbaik
  const rankedPlatforms = platforms.filter((p) => p.tracked >= 2 && p.avgInteractions !== null).sort((a, b) => b.avgInteractions! - a.avgInteractions!);
  if (rankedPlatforms.length >= 2 && rankedPlatforms[0].avgInteractions! > 0) {
    const [best, second] = rankedPlatforms;
    const worst = rankedPlatforms.at(-1)!;
    findings.push({
      tone: "good",
      icon: "layers",
      title: `${PLATFORM_LABEL[best.key]} paling responsif`,
      detail: `Rata-rata ${nf(best.avgInteractions!)} interaksi per konten, dibanding ${PLATFORM_LABEL[second.key]} ${nf(second.avgInteractions!)} dan ${PLATFORM_LABEL[worst.key]} ${nf(worst.avgInteractions!)}.`,
      action: `Prioritaskan ${PLATFORM_LABEL[best.key]} untuk konten utama dan kampanye; gunakan platform lain untuk distribusi ulang.`,
      confidence: confidence(best.tracked + second.tracked),
    });
  } else if (tracked.length && sum(tracked.map(inter)) === 0) {
    findings.push({
      tone: "warn",
      icon: "heart",
      title: "Belum ada interaksi di semua kanal",
      detail: `${tracked.length} konten yang terbaca belum mendapat suka, komentar, atau dibagikan.`,
      action: "Perkuat 3 detik pertama video dan kalimat pembuka caption, tambahkan ajakan (bertanya, minta komentar), dan bagikan ulang ke jaringan internal.",
      confidence: confidence(tracked.length),
    });
  }

  // 3) rasio interaksi
  const withViews = tracked.filter((t) => (t.views ?? 0) > 0);
  const totalViews = sum(withViews.map((t) => t.views));
  if (totalViews >= 100) {
    const er = sum(withViews.map(inter)) / totalViews;
    findings.push({
      tone: er >= 0.03 ? "good" : er >= 0.01 ? "info" : "warn",
      icon: "activity",
      title: `Rasio interaksi ${pct(er)}`,
      detail: `Dari ${nf(totalViews)} tayangan, ${nf(sum(withViews.map(inter)))} berujung interaksi. Patokan umum media sosial: 1–3% wajar, di atas 3% baik.`,
      action: er >= 0.03 ? "Konten sudah mengena; uji menambah frekuensi atau promosi berbayar pada konten serupa." : "Konten dilihat tapi kurang memancing respons: tambahkan pertanyaan, ajakan, atau topik yang lebih dekat dengan audiens.",
      confidence: confidence(withViews.length),
    });
  }

  // 4) format konten
  const rankedFormats = formats.filter((f) => f.tracked >= 2 && f.avgInteractions !== null).sort((a, b) => b.avgInteractions! - a.avgInteractions!);
  if (rankedFormats.length >= 2 && rankedFormats[0].avgInteractions! > rankedFormats[1].avgInteractions!) {
    const [a, b] = rankedFormats;
    findings.push({
      tone: "tip",
      icon: "image",
      title: `Format ${a.label.toLowerCase()} unggul`,
      detail: `Rata-rata ${nf(a.avgInteractions!)} interaksi per konten, dibanding ${b.label.toLowerCase()} ${nf(b.avgInteractions!)}.`,
      action: `Perbanyak format ${a.label.toLowerCase()} di jadwal berikutnya.`,
      confidence: confidence(a.tracked + b.tracked),
    });
  } else if (formats.length === 1 && inRange.length >= 3) {
    findings.push({
      tone: "tip",
      icon: "image",
      title: `Semua konten berformat ${formats[0].label.toLowerCase()}`,
      detail: "Belum ada pembanding antarformat, jadi belum bisa diketahui format mana yang paling efektif.",
      action: "Uji format lain (mis. carousel gambar atau video pendek) beberapa kali agar bisa dibandingkan.",
      confidence: "awal",
    });
  }

  // 5) panjang caption
  const rankedCaptions = captions.filter((c) => c.tracked >= 2 && c.avgInteractions !== null).sort((a, b) => b.avgInteractions! - a.avgInteractions!);
  if (rankedCaptions.length >= 2 && rankedCaptions[0].avgInteractions! > rankedCaptions[1].avgInteractions!)
    findings.push({
      tone: "tip",
      icon: "text",
      title: `Caption ${rankedCaptions[0].key} lebih efektif`,
      detail: `Caption ${rankedCaptions[0].label.toLowerCase()} rata-rata mendapat ${nf(rankedCaptions[0].avgInteractions!)} interaksi per konten.`,
      action: "Jadikan panjang caption ini sebagai patokan penulisan tim.",
      confidence: confidence(rankedCaptions[0].tracked + rankedCaptions[1].tracked),
    });

  // 6) waktu terbit
  const cells = heat.flatMap((row, d) => row.map((c, b) => ({ ...c, d, b }))).filter((c) => c.posts >= 2);
  const usedBlocks = heat.flat().filter((c) => c.posts > 0).length;
  if (cells.length >= 2) {
    const best = cells.sort((x, y) => y.interactions / y.posts - x.interactions / x.posts)[0];
    if (best.interactions > 0)
      findings.push({
        tone: "good",
        icon: "clock",
        title: `Waktu terbaik: ${DAYS_LONG[best.d]}, ${String(best.b * 3).padStart(2, "0")}.00–${String(best.b * 3 + 3).padStart(2, "0")}.00 WIB`,
        detail: `Konten yang terbit di jam ini rata-rata mendapat ${nf(best.interactions / best.posts)} interaksi (${best.posts} konten).`,
        action: "Jadwalkan konten terpenting pada jam ini melalui menu Publikasi Baru › Jadwalkan.",
        confidence: confidence(best.posts * 2),
      });
  } else if (usedBlocks <= 3 && inRange.length >= 3) {
    findings.push({
      tone: "tip",
      icon: "calendarClock",
      title: "Jam terbit belum bervariasi",
      detail: `Konten hanya terbit di ${usedBlocks} rentang jam, sehingga jam terbaik belum bisa dibandingkan.`,
      action: "Coba jadwalkan konten di pagi (06–09), siang (12–15), dan malam (18–21) selama 2 minggu.",
      confidence: "awal",
    });
  }

  // 7) konsistensi terbit (dihitung sejak konten pertama dalam periode, bukan dari awal periode)
  const firstIdx = cadence.findIndex((c) => c.posts > 0);
  const span = firstIdx < 0 ? [] : cadence.slice(firstIdx);
  const activeDays = span.filter((c) => c.posts > 0).length;
  let gap = 0;
  let longest = 0;
  for (const c of span) {
    gap = c.posts ? 0 : gap + 1;
    longest = Math.max(longest, gap);
  }
  const perWeek = (seen.size / Math.max(7, span.length)) * 7;
  if (seen.size && span.length >= 7)
    findings.push({
      tone: longest >= 5 || perWeek < 2 ? "warn" : "info",
      icon: "calendarClock",
      title: `${perWeek.toLocaleString("id-ID", { maximumFractionDigits: 1 })} konten per minggu`,
      detail: `Terbit di ${activeDays} dari ${span.length} hari sejak konten pertama${longest >= 2 ? `; jeda terpanjang ${longest} hari tanpa konten` : ""}.`,
      action:
        longest >= 5 || perWeek < 2
          ? "Algoritma platform menyukai akun yang aktif rutin: siapkan stok konten dan jadwalkan minimal 3–5 kali per minggu."
          : "Frekuensi sudah baik; jaga konsistensi dengan memanfaatkan fitur penjadwalan.",
      confidence: "sedang",
    });

  // 8) konten terbaik
  const top = [...tracked].sort((a, b) => inter(b) - inter(a) || (b.views ?? 0) - (a.views ?? 0))[0];
  if (top && (inter(top) > 0 || (top.views ?? 0) > 0))
    findings.push({
      tone: "good",
      icon: "trophy",
      title: `Konten terbaik: "${top.title.slice(0, 50)}"`,
      detail: `Di ${PLATFORM_LABEL[top.platform]} (${top.account}): ${top.views !== null ? `${nf(top.views)} tayangan, ` : ""}${nf(inter(top))} interaksi.`,
      action: "Buat variasi dari konten ini (topik, gaya pembuka, atau format yang sama) dan terbitkan ulang di kanal lain.",
      confidence: confidence(tracked.length),
    });

  // 9) pengikut
  const followerSum = sum(followers.map((f) => f.followers));
  const growth = followers.some((f) => f.change !== null) ? sum(followers.map((f) => f.change)) : null;
  if (followers.some((f) => f.followers !== null)) {
    if (growth !== null && growth > 0)
      findings.push({
        tone: "good",
        icon: "userPlus",
        title: `+${nf(growth)} pengikut baru`,
        detail: `Total ${nf(followerSum)} pengikut di akun yang terbaca.`,
        action: "Catat konten yang terbit sekitar kenaikan ini; itulah konten yang menarik pengikut baru.",
        confidence: "sedang",
      });
    else if (followerSum < 100)
      findings.push({
        tone: "info",
        icon: "users",
        title: "Audiens masih kecil",
        detail: `Total ${nf(followerSum)} pengikut. Jangkauan organik masih sangat bergantung pada distribusi awal.`,
        action: "Bagikan konten ke jaringan internal, kolaborasi dengan akun lain, dan pertimbangkan promosi berbayar kecil untuk konten terbaik.",
        confidence: "sedang",
      });
  }

  // 10) keandalan operasional
  const failing = reliability.filter((r) => r.failed && r.failed / (r.failed + r.published) >= 0.2);
  for (const r of failing.slice(0, 2))
    findings.push({
      tone: "warn",
      icon: "alert",
      title: `${PLATFORM_LABEL[r.platform]}: ${r.failed} unggahan gagal`,
      detail: `${pct(r.failed / (r.failed + r.published))} percobaan gagal dalam ${days} hari.${r.topError ? ` Penyebab tersering: ${r.topError}` : ""}`,
      action: "Periksa sesi akun di Manajemen Akun dan perbarui cookie bila perlu; konten yang gagal tidak menjangkau audiens.",
      confidence: "kuat",
    });
  const inactive = followers.filter((f) => f.supported && !f.sessionActive);
  if (inactive.length)
    findings.push({
      tone: "warn",
      icon: "key",
      title: `${inactive.length} akun perlu diperbarui sesinya`,
      detail: inactive.map((f) => `${PLATFORM_LABEL[f.platform]} · ${f.name}`).join(", "),
      action: "Perbarui cookie di Manajemen Akun agar publikasi dan pengambilan insight tetap berjalan.",
      confidence: "kuat",
    });

  // 11) tim
  const activeTeam = team.filter((t) => t.tracked >= 2 && (t.avgInteractions ?? 0) > 0);
  if (activeTeam.length >= 2) {
    const best = [...activeTeam].sort((a, b) => b.avgInteractions! - a.avgInteractions!)[0];
    findings.push({
      tone: "info",
      icon: "userCheck",
      title: `Konten dari ${best.name} paling banyak direspons`,
      detail: `Rata-rata ${nf(best.avgInteractions!)} interaksi per konten dari ${best.posts} publikasi.`,
      action: "Bagikan pola kerja/gaya konten ini ke anggota tim lain sebagai acuan.",
      confidence: confidence(best.tracked),
    });
  }

  // Data belum matang: keyakinan temuan pola diturunkan (fakta operasional seperti gagal unggah tetap)
  if (tracked.length < 6 || publishDays < 4)
    for (const f of findings) if (!["alert", "key"].includes(f.icon)) f.confidence = "awal";

  // Urutan: catatan kematangan data dulu, lalu peringatan, kabar baik, saran, informasi
  const order = { warn: 1, good: 2, tip: 3, info: 4 };
  const rank = (f: Finding) => (f.title === "Data masih tahap awal" ? 0 : order[f.tone]);
  findings.sort((a, b) => rank(a) - rank(b));
  return { formats, captions, accounts, team, cadence, reliability, findings };
}
