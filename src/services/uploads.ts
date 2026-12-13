import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import type { Request } from "express";
import { config } from "../config.js";

export const UPLOAD_DIR = path.join(config.dataDir, "uploads");
/** Prefix URL file hasil upload, disajikan oleh express.static. */
export const UPLOAD_URL_PREFIX = "/uploads/";

const MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
};

export class UploadError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export interface UploadedFile {
  url: string;
  type: "image" | "video";
  name: string;
  size: number;
}

/**
 * Simpan body request mentah (bukan multipart) ke data/uploads.
 * Client mengirim file dengan header Content-Type = tipe file dan X-Filename = nama asli.
 * File ditulis secara streaming, jadi video besar tidak memenuhi memori.
 */
export async function saveUpload(req: Request): Promise<UploadedFile> {
  const mime = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  const type = mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : null;
  if (!type) throw new UploadError("Hanya file gambar atau video yang diterima", 415);

  const max = config.maxUploadMb * 1024 * 1024;
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > max) throw new UploadError(`File melebihi batas ${config.maxUploadMb} MB`, 413);

  const original = safeDecode(String(req.headers["x-filename"] ?? "")) || `file${MIME_EXT[mime] ?? ""}`;
  const ext = MIME_EXT[mime] ?? (path.extname(original).toLowerCase().replace(/[^.\w]/g, "") || "");
  const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;

  await fsp.mkdir(UPLOAD_DIR, { recursive: true });
  const dest = path.join(UPLOAD_DIR, name);
  let size = 0;
  const limiter = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      if (size > max) return cb(new UploadError(`File melebihi batas ${config.maxUploadMb} MB`, 413));
      cb(null, chunk);
    },
  });

  try {
    await pipeline(req, limiter, fs.createWriteStream(dest));
  } catch (err) {
    await fsp.rm(dest, { force: true });
    if (err instanceof UploadError) throw err;
    throw new UploadError("Upload terputus", 400);
  }
  if (size === 0) {
    await fsp.rm(dest, { force: true });
    throw new UploadError("File kosong", 400);
  }
  return { url: UPLOAD_URL_PREFIX + name, type, name: original, size };
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Ubah URL "/uploads/xxx" jadi path file lokal. Null kalau bukan file upload atau namanya tidak aman. */
export function localUploadPath(url: string): string | null {
  if (!url.startsWith(UPLOAD_URL_PREFIX)) return null;
  const name = url.slice(UPLOAD_URL_PREFIX.length);
  if (!/^[\w.-]+$/.test(name) || name.includes("..")) return null;
  return path.join(UPLOAD_DIR, name);
}

export function isLocalUpload(url: string) {
  return url.startsWith(UPLOAD_URL_PREFIX);
}
