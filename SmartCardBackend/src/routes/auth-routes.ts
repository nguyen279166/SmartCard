import { Router } from "express";
import { AppContext } from "../app-context";
import { adminPassword, hashPassword, passwordMatches } from "../auth/password-hash";
import { retryAfterSeconds } from "../auth/rate-limit";
import { adminOf, endSession, startSession } from "../auth/require-role";
import { AppError } from "../errors";
import { pin } from "../http/validate";
import { studentCode } from "../repositories/students-repository";

const WRONG_CREDENTIALS = "Mã sinh viên hoặc PIN không đúng.";
const STUDENT_LOCKED = "Đã nhập sai PIN quá số lần cho phép. Để thẻ không bị khóa, đăng nhập đã tạm dừng: "
  + "hãy liên hệ quản trị viên để được cấp lại PIN.";

function adminLocked(until: number): AppError {
  const minutes = Math.ceil(retryAfterSeconds(until) / 60);
  return new AppError(429, "LOGIN_LOCKED", `Đăng nhập sai quá nhiều lần. Thử lại sau ${minutes} phút.`);
}

export function authRoutes(ctx: AppContext): Router {
  const router = Router();
  const maxStudentFailures = ctx.config.studentLock.maxFailures;

  router.post("/admin/login", async (req, res) => {
    const username = typeof req.body?.username === "string" ? req.body.username.slice(0, 64) : "";
    const password = typeof req.body?.password === "string" ? req.body.password.slice(0, 256) : "";
    const lockedUntil = ctx.adminLimiter.lockedUntil(`login:${username}`);
    if (lockedUntil) throw adminLocked(lockedUntil);
    const admin = await ctx.admins.findByUsername(username);
    if (!(await passwordMatches(password, admin?.passwordHash)) || !admin) {
      const until = ctx.adminLimiter.fail(`login:${username}`);
      if (until) throw adminLocked(until);
      throw new AppError(401, "WRONG_CREDENTIALS", "Tên đăng nhập hoặc mật khẩu không đúng.");
    }
    ctx.adminLimiter.reset(`login:${username}`);
    startSession(req, res, ctx.sessions, {
      role: "ADMIN", adminId: admin.id, username: admin.username, mustChangePassword: admin.mustChangePassword,
    });
    res.json({ role: "ADMIN", username: admin.username, mustChangePassword: admin.mustChangePassword });
  });

  router.post("/admin/password", async (req, res) => {
    const session = adminOf(res, { allowPasswordChange: true });
    const key = `password:${session.adminId}`;
    const lockedUntil = ctx.adminLimiter.lockedUntil(key);
    if (lockedUntil) throw adminLocked(lockedUntil);
    const admin = await ctx.admins.get(session.adminId);
    const current = typeof req.body?.currentPassword === "string" ? req.body.currentPassword.slice(0, 256) : "";
    if (!admin || !(await passwordMatches(current, admin.passwordHash))) {
      const until = ctx.adminLimiter.fail(key);
      if (until) throw adminLocked(until);
      throw new AppError(400, "WRONG_PASSWORD", "Mật khẩu hiện tại không đúng.");
    }
    ctx.adminLimiter.reset(key);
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
    // One login per code at a time, so parallel guesses cannot all pass the failure check.
    const result = await ctx.studentLocks.run(code, async () => {
      if ((await ctx.attempts.failures(code)) >= maxStudentFailures) {
        throw new AppError(429, "LOGIN_LOCKED", STUDENT_LOCKED);
      }
      const fail = async (): Promise<never> => {
        const failures = await ctx.attempts.recordFailure(code);
        if (failures >= maxStudentFailures) throw new AppError(429, "LOGIN_LOCKED", STUDENT_LOCKED);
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
      if (typeof status?.publicKey !== "string" || status.publicKey.toLowerCase() !== card.publicKey) {
        throw new AppError(409, "CARD_MISMATCH", "Thẻ trên trình mô phỏng không khớp với thẻ đã cấp. Hãy liên hệ quản trị viên.");
      }
      await ctx.attempts.reset(code);
      if (card.status !== "ACTIVE") throw new AppError(403, "CARD_INACTIVE", "Thẻ đã bị vô hiệu hóa. Hãy liên hệ quản trị viên.");
      return { card, mustChangePin: status.mustChangePin === true };
    });
    startSession(req, res, ctx.sessions, {
      role: "STUDENT", studentCode: code, cardId: result.card.id, mustChangePin: result.mustChangePin, pin: ctx.pins.seal(pinValue),
    });
    res.json({ role: "STUDENT", studentCode: code, mustChangePin: result.mustChangePin });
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
