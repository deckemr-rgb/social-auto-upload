import { config } from "../config.js";
import { requestJson } from "../utils/http.js";
import { validateByCapabilities } from "./base.js";
import type { AccountCredentials, PlatformAdapter, PublishInput, PublishResult } from "./types.js";

/**
 * Facebook Pages API (pakai Page Access Token, bukan user token).
 * - teks saja  → POST /{page-id}/feed
 * - 1 gambar   → POST /{page-id}/photos
 * - 1 video    → POST /{page-id}/videos (file_url)
 * - multi foto → upload tiap foto published=false, lalu /feed dengan attached_media
 */
export class FacebookAdapter implements PlatformAdapter {
  readonly platform = "facebook" as const;
  readonly capabilities = {
    maxCaptionLength: 63206,
    maxMedia: 10,
    supportsTextOnly: true,
    supportsImage: true,
    supportsVideo: true,
  };

  private get base() {
    return `https://graph.facebook.com/${config.meta.graphVersion}`;
  }

  validate(input: PublishInput) {
    const errors = validateByCapabilities(this.capabilities, input);
    const hasVideo = input.media.some((m) => m.type === "video");
    if (hasVideo && input.media.length > 1) errors.push("Video harus diunggah sendiri (1 media)");
    return errors;
  }

  async publish(acc: AccountCredentials, { caption, media }: PublishInput): Promise<PublishResult> {
    const page = acc.externalId;
    const token = acc.accessToken;

    if (media.length === 0) {
      const r = await this.post(`${page}/feed`, { message: caption }, token);
      return this.result(r.id);
    }
    if (media.length === 1 && media[0].type === "video") {
      const r = await this.post(`${page}/videos`, { file_url: media[0].url, description: caption }, token);
      return this.result(r.id);
    }
    if (media.length === 1) {
      const r = await this.post(`${page}/photos`, { url: media[0].url, caption }, token);
      return this.result(r.post_id ?? r.id);
    }

    const photoIds: string[] = [];
    for (const m of media) {
      const r = await this.post(`${page}/photos`, { url: m.url, published: "false" }, token);
      photoIds.push(r.id);
    }
    const attached = Object.fromEntries(
      photoIds.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]),
    );
    const r = await this.post(`${page}/feed`, { message: caption, ...attached }, token);
    return this.result(r.id);
  }

  private post(path: string, params: Record<string, string>, token: string) {
    return requestJson<{ id: string; post_id?: string }>(`${this.base}/${path}`, {
      method: "POST",
      body: new URLSearchParams({ ...params, access_token: token }),
    });
  }

  private result(id: string): PublishResult {
    return { externalId: id, url: `https://www.facebook.com/${id}` };
  }
}
