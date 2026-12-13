import { Router } from "express";
import { z } from "zod";
import { requireOwner } from "../auth/session.js";
import { db } from "../db.js";
import { logActivity } from "../services/activity.js";
import { botConfigSchema, decide, getBotConfig, saveBotConfig, waLink } from "../services/csBot.js";
import { connectWhatsApp, disconnectWhatsApp, waStatus } from "../services/whatsapp.js";

/** API dasbor untuk CS WhatsApp (wajib login). */
export const csRouter = Router();

csRouter.get("/status", async (_req, res) => {
  const cfg = await getBotConfig();
  res.json({ ...waStatus(), link: waLink(cfg), enabled: cfg.enabled });
});

csRouter.post("/connect", async (req, res) => {
  await connectWhatsApp();
  await logActivity(req.user?.id, "cs.connect", "Menautkan WhatsApp CS");
  res.json(waStatus());
});

csRouter.post("/disconnect", requireOwner, async (req, res) => {
  const logout = Boolean(req.body?.logout);
  await disconnectWhatsApp(logout);
  await logActivity(req.user?.id, "cs.disconnect", logout ? "WhatsApp CS dikeluarkan (tautan dihapus)" : "WhatsApp CS dimatikan", "warn");
  res.json(waStatus());
});

csRouter.get("/config", async (_req, res) => {
  res.json(await getBotConfig());
});

csRouter.put("/config", async (req, res) => {
  const cfg = botConfigSchema.parse(req.body);
  const keys = cfg.menu.map((m) => m.key);
  if (new Set(keys).size !== keys.length) return res.status(400).json({ error: "Nomor menu tidak boleh sama" });
  await saveBotConfig(cfg);
  await logActivity(req.user?.id, "cs.config", "Pengaturan bot CS diperbarui");
  res.json(cfg);
});

/** Simulator di dasbor: jawab pesan uji dengan pengaturan (yang mungkin belum disimpan) tanpa mengirim ke WhatsApp. */
csRouter.post("/simulate", async (req, res) => {
  const body = z
    .object({
      text: z.string().max(1000),
      config: botConfigSchema.optional(),
      mode: z.enum(["bot", "admin"]).default("bot"),
      lastMessageAt: z.string().datetime().nullable().default(null),
      name: z.string().max(60).default("Klien"),
    })
    .parse(req.body);
  const cfg = body.config ?? (await getBotConfig());
  const decision = decide(cfg, {
    name: body.name,
    mode: body.mode,
    lastMessageAt: body.lastMessageAt ? new Date(body.lastMessageAt) : null,
    handoffAt: null,
  }, body.text);
  res.json(decision);
});

csRouter.get("/chats", async (_req, res) => {
  const contacts = await db.csContact.findMany({
    orderBy: { lastMessageAt: "desc" },
    take: 50,
    include: { messages: { orderBy: { at: "desc" }, take: 30 } },
  });
  res.json(
    contacts.map((c) => ({
      ...c,
      number: c.jid.endsWith("@s.whatsapp.net") ? c.jid.split("@")[0] : null,
      messages: c.messages.reverse(),
    })),
  );
});

/** Kembalikan chat ke bot (setelah admin selesai membantu). */
csRouter.post("/chats/:id/bot", async (req, res) => {
  await db.csContact.update({ where: { id: req.params.id }, data: { mode: "bot" } });
  res.status(204).end();
});

/** Info publik untuk halaman CS (tanpa login): hanya nama bisnis, tautan WA, dan judul menu. */
export const csPublicRouter = Router();
csPublicRouter.get("/", async (_req, res) => {
  const cfg = await getBotConfig();
  res.json({
    businessName: cfg.businessName,
    link: waLink(cfg),
    openingMessage: cfg.openingMessage,
    menu: cfg.menu.map((m) => ({ key: m.key, title: m.title })),
    online: waStatus().status === "open" && cfg.enabled,
  });
});
