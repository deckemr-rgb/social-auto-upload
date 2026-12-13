import type { Capabilities, PublishInput } from "./types.js";

/** Validasi umum berdasarkan capabilities; adapter boleh menambah aturan sendiri. */
export function validateByCapabilities(cap: Capabilities, input: PublishInput): string[] {
  const errors: string[] = [];
  if ([...input.caption].length > cap.maxCaptionLength)
    errors.push(`Caption melebihi ${cap.maxCaptionLength} karakter`);
  if (input.media.length > cap.maxMedia) errors.push(`Maksimal ${cap.maxMedia} media`);
  if (input.media.length === 0 && !cap.supportsTextOnly) errors.push("Wajib ada minimal 1 media");
  if (!cap.supportsImage && input.media.some((m) => m.type === "image"))
    errors.push("Platform ini tidak mendukung gambar");
  if (!cap.supportsVideo && input.media.some((m) => m.type === "video"))
    errors.push("Platform ini tidak mendukung video");
  return errors;
}
