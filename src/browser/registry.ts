import type { Platform } from "../platforms/types.js";
import { facebookDriver } from "./drivers/facebook.js";
import { instagramDriver } from "./drivers/instagram.js";
import { threadsDriver } from "./drivers/threads.js";
import { tiktokDriver } from "./drivers/tiktok.js";
import { xDriver } from "./drivers/x.js";
import type { BrowserDriver } from "./types.js";

const drivers: Record<Platform, BrowserDriver> = {
  instagram: instagramDriver,
  facebook: facebookDriver,
  tiktok: tiktokDriver,
  x: xDriver,
  threads: threadsDriver,
};

export function getDriver(platform: string): BrowserDriver {
  const d = drivers[platform as Platform];
  if (!d) throw new Error(`Platform tidak dikenal: ${platform}`);
  return d;
}
