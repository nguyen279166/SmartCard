import { timingSafeEqual } from "node:crypto";
import { Request, Response, Router } from "express";
import { AppContext } from "../app-context";
import { StudentSession } from "../auth/session-store";
import { endSession, studentOf } from "../auth/require-role";
import { AppError } from "../errors";
import { cardProfile, newPin as newPinValue, pin, positiveId } from "../http/validate";
import { performCardTransaction } from "../services/inventory-transaction-service";

/** Card answers that mean the held PIN no longer works: the session must end. */
const SESSION_ENDING = new Set(["PIN_INVALID", "PIN_BLOCKED", "NOT_AUTHORIZED"]);

export function studentRoutes(ctx: AppContext): Router {
  const router = Router();

  /** Student session whose card is still the active one; otherwise the session ends. */
  async function active(req: Request, res: Response, allowPinChange = false) {
    const session = studentOf(res, { allowPinChange });
    const card = await ctx.cards.get(session.cardId);
    if (!card || card.status !== "ACTIVE") {
      endSession(req, res, ctx.sessions);
      throw new AppError(403, "CARD_INACTIVE", "Thẻ đã bị vô hiệu hóa hoặc gỡ. Hãy liên hệ quản trị viên.");
    }
    return { session, card, pin: ctx.pins.open(session.pin) };
  }

  /**
   * Runs a card call. A rejected PIN also counts as a failed login, so the login lock keeps
   * matching the card's own try counter, and every session of this student ends.
   */
  async function onCard<T>(session: StudentSession, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof AppError && SESSION_ENDING.has(error.code)) {
        if (error.code === "PIN_INVALID") await ctx.attempts.recordFailure(session.studentCode);
        ctx.sessions.destroyWhere((other) => other.role === "STUDENT" && other.studentCode === session.studentCode);
        throw new AppError(401, error.code, error.code === "PIN_BLOCKED" ? error.message : "Phiên thẻ không còn hợp lệ. Hãy đăng nhập lại.");
      }
      throw error;
    }
  }

  /** Handler body under the student's lock: no two card operations of one student overlap. */
  function locked(handler: (req: Request, res: Response) => Promise<void>, allowPinChange = false) {
    return async (req: Request, res: Response) => {
      const code = studentOf(res, { allowPinChange }).studentCode;
      await ctx.studentLocks.run(code, () => handler(req, res));
    };
  }

  router.post("/pin", locked(async (req, res) => {
    const { session, pin: held } = await active(req, res, true);
    const currentPin = pin(req.body?.currentPin, "PIN hiện tại");
    const next = newPinValue(req.body?.newPin);
    // Checked here so a typo never reaches the card and costs one of its 3 tries.
    if (!timingSafeEqual(Buffer.from(currentPin), Buffer.from(held))) {
      throw new AppError(400, "WRONG_PIN", "PIN hiện tại không đúng.");
    }
    if (next === currentPin) throw new AppError(400, "SAME_PIN", "PIN mới phải khác PIN hiện tại.");
    await onCard(session, () => ctx.card.changePin(session.studentCode, currentPin, next));
    // Other sessions still hold the old PIN; using it would burn the card's tries.
    ctx.sessions.destroyWhere((other) => other.role === "STUDENT" && other.studentCode === session.studentCode && other !== session);
    session.pin = ctx.pins.seal(next);
    session.mustChangePin = false;
    res.json({ ok: true });
  }, true));

  router.get("/me", locked(async (req, res) => {
    const { session, card, pin: held } = await active(req, res);
    const status = await onCard(session, () => ctx.card.verify(session.studentCode, held));
    const profile = await onCard(session, () => ctx.card.profile(session.studentCode, held));
    const devices = await ctx.devices.list({ includeArchived: true });
    const ledger = (await ctx.transactions.openLoans(card.id)).map((loan) => loan.cardCode);
    res.json({
      studentCode: session.studentCode,
      fullName: card.studentName,
      card: { id: card.id, status: card.status, triesLeft: status.triesLeft, counter: status.counter },
      profile,
      holding: status.holding.map((code) => {
        const device = devices.find((d) => d.cardCode === code);
        return { cardCode: code, deviceId: device?.id ?? null, name: device?.name ?? code };
      }),
      // Card and ledger should agree; a difference comes from an interrupted borrow/return.
      reconcile: {
        onCardOnly: status.holding.filter((code) => !ledger.includes(code)),
        inLedgerOnly: ledger.filter((code) => !status.holding.includes(code)),
        cardCounterAhead: status.counter > card.counter,
      },
    });
  }));

  router.put("/profile", locked(async (req, res) => {
    const { session, pin: held } = await active(req, res);
    const profile = cardProfile(req.body);
    await onCard(session, () => ctx.card.updateProfile(session.studentCode, held, profile));
    res.json({ ok: true });
  }));

  for (const action of ["BORROW", "RETURN"] as const) {
    router.post(action === "BORROW" ? "/borrow" : "/return", locked(async (req, res) => {
      const { session, card, pin: held } = await active(req, res);
      const deviceId = positiveId(req.body?.deviceId, "Thiết bị");
      if (req.body?.quantity !== undefined && req.body.quantity !== 1) {
        throw new AppError(400, "INVALID_QUANTITY", "Mỗi lần chỉ mượn hoặc trả 1 thiết bị.");
      }
      const tx = await performCardTransaction(ctx.db, { cardId: card.id, deviceId, action }, ({ device }) =>
        onCard(session, () => action === "BORROW"
          ? ctx.card.borrow(session.studentCode, held, device.cardCode)
          : ctx.card.giveBack(session.studentCode, held, device.cardCode)));
      res.status(201).json(tx);
    }));
  }

  router.get("/transactions", async (req, res) => {
    const { session } = await active(req, res);
    res.json(await ctx.transactions.list({ studentCode: session.studentCode, page: req.query.page }));
  });

  return router;
}
