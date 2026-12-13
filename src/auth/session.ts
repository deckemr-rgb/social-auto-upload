import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { User } from "@prisma/client";
import { db } from "../db.js";

export const SESSION_COOKIE = "pp_session";
/** Sesi berakhir bila tidak dipakai selama ini (diperpanjang setiap ada aktivitas). */
const IDLE_MS = 12 * 60 * 60 * 1000;
/** Supaya database tidak ditulis di setiap request. */
const TOUCH_EVERY_MS = 60 * 1000;

export type SafeUser = Pick<User, "id" | "username" | "displayName" | "role">;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SafeUser;
    }
  }
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

function cookieAttrs(req: Request, maxAgeSec: number) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  return `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

/** Buat sesi baru untuk pengguna dan pasang cookie-nya. */
export async function startSession(req: Request, res: Response, userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  await db.authSession.create({
    data: {
      tokenHash: sha256(token),
      userId,
      expiresAt: new Date(Date.now() + IDLE_MS),
      ip: req.ip ?? null,
      userAgent: String(req.headers["user-agent"] ?? "").slice(0, 200),
    },
  });
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; ${cookieAttrs(req, IDLE_MS / 1000)}`);
}

export async function endSession(req: Request, res: Response) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await db.authSession.deleteMany({ where: { tokenHash: sha256(token) } });
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; ${cookieAttrs(req, 0)}`);
}

/** Pengguna dari cookie sesi, atau null. Sesi yang masih dipakai diperpanjang. */
export async function currentUser(req: Request): Promise<SafeUser | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const session = await db.authSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() < now || !session.user.active || !session.user.totpEnabled) {
    await db.authSession.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (now - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    await db.authSession
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date(now), expiresAt: new Date(now + IDLE_MS) } })
      .catch(() => {});
  }
  const { id, username, displayName, role } = session.user;
  return { id, username, displayName, role };
}

/** Middleware: wajib login. API menjawab 401; halaman lain diarahkan ke halaman masuk. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = await currentUser(req);
  if (!user) {
    if (req.originalUrl.startsWith("/api/")) return res.status(401).json({ error: "Sesi login berakhir. Silakan masuk kembali." });
    return res.redirect("/login.html");
  }
  req.user = user;
  next();
}

export function requireOwner(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "owner") return res.status(403).json({ error: "Hanya Owner yang dapat melakukan tindakan ini" });
  next();
}

export async function revokeUserSessions(userId: string) {
  await db.authSession.deleteMany({ where: { userId } });
}
