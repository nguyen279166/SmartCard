import { Router } from "express";
import { AppContext } from "../app-context";
import { adminPassword, hashPassword, passwordMatches } from "../auth/password-hash";
import { retryAfterSeconds } from "../auth/rate-limit";
import { adminOf, endSession, startSession } from "../auth/require-role";
import { AppError } from "../errors";
import { pin } from "../http/validate";
import { studentCode } from "../repositories/students-repository";

const WRONG_CREDENTIALS = "Mã sinh viên hoặc PIN không đúng.";

function locked(until: number): AppError {
  const seconds = retryAfterSeconds(until);
  return new AppError(429, "LOGIN_LOCKED", `Đăng nhập sai quá nhiều lần. Thử lại sau ${Math.ceil(seconds / 60)} phút.`);
}

export function authRoutes(ctx: AppContext): Router {
  const router = Router();

  router.post("/admin/login", async (req, res) => {
    const username = typeof req.body?.username === "string" ? req.body.username.slice(0, 64) : "";
    const password = typeof req.body?.password === "string" ? req.body.password.slice(0, 256) : "";
    const lockedUntil = ctx.adminLimiter.lockedUntil(username);
    if (lockedUntil) throw locked(lockedUntil);
    const admin = await ctx.admins.findByUsername(username);
    if (!(await passwordMatches(password, admin?.passwordHash)) || !admin) {
      const until = ctx.adminLimiter.fail(username);
      if (until) throw locked(until);
      throw new AppError(401, "WRONG_CREDENTIALS", "Tên đăng nhập hoặc mật khẩu không đúng.");
    }
    ctx.adminLimiter.reset(username);
    startSession(res, ctx.sessions, {
      role: "ADMIN", adminId: admin.id, username: admin.username, mustChangePassword: admin.mustChangePassword,
    });
    res.json({ role: "ADMIN", username: admin.username, mustChangePassword: admin.mustChangePassword });
  });

  router.post("/admin/password", async (req, res) => {
    const session = adminOf(res, { allowPasswordChange: true });
    const admin = await ctx.admins.get(session.adminId);
    const current = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    if (!admin || !(await passwordMatches(current, admin.passwordHash))) {
      throw new AppError(400, "WRONG_PASSWORD", "Mật khẩu hiện tại không đúng.");
    }
    const next = adminPassword(req.body?.newPassword);
    if (next === current) throw new AppError(400, "SAME_PASSWORD", "Mật khẩu mới phải khác mật khẩu hiện tại.");
    await ctx.admins.setPassword(admin.id, await hashPassword(next));
    // Every other session of this admin was opened with the old password.
    ctx.sessions.destroyWhere((other) => other.role === "ADMIN" && other.adminId === admin.id && other !== session);
    session.mustChangePassword = false;
    res.json({ ok: true });
  });

  router.post("/student/login", async (req, res) => {
    const code = studentCode(req.body?.code);
    const pinValue = pin(req.body?.pin);
    const session = await ctx.studentLogins.run(code, async () => {
      const lockedUntil = await ctx.attempts.lockedUntil(code);
      if (lockedUntil) throw locked(lockedUntil.getTime());
      const fail = async (): Promise<never> => {
        const until = await ctx.attempts.recordFailure(code, ctx.config.studentLock.maxFailures, ctx.config.studentLock.lockMs);
        if (until) throw locked(until.getTime());
        throw new AppError(401, "WRONG_CREDENTIALS", WRONG_CREDENTIALS);
      };
      const card = await ctx.cards.currentForStudent(code);
      if (!card) return fail();
      let status;
      try {
        status = await ctx.card.verify(code, pinValue);
      } catch (error) {
        if (error instanceof AppError && error.code === "PIN_INVALID") return fail();
        throw error;
      }
      if (status.publicKey.toLowerCase() !== card.publicKey) {
        throw new AppError(409, "CARD_MISMATCH", "Thẻ trên trình mô phỏng không khớp với thẻ đã cấp. Hãy liên hệ quản trị viên.");
      }
      await ctx.attempts.reset(code);
      if (card.status !== "ACTIVE") throw new AppError(403, "CARD_INACTIVE", "Thẻ chưa được kích hoạt hoặc đã bị vô hiệu hóa.");
      return { card, mustChangePin: status.mustChangePin };
    });
    startSession(res, ctx.sessions, {
      role: "STUDENT", studentCode: code, cardId: session.card.id, mustChangePin: session.mustChangePin, pin: ctx.pins.seal(pinValue),
    });
    res.json({ role: "STUDENT", studentCode: code, mustChangePin: session.mustChangePin });
  });

  router.post("/auth/logout", (req, res) => {
    endSession(req, res, ctx.sessions);
    res.json({ ok: true });
  });

  router.get("/auth/me", (_req, res) => {
    const session = res.locals.session;
    if (!session) throw new AppError(401, "UNAUTHENTICATED", "Hãy đăng nhập.");
    res.json(session.role === "ADMIN"
      ? { role: "ADMIN", username: session.username, mustChangePassword: session.mustChangePassword }
      : { role: "STUDENT", studentCode: session.studentCode, mustChangePin: session.mustChangePin });
  });

  return router;
}
