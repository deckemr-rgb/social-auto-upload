import { pollUntil, requestJson } from "../utils/http.js";
import { validateByCapabilities } from "./base.js";
import type { AccountCredentials, PlatformAdapter, PublishInput, PublishResult } from "./types.js";

/**
 * TikTok Content Posting API (Direct Post).
 * - Video: POST /v2/post/publish/video/init/ dengan source PULL_FROM_URL
 * - Foto : POST /v2/post/publish/content/init/ dengan media_type PHOTO
 * Lalu cek status lewat /v2/post/publish/status/fetch/.
 *
 * PENTING: aplikasi yang belum lolos audit TikTok hanya boleh posting dengan
 * privacy_level SELF_ONLY (privat). Domain URL media wajib diverifikasi di dev portal.
 */
export class TikTokAdapter implements PlatformAdapter {
  readonly platform = "tiktok" as const;
  readonly capabilities = {
    maxCaptionLength: 2200,
    maxMedia: 35,
    supportsTextOnly: false,
    supportsImage: true,
    supportsVideo: true,
  };

  private base = "https://open.tiktokapis.com/v2";

  validate(input: PublishInput) {
    const errors = validateByCapabilities(this.capabilities, input);
    const videos = input.media.filter((m) => m.type === "video").length;
    if (videos > 1 || (videos === 1 && input.media.length > 1))
      errors.push("TikTok: 1 video saja, atau kumpulan foto (tidak bisa dicampur)");
    return errors;
  }

  async publish(acc: AccountCredentials, { caption, media, options }: PublishInput): Promise<PublishResult> {
    const privacy = (options.privacyLevel as string) ?? "SELF_ONLY";
    let publishId: string;

    if (media[0].type === "video") {
      const r = await this.call("/post/publish/video/init/", acc, {
        post_info: { title: caption, privacy_level: privacy },
        source_info: { source: "PULL_FROM_URL", video_url: media[0].url },
      });
      publishId = r.data.publish_id;
    } else {
      const r = await this.call("/post/publish/content/init/", acc, {
        media_type: "PHOTO",
        post_mode: "DIRECT_POST",
        post_info: { title: caption.slice(0, 90), description: caption, privacy_level: privacy },
        source_info: {
          source: "PULL_FROM_URL",
          photo_images: media.map((m) => m.url),
          photo_cover_index: 0,
        },
      });
      publishId = r.data.publish_id;
    }

    // Tunggu TikTok selesai memproses
    const postId = await pollUntil(
      async () => {
        const r = await this.call("/post/publish/status/fetch/", acc, { publish_id: publishId });
        const s = r.data.status as string;
        if (s === "PUBLISH_COMPLETE") return String(r.data.publicaly_available_post_id?.[0] ?? publishId);
        if (s === "FAILED") throw new Error(`TikTok gagal: ${r.data.fail_reason}`);
        return null;
      },
      { intervalMs: 10_000, timeoutMs: 10 * 60_000 },
    );
    return { externalId: postId };
  }

  private async call(path: string, acc: AccountCredentials, body: unknown) {
    const r = await requestJson<{ data: any; error: { code: string; message: string } }>(this.base + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${acc.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(body),
    });
    if (r.error && r.error.code !== "ok") throw new Error(`TikTok: ${r.error.code} ${r.error.message}`);
    return r;
  }
}
