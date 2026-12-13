import { requestJson } from "../utils/http.js";
import { validateByCapabilities } from "./base.js";
import type { AccountCredentials, MediaItem, PlatformAdapter, PublishInput, PublishResult } from "./types.js";

/**
 * X API v2 (OAuth 2.0 user context, scope: tweet.write users.read media.write offline.access).
 * - Teks: POST /2/tweets
 * - Media: X TIDAK menarik dari URL — file harus diunduh lalu di-upload ke /2/media/upload
 *   (gambar: sekali kirim; video: chunked INIT → APPEND → FINALIZE → cek STATUS).
 */
export class XAdapter implements PlatformAdapter {
  readonly platform = "x" as const;
  readonly capabilities = {
    maxCaptionLength: 280, // akun Premium bisa lebih panjang
    maxMedia: 4,
    supportsTextOnly: true,
    supportsImage: true,
    supportsVideo: true,
  };

  private base = "https://api.x.com/2";

  validate(input: PublishInput) {
    const errors = validateByCapabilities(this.capabilities, input);
    if (input.media.some((m) => m.type === "video") && input.media.length > 1)
      errors.push("X: video tidak bisa digabung dengan media lain");
    return errors;
  }

  async publish(acc: AccountCredentials, { caption, media }: PublishInput): Promise<PublishResult> {
    const mediaIds: string[] = [];
    for (const m of media) mediaIds.push(await this.uploadMedia(acc, m));

    const r = await requestJson<{ data: { id: string } }>(`${this.base}/tweets`, {
      method: "POST",
      headers: { Authorization: `Bearer ${acc.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: caption,
        ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}),
      }),
    });
    return { externalId: r.data.id, url: `https://x.com/i/web/status/${r.data.id}` };
  }

  /** Upload gambar sederhana. Video (chunked upload) masih TODO. */
  private async uploadMedia(acc: AccountCredentials, m: MediaItem): Promise<string> {
    if (m.type === "video") {
      // TODO: implement chunked upload: INIT → APPEND (per 5MB) → FINALIZE → polling STATUS
      throw new Error("Upload video ke X belum diimplementasikan");
    }
    const file = await fetch(m.url);
    if (!file.ok) throw new Error(`Gagal mengunduh media: ${m.url}`);
    const blob = await file.blob();

    const form = new FormData();
    form.append("media", blob);
    form.append("media_category", "tweet_image");
    const r = await requestJson<{ data: { id: string } }>(`${this.base}/media/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${acc.accessToken}` },
      body: form,
    });
    return r.data.id;
  }
}
