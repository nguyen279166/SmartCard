import { NextFunction, Request, Response } from "express";
import { AppError } from "../errors";
import { AdminSession, Session, SessionStore, StudentSession } from "./session-store";

export const SESSION_COOKIE = "lab_session";
const cookieOptions = (sessions: SessionStore) =>
  ({ httpOnly: true, sameSite: "strict" as const, path: "/api", secure: sessions.secureCookie });

export function sessionToken(req: Request): string | undefined {
  const entry = req.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return entry?.slice(SESSION_COOKIE.length + 1);
}

/** A new login always gets a new token; the session the browser had before ends. */
export function startSession(req: Request, res: Response, sessions: SessionStore, session: Session): void {
  sessions.destroy(sessionToken(req));
  res.removeHeader("Set-Cookie"); // drop the refresh of the old token set by loadSession
  res.cookie(SESSION_COOKIE, sessions.create(session), { ...cookieOptions(sessions), maxAge: sessions.ttl });
}

export function endSession(req: Request, res: Response, sessions: SessionStore): void {
  sessions.destroy(sessionToken(req));
  res.removeHeader("Set-Cookie");
  res.clearCookie(SESSION_COOKIE, cookieOptions(sessions));
}

/** Loads the session (sliding its expiry) into res.locals.session and refreshes the cookie. */
export function loadSession(sessions: SessionStore) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = sessionToken(req);
    const session = sessions.get(token);
    if (session) {
      res.locals.session = session;
      res.cookie(SESSION_COOKIE, token, { ...cookieOptions(sessions), maxAge: sessions.ttl });
    }
    next();
  };
}

function current(res: Response): Session {
  const session = res.locals.session as Session | undefined;
  if (!session) throw new AppError(401, "UNAUTHENTICATED", "Hãy đăng nhập.");
  return session;
}

/** Admin session; until the seeded password is changed only the routes that allow it are open. */
export function adminOf(res: Response, options: { allowPasswordChange?: boolean } = {}): AdminSession {
  const session = current(res);
  if (session.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Chức năng này chỉ dành cho quản trị viên.");
  if (session.mustChangePassword && !options.allowPasswordChange) {
    throw new AppError(403, "PASSWORD_CHANGE_REQUIRED", "Bạn cần đổi mật khẩu trước khi tiếp tục.");
  }
  return session;
}

/** Student session; until the default PIN is changed only the PIN change is open. */
export function studentOf(res: Response, options: { allowPinChange?: boolean } = {}): StudentSession {
  const session = current(res);
  if (session.role !== "STUDENT") throw new AppError(403, "FORBIDDEN", "Chức năng này chỉ dành cho sinh viên.");
  if (session.mustChangePin && !options.allowPinChange) {
    throw new AppError(403, "PIN_CHANGE_REQUIRED", "Bạn cần đổi PIN mặc định trước khi dùng thẻ.");
  }
  return session;
}

/** Any signed-in user who is past the forced password or PIN change. */
export function requireReadyUser(_req: Request, res: Response, next: NextFunction): void {
  const session = current(res);
  if (session.role === "ADMIN") adminOf(res);
  else studentOf(res);
  next();
}

export function requireAdmin(options: { allowPasswordChange?: boolean } = {}) {
  return (_req: Request, res: Response, next: NextFunction) => {
    adminOf(res, options);
    next();
  };
}
