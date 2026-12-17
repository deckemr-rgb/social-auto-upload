export const PLATFORMS = ["instagram", "facebook", "tiktok", "x", "threads"] as const;
export type Platform = (typeof PLATFORMS)[number];

/**
 * Media harus berupa URL publik (https) — IG, FB, Threads, dan TikTok (PULL_FROM_URL)
 * menarik file langsung dari URL ini. Simpan file di S3/R2/CDN sebelum dijadwalkan.
 */
export interface MediaItem {
  type: "image" | "video";
  url: string;
}

export interface PublishInput {
  caption: string;
  media: MediaItem[];
  /** opsi khusus platform, mis. { privacyLevel: "SELF_ONLY" } untuk TikTok */
  options: Record<string, unknown>;
}

/** Data akun yang dibutuhkan adapter (diambil dari tabel Account). */
export interface AccountCredentials {
  externalId: string;
  accessToken: string;
  /** asal token OAuth (Account.oauthProvider), mis. "instagram_login" memakai graph.instagram.com */
  provider?: string | null;
}

export interface PublishResult {
  externalId: string;
  url?: string;
}

export interface Capabilities {
  maxCaptionLength: number;
  maxMedia: number;
  supportsTextOnly: boolean;
  supportsImage: boolean;
  supportsVideo: boolean;
}

/** Kontrak yang wajib diimplementasikan setiap platform. */
export interface PlatformAdapter {
  readonly platform: Platform;
  readonly capabilities: Capabilities;
  /** Kembalikan daftar pesan error; array kosong = valid. */
  validate(input: PublishInput): string[];
  publish(account: AccountCredentials, input: PublishInput): Promise<PublishResult>;
}
