import { pollUntil, requestJson } from "../utils/http.js";
import { validateByCapabilities } from "./base.js";
import type { AccountCredentials, PlatformAdapter, PublishInput, PublishResult } from "./types.js";

/**
 * Threads API (graph.threads.net). Alurnya mirip Instagram:
 * POST /{user-id}/threads (container) → tunggu FINISHED → POST /{user-id}/threads_publish.
 * Carousel: container anak is_carousel_item=true → container CAROUSEL.
 */
export class ThreadsAdapter implements PlatformAdapter {
  readonly platform = "threads" as const;
  readonly capabilities = {
    maxCaptionLength: 500,
    maxMedia: 20,
    supportsTextOnly: true,
    supportsImage: true,
    supportsVideo: true,
  };

  private base = "https://graph.threads.net/v1.0";

  validate(input: PublishInput) {
    return validateByCapabilities(this.capabilities, input);
  }

  async publish(acc: AccountCredentials, { caption, media }: PublishInput): Promise<PublishResult> {
    let creationId: string;

    if (media.length === 0) {
      creationId = await this.container(acc, { media_type: "TEXT", text: caption });
    } else if (media.length === 1) {
      creationId = await this.container(acc, { ...this.mediaParams(media[0]), text: caption });
    } else {
      const children: string[] = [];
      for (const m of media) {
        children.push(await this.container(acc, { ...this.mediaParams(m), is_carousel_item: "true" }));
      }
      creationId = await this.container(acc, {
        media_type: "CAROUSEL",
        children: children.join(","),
        text: caption,
      });
    }

    const r = await requestJson<{ id: string }>(
      `${this.base}/${acc.externalId}/threads_publish?` +
        new URLSearchParams({ creation_id: creationId, access_token: acc.accessToken }),
      { method: "POST" },
    );
    return { externalId: r.id };
  }

  private mediaParams(m: { type: string; url: string }): Record<string, string> {
    return m.type === "image"
      ? { media_type: "IMAGE", image_url: m.url }
      : { media_type: "VIDEO", video_url: m.url };
  }

  private async container(acc: AccountCredentials, params: Record<string, string>) {
    const { id } = await requestJson<{ id: string }>(
      `${this.base}/${acc.externalId}/threads?` +
        new URLSearchParams({ ...params, access_token: acc.accessToken }),
      { method: "POST" },
    );
    await pollUntil(async () => {
      const r = await requestJson<{ status: string; error_message?: string }>(
        `${this.base}/${id}?fields=status,error_message&access_token=${acc.accessToken}`,
      );
      if (r.status === "FINISHED") return true;
      if (r.status === "ERROR" || r.status === "EXPIRED")
        throw new Error(`Container Threads gagal: ${r.error_message ?? r.status}`);
      return null;
    });
    return id;
  }
}
