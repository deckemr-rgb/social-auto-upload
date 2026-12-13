import fs from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { getDriver } from "../browser/registry.js";
import type { Platform } from "../platforms/types.js";
import { localUploadPath } from "./uploads.js";

/** Gambar yang bisa dibaca Claude (video dilewati). */
const IMAGE_MIME: Record<string, "image/jpeg" | "image/png" | "image/webp" | "image/gif"> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const TONES = {
  profesional: "profesional dan informatif",
  santai: "santai, akrab, dan bersahabat",
  promosi: "persuasif untuk promosi/penjualan dengan ajakan bertindak yang jelas",
  inspiratif: "inspiratif dan memotivasi",
  lucu: "jenaka dan ringan, tetap sopan",
} as const;
export type Tone = keyof typeof TONES;

export const LANGUAGES = { id: "Bahasa Indonesia", en: "English" } as const;
export type Language = keyof typeof LANGUAGES;

export interface CaptionRequest {
  title: string;
  brief?: string;
  tone: Tone;
  language: Language;
  platforms: Platform[];
  hashtags: boolean;
  emoji: boolean;
  media: string[];
}

export class CaptionAiError extends Error {
  constructor(
    message: string,
    public status = 500,
  ) {
    super(message);
  }
}

let client: Anthropic | null = null;
function getClient() {
  // Kredensial dibaca SDK dari ANTHROPIC_API_KEY (atau profil `ant auth login`).
  client ??= new Anthropic();
  return client;
}

/** AI aktif bila kunci API tersedia (atau dipaksa lewat AI_CAPTION_ENABLED=true untuk profil `ant`). */
export function aiCaptionAvailable() {
  return config.ai.enabled;
}

const SYSTEM = `Anda adalah copywriter media sosial untuk Devanagari Studio.
Tugas Anda menulis satu caption siap terbit berdasarkan judul, arahan, dan gambar (bila ada) dari tim.
Aturan:
- Tulis HANYA isi caption, tanpa pembuka, penjelasan, tanda kutip, atau label seperti "Caption:".
- Kalimat pertama harus langsung menarik perhatian; paragraf pendek agar mudah dibaca di ponsel.
- Jangan mengarang fakta yang tidak ada di judul, arahan, atau gambar (harga, tanggal, diskon, nama orang, alamat).
- Patuhi batas jumlah karakter yang diberikan; ini batas keras, termasuk spasi, emoji, dan tagar.`;

async function imageBlocks(media: string[]): Promise<Anthropic.Beta.BetaImageBlockParam[]> {
  const blocks: Anthropic.Beta.BetaImageBlockParam[] = [];
  for (const url of media) {
    if (blocks.length >= MAX_IMAGES) break;
    const file = localUploadPath(url);
    if (!file) continue;
    const mime = IMAGE_MIME[file.slice(file.lastIndexOf(".")).toLowerCase()];
    if (!mime) continue;
    try {
      const st = await fs.stat(file);
      if (st.size > MAX_IMAGE_BYTES) continue;
      const data = (await fs.readFile(file)).toString("base64");
      blocks.push({ type: "image", source: { type: "base64", media_type: mime, data } });
    } catch {
      // file sudah terhapus: lewati saja
    }
  }
  return blocks;
}

export async function generateCaption(req: CaptionRequest) {
  if (!aiCaptionAvailable())
    throw new CaptionAiError("Fitur caption AI belum aktif. Owner perlu mengisi ANTHROPIC_API_KEY di file .env.", 503);

  // Caption dipakai bersama untuk semua platform tujuan, jadi ikut batas terkecil.
  const limits = req.platforms.map((p) => ({ p, max: getDriver(p).capabilities.maxCaptionLength }));
  const maxChars = Math.min(...limits.map((l) => l.max), 2200);
  const tightest = limits.find((l) => l.max === maxChars)?.p;

  const images = await imageBlocks(req.media);
  const lines = [
    `Judul konten: ${req.title}`,
    req.brief ? `Arahan dari tim: ${req.brief}` : "Arahan dari tim: (tidak ada, simpulkan dari judul dan gambar)",
    `Platform tujuan: ${req.platforms.join(", ") || "umum"}`,
    `Bahasa: ${LANGUAGES[req.language]}`,
    `Gaya bahasa: ${TONES[req.tone]}`,
    `Batas panjang: maksimal ${maxChars} karakter${tightest ? ` (mengikuti batas ${tightest})` : ""}.` +
      (maxChars <= 500 ? " Buat ringkas." : ""),
    req.hashtags ? "Tutup dengan 3-6 tagar yang relevan." : "Jangan gunakan tagar.",
    req.emoji ? "Boleh memakai emoji secukupnya." : "Jangan gunakan emoji.",
    images.length ? `Terlampir ${images.length} gambar dari konten ini; gunakan isinya sebagai bahan.` : "",
  ].filter(Boolean);

  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await getClient().beta.messages.create({
      model: config.ai.model,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{ role: "user", content: [...images, { type: "text", text: lines.join("\n") }] }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError)
      throw new CaptionAiError("Kunci API Anthropic tidak valid. Periksa ANTHROPIC_API_KEY.", 503);
    if (err instanceof Anthropic.PermissionDeniedError)
      throw new CaptionAiError("Kunci API tidak memiliki izin untuk model ini.", 503);
    if (err instanceof Anthropic.RateLimitError)
      throw new CaptionAiError("Layanan AI sedang sibuk. Coba lagi sebentar lagi.", 429);
    if (err instanceof Anthropic.BadRequestError)
      throw new CaptionAiError(`Permintaan ke AI ditolak: ${err.message}`, 502);
    if (err instanceof Anthropic.APIError)
      throw new CaptionAiError(`Layanan AI bermasalah (${err.status ?? "?"}). Coba lagi.`, 502);
    if (err instanceof Anthropic.APIConnectionError)
      throw new CaptionAiError("Tidak dapat terhubung ke layanan AI. Periksa koneksi internet server.", 502);
    throw err;
  }

  if (response.stop_reason === "refusal")
    throw new CaptionAiError("AI menolak membuat caption untuk konten ini. Silakan tulis manual atau ubah arahan.", 422);

  let caption = response.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim()
    .replace(/^caption\s*:\s*/i, "")
    .replace(/^["“]|["”]$/g, "")
    .trim();
  if (!caption) throw new CaptionAiError("AI tidak menghasilkan caption. Coba lagi.", 502);

  // Pengaman terakhir bila model melewati batas: potong di batas kata.
  const chars = [...caption];
  let truncated = false;
  if (chars.length > maxChars) {
    const cut = chars.slice(0, maxChars - 1).join("");
    caption = cut.slice(0, Math.max(cut.lastIndexOf(" "), maxChars - 40)).trimEnd() + "…";
    truncated = true;
  }

  return { caption, maxChars, truncated, imagesUsed: images.length, model: response.model };
}
