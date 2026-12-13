import { z } from "zod";
import { db } from "../db.js";

/**
 * Bot CS WhatsApp: menyapa klien, menampilkan menu bernomor, lalu menjawab sesuai pilihan.
 * Logika di sini murni (tanpa koneksi WhatsApp) supaya bisa diuji lewat simulator di dasbor.
 */

export const menuItemSchema = z.object({
  key: z.string().trim().min(1, "Nomor menu wajib diisi").max(4),
  title: z.string().trim().min(1, "Judul menu wajib diisi").max(60),
  answer: z.string().trim().min(1, "Jawaban menu wajib diisi").max(1500),
  /** pilihan ini meneruskan klien ke admin: bot berhenti membalas chat tersebut sementara */
  handoff: z.boolean().default(false),
});

export const botConfigSchema = z.object({
  enabled: z.boolean(),
  businessName: z.string().trim().min(1).max(60),
  /** nomor WhatsApp CS (format 62…), dipakai untuk tautan wa.me */
  waNumber: z.string().trim().regex(/^\d{8,15}$/, "Nomor WhatsApp harus angka, diawali kode negara (mis. 62812…)").or(z.literal("")),
  /** pesan yang sudah terisi otomatis saat klien membuka tautan wa.me */
  openingMessage: z.string().trim().min(1).max(300),
  greeting: z.string().trim().min(1).max(1000),
  menuIntro: z.string().trim().min(1).max(300),
  menu: z.array(menuItemSchema).min(1, "Minimal satu menu").max(12),
  footer: z.string().trim().max(300),
  fallback: z.string().trim().min(1).max(500),
  /** setelah diteruskan ke admin, bot aktif lagi bila chat sepi selama sekian menit */
  handoffIdleMin: z.number().int().min(5).max(1440),
});

export type MenuItem = z.infer<typeof menuItemSchema>;
export type BotConfig = z.infer<typeof botConfigSchema>;

export const DEFAULT_BOT: BotConfig = {
  enabled: true,
  businessName: "Devanagari Studio",
  waNumber: "",
  openingMessage: "Halo Devanagari Studio, saya ingin bertanya 🙏",
  greeting:
    "{salam}, Kak {nama}! 👋\nTerima kasih sudah menghubungi *{bisnis}*.\nSaya asisten otomatis yang siap membantu Kakak.",
  menuIntro: "Silakan pilih menu dengan membalas *angkanya* saja:",
  menu: [
    {
      key: "1",
      title: "Info layanan",
      answer:
        "*Layanan {bisnis}*\n• Produksi konten foto & video\n• Pengelolaan media sosial (Instagram, TikTok, Facebook, X, Threads)\n• Penjadwalan & publikasi otomatis\n• Laporan insight bulanan",
      handoff: false,
    },
    {
      key: "2",
      title: "Harga & paket",
      answer:
        "*Paket kami*\n• Basic: 12 konten/bulan\n• Growth: 24 konten/bulan + laporan insight\n• Pro: 40 konten/bulan + pengelolaan penuh\n\nHarga menyesuaikan kebutuhan. Pilih *5* untuk minta penawaran dari admin.",
      handoff: false,
    },
    {
      key: "3",
      title: "Cara order",
      answer:
        "*Cara order*\n1. Pilih paket yang sesuai\n2. Kirim brief singkat (nama brand, target, contoh konten)\n3. Admin mengirim penawaran & jadwal\n4. Pembayaran DP, produksi dimulai",
      handoff: false,
    },
    {
      key: "4",
      title: "Status pesanan",
      answer: "Silakan kirim *nama brand* atau *nomor pesanan* Kakak. Admin akan mengecek dan membalas secepatnya.",
      handoff: true,
    },
    {
      key: "5",
      title: "Bicara dengan admin",
      answer:
        "Baik Kak, chat ini sudah kami teruskan ke admin 🙏\nAdmin membalas di jam kerja (Senin–Sabtu, 09.00–17.00 WIB). Silakan tulis pertanyaan Kakak di sini.",
      handoff: true,
    },
  ],
  footer: "Ketik *0* atau *menu* untuk kembali ke menu utama.",
  fallback: "Maaf Kak, pilihan itu belum kami kenali 🙏",
  handoffIdleMin: 120,
};

const KEY = "cs.bot";

export async function getBotConfig(): Promise<BotConfig> {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  if (!row) return DEFAULT_BOT;
  const parsed = botConfigSchema.safeParse({ ...DEFAULT_BOT, ...JSON.parse(row.value) });
  return parsed.success ? parsed.data : DEFAULT_BOT;
}

export async function saveBotConfig(cfg: BotConfig) {
  const value = JSON.stringify(botConfigSchema.parse(cfg));
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

/** Tautan wa.me dengan pesan pembuka yang sudah terisi. */
export function waLink(cfg: BotConfig): string | null {
  if (!cfg.waNumber) return null;
  return `https://wa.me/${cfg.waNumber}?text=${encodeURIComponent(cfg.openingMessage)}`;
}

/** Salam sesuai jam di Jakarta (WIB). */
export function salam(now = new Date()): string {
  const h = (now.getUTCHours() + 7) % 24;
  if (h >= 4 && h < 11) return "Selamat pagi";
  if (h >= 11 && h < 15) return "Selamat siang";
  if (h >= 15 && h < 18) return "Selamat sore";
  return "Selamat malam";
}

function fill(text: string, cfg: BotConfig, name: string, now: Date) {
  return text
    .replaceAll("{salam}", salam(now))
    .replaceAll("{bisnis}", cfg.businessName)
    .replaceAll("{nama}", name || "")
    .replace(/Kak\s+!/g, "Kak!")
    .replace(/Kak\s+,/g, "Kak,");
}

export function menuText(cfg: BotConfig) {
  const lines = cfg.menu.map((m) => `*${m.key}.* ${m.title}`);
  return [cfg.menuIntro, "", ...lines, ...(cfg.footer ? ["", `_${cfg.footer.replace(/\*/g, "")}_`] : [])].join("\n");
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const MENU_WORDS = new Set(["0", "menu", "menu utama", "kembali", "start", "mulai"]);
const GREETINGS = /^(hai|halo|hallo|helo|hello|hi|hey|p|ping|assalamualaikum|assalamu alaikum|permisi|pagi|siang|sore|malam|selamat (pagi|siang|sore|malam)|tes|test)\b/;

/** Chat lama dianggap percakapan baru (disapa lagi) setelah jeda ini. */
const NEW_SESSION_MS = 6 * 3600e3;

export interface BotContext {
  /** nama profil WhatsApp klien */
  name: string;
  /** bot | admin */
  mode: string;
  /** kapan pesan terakhir sebelum pesan ini (null = klien baru) */
  lastMessageAt: Date | null;
  handoffAt: Date | null;
}

export interface BotDecision {
  /** pesan balasan (kosong = bot diam, mis. sedang ditangani admin) */
  replies: string[];
  /** mode chat setelah pesan ini */
  mode: "bot" | "admin";
  /** klien baru saja minta diteruskan ke admin */
  handoff: boolean;
  /** pilihan menu yang dipilih, untuk catatan */
  picked?: MenuItem;
}

export function decide(cfg: BotConfig, ctx: BotContext, incoming: string, now = new Date()): BotDecision {
  const t = norm(incoming);
  const greet = () => `${fill(cfg.greeting, cfg, ctx.name, now)}\n\n${menuText(cfg)}`;

  // Sedang ditangani admin: bot diam, kecuali klien minta menu atau chat sudah lama sepi
  const idle = ctx.lastMessageAt ? now.getTime() - ctx.lastMessageAt.getTime() : Infinity;
  const adminActive = ctx.mode === "admin" && idle < cfg.handoffIdleMin * 60e3;
  if (adminActive && !MENU_WORDS.has(t)) return { replies: [], mode: "admin", handoff: false };

  if (MENU_WORDS.has(t)) return { replies: [greet()], mode: "bot", handoff: false };

  // Pilihan menu: angka ("1", "1.", "nomor 1") atau judul menu ("harga & paket", "harga")
  const num = t.match(/^(?:no|nomor|menu|pilih)?\s*(\d{1,2})$/)?.[1];
  const picked =
    cfg.menu.find((m) => num !== undefined && norm(m.key) === num) ??
    cfg.menu.find((m) => t.length >= 3 && (norm(m.title) === t || norm(m.title).startsWith(t)));
  if (picked) {
    const answer = fill(picked.answer, cfg, ctx.name, now);
    const tail = cfg.footer ? `\n\n_${cfg.footer.replace(/\*/g, "")}_` : "";
    return { replies: [answer + tail], mode: picked.handoff ? "admin" : "bot", handoff: picked.handoff, picked };
  }

  // Klien baru, chat lama, sapaan, atau pesan pembuka dari tautan CS → sapa + menu
  const opening = norm(cfg.openingMessage);
  if (!ctx.lastMessageAt || idle > NEW_SESSION_MS || GREETINGS.test(t) || t === opening || ctx.mode === "admin")
    return { replies: [greet()], mode: "bot", handoff: false };

  return { replies: [`${fill(cfg.fallback, cfg, ctx.name, now)}\n\n${menuText(cfg)}`], mode: "bot", handoff: false };
}
