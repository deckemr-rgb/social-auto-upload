import type { Page } from "playwright";
import type { Capabilities, Platform, PublishInput, PublishResult } from "../platforms/types.js";
import type { LoginState } from "./helpers.js";

/** Kontrak driver browser per platform (mode login cookie). */
export interface BrowserDriver {
  readonly platform: Platform;
  readonly capabilities: Capabilities;
  validate(input: PublishInput): string[];
  /** Buka halaman platform dan cek apakah cookie masih login. */
  checkLogin(page: Page): Promise<LoginState>;
  /** Opsional: tautan profil akun, dibaca dari halaman yang sudah login (setelah checkLogin aktif). */
  profileUrl?(page: Page): Promise<string | null>;
  /** Unggah konten. `files` = path lokal media (urutan sama dengan input.media). */
  publish(page: Page, input: PublishInput, files: string[]): Promise<PublishResult>;
}
