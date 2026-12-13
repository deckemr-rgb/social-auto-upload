import fs from "node:fs/promises";
import path from "node:path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from "baileys";
import pino from "pino";
import QRCode from "qrcode";
import { config } from "../config.js";
import { db } from "../db.js";
import { logger } from "../utils/logger.js";
import { logActivity } from "./activity.js";
import { decide, getBotConfig } from "./csBot.js";

/**
 * Koneksi WhatsApp untuk bot CS, ditautkan seperti WhatsApp Web (scan QR dari HP).
 * Sesi tersimpan di data/wa-auth sehingga tidak perlu scan ulang setiap server dinyalakan.
 */

const log = logger("whatsapp");
const AUTH_DIR = path.join(config.dataDir, "wa-auth");

type Status = "off" | "connecting" | "qr" | "open";
const state: { status: Status; qr: string | null; me: { id: string; name: string } | null; error: string | null } = {
  status: "off",
  qr: null,
  me: null,
  error: null,
};

let sock: WASocket | null = null;
let stopping = false;
/** id pesan yang dikirim bot, untuk membedakan dari balasan admin lewat HP */
const botSent = new Set<string>();

export function waStatus() {
  return { ...state };
}

/** Sudah pernah ditautkan (QR dipindai), bukan sekadar file sesi kosong dari QR yang tidak jadi dipindai. */
async function hasSession() {
  return fs
    .readFile(path.join(AUTH_DIR, "creds.json"), "utf8")
    .then((t) => Boolean(JSON.parse(t).me))
    .catch(() => false);
}

/** Nyalakan otomatis saat server mulai, bila sebelumnya sudah pernah ditautkan. */
export async function startWhatsAppIfLinked() {
  if (await hasSession()) await connectWhatsApp().catch((e) => log.error("gagal menyambung", e));
}

export async function connectWhatsApp() {
  if (sock) return;
  stopping = false;
  state.status = "connecting";
  state.error = null;
  const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const version = await fetchLatestBaileysVersion()
    .then((v) => v.version)
    .catch(() => undefined);

  const s = makeWASocket({
    auth,
    ...(version ? { version } : {}),
    logger: pino({ level: "silent" }) as never,
    browser: Browsers.windows("Chrome"),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  sock = s;

  s.ev.on("creds.update", saveCreds);

  s.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      state.status = "qr";
      state.qr = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
    }
    if (connection === "open") {
      state.status = "open";
      state.qr = null;
      state.me = { id: (s.user?.id ?? "").split(":")[0].split("@")[0], name: s.user?.name ?? "" };
      log.info(`tersambung sebagai ${state.me.id}`);
      await logActivity(null, "cs.connected", `WhatsApp CS tersambung (${state.me.id})`);
    }
    if (connection === "close") {
      sock = null;
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log.warn("perangkat dikeluarkan dari WhatsApp; sesi dihapus");
        await fs.rm(AUTH_DIR, { recursive: true, force: true });
        Object.assign(state, { status: "off", qr: null, me: null, error: "Perangkat dikeluarkan dari HP. Scan QR lagi untuk menautkan." });
        await logActivity(null, "cs.loggedout", "WhatsApp CS terputus: perangkat dikeluarkan dari HP", "warn");
        return;
      }
      if (stopping) {
        Object.assign(state, { status: "off", qr: null });
        return;
      }
      // QR kedaluwarsa tanpa dipindai: berhenti, jangan terus membuat QR baru
      // (515 = perlu restart setelah QR dipindai: itu justru harus langsung disambung ulang)
      if (code !== DisconnectReason.restartRequired && state.status === "qr" && !auth.creds.me) {
        Object.assign(state, { status: "off", qr: null, error: "QR kedaluwarsa. Klik Tautkan WhatsApp untuk QR baru." });
        return;
      }
      state.status = "connecting";
      setTimeout(() => connectWhatsApp().catch((e) => log.error("gagal menyambung ulang", e)), 2000);
    }
  });

  s.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const m of messages) await handleMessage(m).catch((e) => log.error("gagal memproses pesan", e));
  });
}

export async function disconnectWhatsApp(logout = false) {
  stopping = true;
  const s = sock;
  sock = null;
  if (s) {
    if (logout) await s.logout().catch(() => {});
    else s.end(undefined);
  }
  // belum pernah dipindai: buang sesi setengah jadi supaya QR berikutnya bersih
  if (logout || !(await hasSession())) {
    await fs.rm(AUTH_DIR, { recursive: true, force: true });
    state.me = null;
  }
  Object.assign(state, { status: "off", qr: null, error: null });
}

function textOf(m: WAMessage): string {
  const msg = m.message;
  if (!msg) return "";
  return (
    msg.conversation ??
    msg.extendedTextMessage?.text ??
    msg.imageMessage?.caption ??
    msg.videoMessage?.caption ??
    msg.buttonsResponseMessage?.selectedDisplayText ??
    msg.listResponseMessage?.title ??
    ""
  ).trim();
}

async function handleMessage(m: WAMessage) {
  const jid = m.key.remoteJid;
  // hanya chat pribadi: abaikan grup, status, saluran, siaran
  if (!jid || !/@(s\.whatsapp\.net|lid)$/.test(jid)) return;
  const text = textOf(m);

  if (m.key.fromMe) {
    if (m.key.id && botSent.delete(m.key.id)) return;
    // Admin membalas sendiri dari HP: bot diam di chat ini sementara
    if (!text) return;
    const contact = await db.csContact.upsert({
      where: { jid },
      create: { jid, mode: "admin", handoffAt: new Date() },
      update: { mode: "admin", handoffAt: new Date(), lastMessageAt: new Date() },
    });
    await db.csMessage.create({ data: { contactId: contact.id, direction: "out", text: `[admin] ${text}` } });
    return;
  }

  const cfg = await getBotConfig();
  const name = m.pushName ?? "";
  const before = await db.csContact.findUnique({ where: { jid } });
  const contact = before
    ? await db.csContact.update({ where: { jid }, data: { name: name || before.name, lastMessageAt: new Date() } })
    : await db.csContact.create({ data: { jid, name } });
  await db.csMessage.create({ data: { contactId: contact.id, direction: "in", text: text || "[pesan non-teks]" } });

  if (!cfg.enabled) return;
  const decision = decide(cfg, {
    name: contact.name,
    mode: before?.mode ?? "bot",
    lastMessageAt: before?.lastMessageAt ?? null,
    handoffAt: before?.handoffAt ?? null,
  }, text);

  if (decision.mode !== (before?.mode ?? "bot") || decision.handoff)
    await db.csContact.update({
      where: { id: contact.id },
      data: { mode: decision.mode, ...(decision.handoff ? { handoffAt: new Date() } : {}) },
    });
  if (decision.handoff)
    await logActivity(null, "cs.handoff", `Klien ${contact.name || jid.split("@")[0]} minta dibantu admin (${decision.picked?.title})`, "warn");

  if (!decision.replies.length || !sock) return;
  await sock.readMessages([m.key]).catch(() => {});
  for (const reply of decision.replies) {
    // jeda singkat + status "mengetik" supaya terasa natural
    await sock.sendPresenceUpdate("composing", jid).catch(() => {});
    await new Promise((r) => setTimeout(r, Math.min(2000, 600 + reply.length * 4)));
    const sent = await sock.sendMessage(jid, { text: reply });
    if (sent?.key.id) botSent.add(sent.key.id);
    await db.csMessage.create({ data: { contactId: contact.id, direction: "out", text: reply } });
  }
  await sock.sendPresenceUpdate("paused", jid).catch(() => {});
}
