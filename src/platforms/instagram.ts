import { config } from "../config.js";
import { pollUntil, requestJson } from "../utils/http.js";
import { validateByCapabilities } from "./base.js";
import type { AccountCredentials, PlatformAdapter, PublishInput, PublishResult } from "./types.js";

/**
 * Instagram Graph API — Content Publishing (akun Business/Creator).
 * Alur: buat container (/media) → tunggu status FINISHED → /media_publish.
 * Carousel: buat container anak (is_carousel_item) → container CAROUSEL → publish.
 */
export class InstagramAdapter implements PlatformAdapter {
  readonly platform = "instagram" as const;
  readonly capabilities = {
    maxCaptionLength: 2200,
    maxMedia: 10,
    supportsTextOnly: false,
    supportsImage: true,
    supportsVideo: true,
  };

  private host = "https://graph.facebook.com";
  private get base() {
    return `${this.host}/${config.meta.graphVersion}`;
  }

  validate(input: PublishInput) {
    return validateByCapabilities(this.capabilities, input);
  }

  async publish(acc: AccountCredentials, input: PublishInput): Promise<PublishResult> {
    // Instagram API dengan login Instagram (tombol Hubungkan) → graph.instagram.com; token via Facebook → graph.facebook.com
    const self = Object.create(this) as this;
    self.host = acc.provider === "instagram_login" ? "https://graph.instagram.com" : "https://graph.facebook.com";
    return self.publishWith(acc, input);
  }

  private async publishWith(acc: AccountCredentials, input: PublishInput): Promise<PublishResult> {
    const { media, caption } = input;
    let containerId: string;

    if (media.length === 1) {
      const m = media[0];
      containerId = await this.createContainer(acc, {
        caption,
        ...(m.type === "image" ? { image_url: m.url } : { media_type: "REELS", video_url: m.url }),
      });
    } else {
      const children: string[] = [];
      for (const m of media) {
        children.push(
          await this.createContainer(acc, {
            is_carousel_item: "true",
            ...(m.type === "image" ? { image_url: m.url } : { media_type: "VIDEO", video_url: m.url }),
          }),
        );
      }
      containerId = await this.createContainer(acc, {
        media_type: "CAROUSEL",
        caption,
        children: children.join(","),
      });
    }

    const res = await requestJson<{ id: string }>(
      `${this.base}/${acc.externalId}/media_publish?` +
        new URLSearchParams({ creation_id: containerId, access_token: acc.accessToken }),
      { method: "POST" },
    );
    // TODO: ambil permalink via GET /{media-id}?fields=permalink
    return { externalId: res.id };
  }

  private async createContainer(acc: AccountCredentials, params: Record<string, string>) {
    const { id } = await requestJson<{ id: string }>(
      `${this.base}/${acc.externalId}/media?` +
        new URLSearchParams({ ...params, access_token: acc.accessToken }),
      { method: "POST" },
    );
    await this.waitReady(acc, id);
    return id;
  }

  /** Video butuh waktu diproses; gambar biasanya langsung FINISHED. */
  private waitReady(acc: AccountCredentials, containerId: string) {
    return pollUntil(async () => {
      const r = await requestJson<{ status_code: string }>(
        `${this.base}/${containerId}?fields=status_code&access_token=${acc.accessToken}`,
      );
      if (r.status_code === "FINISHED") return true;
      if (r.status_code === "ERROR" || r.status_code === "EXPIRED")
        throw new Error(`Container IG gagal: ${r.status_code}`);
      return null;
    });
  }
}
