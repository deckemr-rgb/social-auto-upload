import { FacebookAdapter } from "./facebook.js";
import { InstagramAdapter } from "./instagram.js";
import { ThreadsAdapter } from "./threads.js";
import { TikTokAdapter } from "./tiktok.js";
import type { Platform, PlatformAdapter } from "./types.js";
import { XAdapter } from "./x.js";

const adapters: Record<Platform, PlatformAdapter> = {
  instagram: new InstagramAdapter(),
  facebook: new FacebookAdapter(),
  tiktok: new TikTokAdapter(),
  x: new XAdapter(),
  threads: new ThreadsAdapter(),
};

export function getAdapter(platform: string): PlatformAdapter {
  const a = adapters[platform as Platform];
  if (!a) throw new Error(`Platform tidak dikenal: ${platform}`);
  return a;
}
