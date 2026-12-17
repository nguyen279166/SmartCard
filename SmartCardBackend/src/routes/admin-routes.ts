import { Router } from "express";
import { AppContext } from "../app-context";
import { requireAdmin } from "../auth/require-role";
import { AppError } from "../errors";
import { positiveId } from "../http/validate";
import { studentCode } from "../repositories/students-repository";

const STATS_WINDOWS = [7, 14, 30];

export function adminRoutes(ctx: AppContext): Router {
  const router = Router();
  router.use(requireAdmin());

  router.get("/overview", async (_req, res) => {
    const devices = await ctx.devices.list({ includeArchived: true });
    res.json({
      students: await ctx.students.count(),
      cards: await ctx.cards.countByStatus(),
      devicesOnLoan: devices.reduce((sum, device) => sum + device.total - device.available, 0),
      stockMismatches: await ctx.transactions.stockMismatches(),
      // Codes whose login is stopped to protect the card's last PIN try; "unblock" clears them.
      lockedLogins: await ctx.attempts.locked(ctx.config.studentLock.maxFailures),
      cardService: await ctx.card.healthy(),
    });
  });

  router.get("/stats", async (req, res) => {
    const days = req.query.days === undefined ? 14 : Number(req.query.days);
    if (!STATS_WINDOWS.includes(days)) throw new AppError(400, "INVALID_DAYS", "Chỉ xem được 7, 14 hoặc 30 ngày.");
    res.json({ days, ...(await ctx.transactions.activity(days)) });
  });

  router.get("/students", async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    res.json(await ctx.students.list({ search, page: req.query.page }));
  });

  router.post("/students", async (req, res) => {
    const code = studentCode(req.body?.code);
    await ctx.students.create(code, req.body?.fullName);
    res.status(201).json(await ctx.students.get(code));
  });

  router.patch("/students/:code", async (req, res) => {
    const code = studentCode(req.params.code);
    await ctx.students.rename(code, req.body?.fullName);
    res.json(await ctx.students.get(code));
  });

  router.post("/students/:code/card", async (req, res) => {
    const issued = await ctx.cardAdmin.issue(studentCode(req.params.code));
    res.status(201).json(issued);
  });

  router.get("/cards", async (_req, res) => {
    const [cards, mails] = await Promise.all([ctx.cards.list(), ctx.mailOutbox.latestByCard()]);
    res.json(cards.map((card) => ({ ...card, mail: mails.get(card.id) ?? null })));
  });

  router.patch("/cards/:id", async (req, res) => {
    const status = req.body?.status;
    if (status !== "ACTIVE" && status !== "DISABLED") {
      throw new AppError(400, "INVALID_STATUS", "Trạng thái chỉ có thể là ACTIVE hoặc DISABLED.");
    }
    await ctx.cards.setStatus(req.params.id, status);
    if (status === "DISABLED") {
      ctx.sessions.destroyWhere((session) => session.role === "STUDENT" && session.cardId === req.params.id);
    }
    res.json(await ctx.cards.get(req.params.id));
  });

  router.delete("/cards/:id", async (req, res) => {
    await ctx.cardAdmin.remove(req.params.id);
    ctx.sessions.destroyWhere((session) => session.role === "STUDENT" && session.cardId === req.params.id);
    res.json({ ok: true });
  });

  router.post("/cards/:id/unblock", async (req, res) => {
    const result = await ctx.cardAdmin.unblock(req.params.id);
    ctx.sessions.destroyWhere((session) => session.role === "STUDENT" && session.cardId === req.params.id);
    res.json(result);
  });

  router.get("/devices", async (_req, res) => {
    res.json(await ctx.devices.list({ includeArchived: true }));
  });

  router.post("/devices", async (req, res) => {
    const id = await ctx.devices.create({ cardCode: req.body?.cardCode, name: req.body?.name, total: req.body?.total });
    res.status(201).json(await ctx.devices.get(id));
  });

  router.patch("/devices/:id", async (req, res) => {
    const id = positiveId(req.params.id, "Thiết bị");
    res.json(await ctx.devices.update(id, { name: req.body?.name, total: req.body?.total, archived: req.body?.archived }));
  });

  router.get("/transactions", async (req, res) => {
    const student = typeof req.query.student === "string" && req.query.student ? studentCode(req.query.student) : undefined;
    const device = typeof req.query.device === "string" && req.query.device ? positiveId(req.query.device, "Thiết bị") : undefined;
    res.json(await ctx.transactions.list({ studentCode: student, deviceId: device, page: req.query.page }));
  });

  return router;
}
