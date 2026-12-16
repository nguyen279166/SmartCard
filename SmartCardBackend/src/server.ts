import "dotenv/config";
import express, { Request, Response } from "express";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { CardSimulatorClient } from "./cardSimulatorClient";
import { Database, UserAlreadyHasCard } from "./database";
import { TransactionAction } from "./types";

const app = express();
const simulatorPorts = [...new Set((process.env.CARD_SIMULATOR_PORTS ?? "9025,9026").split(",").map((value) => value.trim()))].map((value) => {
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535) throw new Error("CARD_SIMULATOR_PORTS phải là danh sách cổng hợp lệ, ví dụ 9025,9026");
  return Number(value);
});
let card = new CardSimulatorClient(simulatorPorts[0]);
const database = new Database();
const port = Number(process.env.PORT ?? 3456);
const cookie = "lab_card_session";
const adminPassword = process.env.CARD_ADMIN_PASSWORD;
const adminConfigured = Boolean(adminPassword && adminPassword.length >= 12);
const sessionMs = 15 * 60_000;
let session: { token: string; timer: NodeJS.Timeout; expiresAt: number; cardId: string; accountToken: string } | undefined;
let cardBusy = false;

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

app.disable("x-powered-by");
app.use((req, res, next) => {
  const host = req.get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) {
    res.status(403).json({ message: "Chỉ hỗ trợ truy cập từ máy này" });
    return;
  }
  const origin = req.get("origin");
  if (origin && origin !== `http://${host}`) {
    res.status(403).json({ message: "Không cho phép truy cập khác nguồn" });
    return;
  }
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "16kb" }));
app.use(express.static(path.join(__dirname, "../public")));

function endSession() {
  if (session) clearTimeout(session.timer);
  session = undefined;
  card.logout();
}
function startSession(req: Request, res: Response, cardId: string) {
  if (session) clearTimeout(session.timer);
  const token = randomBytes(32).toString("hex");
  const expiresAt = currentAccount(req)!.expiresAt;
  const ttl = Math.max(0, expiresAt - Date.now());
  const timer = setTimeout(() => { if (!cardBusy) endSession(); else session = undefined; }, ttl);
  timer.unref();
  session = { token, timer, expiresAt, cardId, accountToken: cookieValue(req, accountCookie)! };
  res.cookie(cookie, token, { ...authOptions, maxAge: ttl });
}
function hasCookie(req: Request, name: string, token: string) {
  return req.get("cookie")?.split(/;\s*/).includes(`${name}=${token}`);
}
function hasSession(req: Request) {
  return Boolean(session && session.expiresAt > Date.now() && currentAccount(req)?.account.role === "USER" &&
    cookieValue(req, accountCookie) === session.accountToken && hasCookie(req, cookie, session.token));
}
type Account = { role: "ADMIN" } | { role: "USER"; userId: string; name: string | null };
const accountCookie = "lab_account_session";
const accounts = new Map<string, { account: Account; expiresAt: number }>();
const authOptions = { httpOnly: true, sameSite: "strict" as const, path: "/api" };
function cookieValue(req: Request, name: string) {
  return req.get("cookie")?.split(/;\s*/).find((entry) => entry.startsWith(name + "="))?.slice(name.length + 1);
}
function currentAccount(req: Request) {
  const entry = accounts.get(cookieValue(req, accountCookie) ?? "");
  return entry && entry.expiresAt > Date.now() ? entry : undefined;
}
function clearAccount(req: Request) {
  const token = cookieValue(req, accountCookie);
  if (token) accounts.delete(token);
  if (session?.accountToken === token && session) endSession();
}
function startAccount(req: Request, res: Response, account: Account) {
  clearAccount(req);
  const now = Date.now();
  for (const [token, entry] of accounts) if (entry.expiresAt <= now) accounts.delete(token);
  const token = randomBytes(32).toString("hex");
  const expiresAt = now + sessionMs;
  accounts.set(token, { account, expiresAt });
  res.cookie(accountCookie, token, { ...authOptions, maxAge: sessionMs });
  res.clearCookie(cookie, authOptions);
  return { account, expiresAt };
}
function isAdmin(req: Request) { return currentAccount(req)?.account.role === "ADMIN"; }
function requireAdmin(req: Request) {
  if (!isAdmin(req)) throw new ApiError(currentAccount(req) ? 403 : 401, "Hãy đăng nhập bằng quyền quản trị.");
}
function requireUser(req: Request) {
  const account = currentAccount(req)?.account;
  if (!account || account.role !== "USER") throw new ApiError(account ? 403 : 401, "Hãy đăng nhập bằng tài khoản người dùng.");
  return account;
}
function hash(value: string) { return createHash("sha256").update(value).digest(); }
function keyId(key: string) { return key.trim().replace(/\s+/g, " ").toUpperCase(); }
function requireActive(registered: ReturnType<Database["cardRegistration"]>) {
  if (!registered) throw new ApiError(403, "Thẻ chưa được cấp. Hãy đăng ký và liên hệ admin để được cấp thẻ.");
  if (registered.deletedAt) throw new ApiError(403, "Thẻ đã bị gỡ khỏi hệ thống.");
  if (registered.isActive !== 1) throw new ApiError(403, "Thẻ chưa kích hoạt hoặc đã bị vô hiệu hóa.");
  if (database.hasOtherCurrentCard(registered.ownerId, registered.cardId)) {
    throw new ApiError(403, "Người dùng có nhiều thẻ cũ. Admin cần gỡ thẻ dư trước khi sử dụng.");
  }
  return registered;
}
function requireSession(req: Request) {
  requireUser(req);
  if (!hasSession(req)) throw new ApiError(401, "Cần xác thực PIN để mở khóa thẻ");
}
function simulatorPort(value: unknown): number {
  const selected = value === undefined ? simulatorPorts[0] : value;
  if (typeof selected !== "number" || !simulatorPorts.includes(selected)) throw new ApiError(400, "Khe mô phỏng không được cấu hình.");
  return selected;
}
function pinValue(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}$/.test(value)) throw new ApiError(400, "PIN phải có đúng 4 chữ số");
  return value;
}

async function cardRequest(res: Response, run: () => Promise<unknown>) {
  if (cardBusy) return res.status(409).json({ message: "Thẻ đang xử lý yêu cầu khác. Vui lòng thử lại." });
  cardBusy = true;
  try { return await run(); }
  catch (error) {
    return res.status(error instanceof ApiError ? error.status : error instanceof UserAlreadyHasCard ? 409 : 502).json({
      message: error instanceof Error ? error.message : "Không thực hiện được thao tác trên thẻ",
    });
  } finally {
    cardBusy = false;
    if (!session) card.logout();
  }
}
async function readSessionProfile(req: Request) {
  requireSession(req);
  try {
    const profile = await card.profile();
    if (!profile.authenticated || !hasSession(req)) throw new Error("Phiên thẻ đã hết hạn. Hãy mở khóa lại.");
    const registered = requireActive(database.cardByKey(keyId(profile.publicKey)));
    if (registered.ownerId !== requireUser(req).userId) throw new ApiError(403, "Thẻ không thuộc tài khoản này.");
    if (registered.cardId !== session!.cardId || registered.userId !== profile.userId) {
      throw new ApiError(403, "Thẻ đang kết nối không khớp với phiên đã mở. Hãy xác thực lại.");
    }
    return { ...profile, cardId: registered.cardId, ownerId: registered.ownerId, ownerName: registered.ownerName, simulatorPort: card.simulatorPort, expiresAt: session!.expiresAt };
  } catch (error) {
    endSession();
    if (error instanceof ApiError) throw error;
    throw new ApiError(401, error instanceof Error ? error.message : "Cần xác thực lại thẻ");
  }
}

app.get("/health", (_req, res) => res.json({ ok: true, mode: "ECLIPSE_SIMULATOR" }));
app.get("/api/card/slots", (_req, res) => res.json(simulatorPorts));
app.get("/api/devices", (_req, res) => res.json(database.devices()));
app.get("/api/transactions", (req, res) => {
  const account = currentAccount(req)?.account;
  if (!account) return res.status(401).json({ message: "Hãy đăng nhập để xem giao dịch." });
  return res.json(database.transactions(req.query.recent === "1" ? 100 : -1, account.role === "USER" ? account.userId : undefined));
});
app.use("/api/db", (req, res, next) => {
  if (!isAdmin(req)) return res.status(currentAccount(req) ? 403 : 401).json({ message: "Chỉ admin được xem SQLite." });
  next();
});
app.get("/api/db", (_req, res) => res.json(database.sqliteOverview(true)));
app.get("/api/db/:table", (req, res) => {
  const { q = "", page = "1" } = req.query;
  if (typeof q !== "string" || q.length > 120 || typeof page !== "string" || !/^[1-9]\d{0,7}$/.test(page)) {
    return res.status(400).json({ message: "Tham số tìm kiếm hoặc số trang không hợp lệ" });
  }
  const result = database.sqliteRows(req.params.table, q.trim(), Number(page));
  return result ? res.json(result) : res.status(404).json({ message: "Không tìm thấy bảng SQLite" });
});

app.get("/api/auth/me", (req, res) => {
  const entry = currentAccount(req);
  return res.json({ account: entry?.account ?? null, expiresAt: entry?.expiresAt, adminConfigured,
    card: entry?.account.role === "USER" ? database.cardForOwner(entry.account.userId) : null });
});
let loginBlockedUntil = 0;
app.post("/api/cards/login", (req, res) => {
  if (!adminConfigured) return res.status(503).json({ message: "Chưa cấu hình CARD_ADMIN_PASSWORD (tối thiểu 12 ký tự) trong .env." });
  if (cardBusy) return res.status(409).json({ message: "Thẻ đang xử lý. Hãy thử lại." });
  if (Date.now() < loginBlockedUntil) return res.status(429).json({ message: "Vui lòng đợi một chút trước khi thử lại." });
  const submitted = req.body?.password;
  if (typeof submitted !== "string" || !timingSafeEqual(hash(submitted), hash(adminPassword!))) {
    loginBlockedUntil = Date.now() + 1000;
    return res.status(401).json({ message: "Mật khẩu quản trị không đúng." });
  }
  return res.json(startAccount(req, res, { role: "ADMIN" }));
});
app.post("/api/auth/logout", (req, res) => cardRequest(res, async () => {
  clearAccount(req);
  res.clearCookie(accountCookie, authOptions);
  res.clearCookie(cookie, authOptions);
  return res.status(204).end();
}));
app.get("/api/cards", (req, res) => {
  requireAdmin(req);
  return res.json(database.cards());
});

function ownerCode(value: unknown) {
  const id = textField(value, "Mã người dùng", 40);
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new ApiError(400, "Mã người dùng chỉ chứa chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.");
  return id.toUpperCase();
}
const deriveKey = promisify(scrypt);
const dummyHash = "00000000000000000000000000000000:" + "00".repeat(64);
let passwordJobs = 0;
async function passwordKey(password: string, salt: string) {
  if (passwordJobs >= 4) throw new ApiError(429, "Hệ thống đang xử lý nhiều yêu cầu. Vui lòng thử lại.");
  passwordJobs++;
  try { return await deriveKey(password, salt, 64) as Buffer; }
  finally { passwordJobs--; }
}
function accountPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || Buffer.byteLength(value) > 128) {
    throw new ApiError(400, "Mật khẩu tài khoản cần ít nhất 12 ký tự và không quá 128 byte.");
  }
  return value;
}
async function makePassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await passwordKey(password, salt)).toString("hex");
}
app.post("/api/users/register", async (req, res) => {
  try {
    const id = ownerCode(req.body?.id);
    const name = textField(req.body?.name, "Họ tên", 120);
    if (!database.createUser(id, name, await makePassword(accountPassword(req.body?.password)))) throw new ApiError(409, "Mã người dùng đã có. Hãy liên hệ quản trị nếu cần cấp lại thẻ.");
    return res.status(201).json({ message: "Đã gửi đăng ký. Admin sẽ cấp và kích hoạt thẻ trước khi bạn có thể sử dụng." });
  } catch (error) {
    if (error instanceof ApiError) return res.status(error.status).json({ message: error.message });
    throw error;
  }
});
let userLoginBlockedUntil = 0;
app.post("/api/users/login", async (req, res) => {
  try {
    if (Date.now() < userLoginBlockedUntil) throw new ApiError(429, "Vui lòng đợi một chút trước khi thử lại.");
    const id = ownerCode(req.body?.id);
    const password = accountPassword(req.body?.password);
    const stored = database.userPassword(id);
    const [salt, expected] = (stored ?? dummyHash).split(":");
    if (!timingSafeEqual(await passwordKey(password, salt), Buffer.from(expected, "hex")) || !stored || stored !== database.userPassword(id)) {
      userLoginBlockedUntil = Date.now() + 750;
      throw new ApiError(401, "Mã người dùng hoặc mật khẩu không đúng. Tài khoản cũ cần admin đặt mật khẩu lần đầu.");
    }
    if (cardBusy) throw new ApiError(409, "Thẻ đang xử lý. Hãy thử lại.");
    const user = database.user(id)!;
    return res.json(startAccount(req, res, { role: "USER", userId: user.id, name: user.name }));
  } catch (error) {
    if (error instanceof ApiError) return res.status(error.status).json({ message: error.message });
    throw error;
  }
});
app.put("/api/cards/users/:id/password", (req, res) => cardRequest(res, async () => {
  requireAdmin(req);
  const id = ownerCode(req.params.id);
  if (!database.user(id)) throw new ApiError(404, "Không tìm thấy người dùng.");
  const passwordHash = await makePassword(accountPassword(req.body?.password));
  requireAdmin(req);
  database.setUserPassword(id, passwordHash);
  for (const [token, entry] of accounts) {
    if (entry.account.role === "USER" && entry.account.userId.toUpperCase() === id) {
      accounts.delete(token);
      if (session?.accountToken === token) endSession();
    }
  }
  return res.json({ message: "Đã đặt mật khẩu. Các phiên đăng nhập cũ của người dùng đã bị khóa." });
}));
app.get("/api/cards/users", (req, res) => {
  requireAdmin(req);
  return res.json(database.users());
});
app.post("/api/cards", (req, res) => cardRequest(res, async () => {
  requireAdmin(req);
  const owner = database.user(ownerCode(req.body?.ownerId));
  if (!owner) throw new ApiError(404, "Người dùng chưa đăng ký.");
  if (database.hasCurrentCard(owner.id)) throw new UserAlreadyHasCard();
  const pin = pinValue(req.body?.pin);
  const probe = new CardSimulatorClient(simulatorPort(req.body?.simulatorPort));
  try {
    const profile = await probe.verifyPin(pin).catch((error: unknown) => {
      if (error instanceof Error && error.message.startsWith("PIN sai")) throw new ApiError(400, error.message);
      throw error;
    });
    requireAdmin(req);
    if (!profile.publicKey) throw new Error("Không đọc được public key từ thẻ");
    const publicKey = keyId(profile.publicKey);
    const existing = database.cardByKey(publicKey);
    if (existing) {
      if (existing.deletedAt) throw new ApiError(409, "Thẻ đã gỡ. Hãy khôi phục từ danh sách thay vì đăng ký lại.");
      throw new ApiError(409, "Thẻ này đã được cấp. Không thể dùng cùng thẻ cho người khác.");
    }
    if (profile.holding.length) throw new ApiError(409, "Thẻ mới đang giữ thiết bị. Hãy trả thiết bị và đối chiếu tồn kho trước khi đăng ký.");
    const cardId = "CARD-" + randomBytes(6).toString("hex").toUpperCase();
    database.registerCard(cardId, profile.userId, publicKey, profile.transactionCounter, owner.id, probe.simulatorPort);
    return res.status(201).json({ message: "Đã cấp thẻ. Bấm Kích hoạt để cho phép sử dụng." });
  } finally { probe.logout(); }
}));
app.patch("/api/cards/:id", (req, res) => cardRequest(res, async () => {
  requireAdmin(req);
  const registered = database.cardRegistration(req.params.id);
  if (!registered) throw new ApiError(404, "Không tìm thấy thẻ.");
  if (req.body?.restore === true && registered.deletedAt) {
    database.restoreCard(registered.cardId);
    return res.json({ message: "Đã khôi phục thẻ ở trạng thái chưa kích hoạt." });
  }
  if (registered.deletedAt) throw new ApiError(409, "Hãy khôi phục thẻ trước khi đổi trạng thái.");
  const isActive = req.body?.isActive;
  if (typeof isActive !== "boolean") throw new ApiError(400, "Trạng thái kích hoạt không hợp lệ.");
  database.setCardActive(registered.cardId, isActive);
  if (!isActive && session?.cardId === registered.cardId) endSession();
  return res.json({ message: isActive ? "Đã kích hoạt thẻ." : "Đã vô hiệu hóa thẻ." });
}));
app.delete("/api/cards/:id", (req, res) => cardRequest(res, async () => {
  requireAdmin(req);
  const registered = database.cardRegistration(req.params.id);
  if (!registered || registered.deletedAt) throw new ApiError(404, "Không tìm thấy thẻ đang đăng ký.");
  if (database.hasOutstandingLoans(registered.cardId) && req.body?.confirmOutstanding !== true) {
    throw new ApiError(409, "Lịch sử còn thiết bị chưa trả. Gỡ thẻ không hoàn kho; bạn sẽ cần đối chiếu tồn kho hoặc khôi phục thẻ để trả.");
  }
  database.removeCard(registered.cardId);
  if (session?.cardId === registered.cardId) endSession();
  return res.json({ message: "Đã gỡ thẻ. Lịch sử giao dịch vẫn được giữ." });
}));

app.get("/api/card/profile", (req, res) => {
  requireUser(req);
  if (!hasSession(req)) return res.json({ authenticated: false });
  return cardRequest(res, async () => res.json(await readSessionProfile(req)));
});
app.post("/api/card/verify-pin", (req, res) => cardRequest(res, async () => {
  const pin = pinValue(req.body?.pin);
  const owner = requireUser(req);
  const assigned = database.cardForOwner(owner.userId);
  requireActive(assigned ? database.cardRegistration(String(assigned.cardId)) : undefined);
  const assignedPort = assigned?.simulatorPort ?? simulatorPorts[0];
  const selected = simulatorPort(req.body?.simulatorPort ?? assignedPort);
  if (selected !== assignedPort) throw new ApiError(403, "Chọn khe đã cấp cho tài khoản này.");
  endSession();
  card = new CardSimulatorClient(selected);
  let profile;
  try { profile = await card.verifyPin(pin); }
  catch (error) {
    if (error instanceof Error && error.message.startsWith("PIN sai")) throw new ApiError(401, error.message);
    throw error;
  }
  if (!profile.publicKey) throw new Error("Không đọc được public key từ thẻ");
  const registered = requireActive(database.cardByKey(keyId(profile.publicKey)));
  if (registered.userId !== profile.userId) throw new ApiError(403, "Mã người dùng trên thẻ không khớp đăng ký.");
  if (requireUser(req).userId !== registered.ownerId || registered.cardId !== assigned?.cardId) throw new ApiError(403, "Thẻ không thuộc tài khoản này.");
  startSession(req, res, registered.cardId);
  return res.json({ success: true, profile: { ...profile, cardId: registered.cardId, ownerId: registered.ownerId, ownerName: registered.ownerName, simulatorPort: card.simulatorPort, expiresAt: session!.expiresAt } });
}));
app.post("/api/card/logout", (req, res) => cardRequest(res, async () => {
  requireUser(req);
  if (hasSession(req)) endSession();
  res.clearCookie(cookie, { path: "/api" });
  return res.status(204).end();
}));
app.post("/api/card/change-pin", (req, res) => cardRequest(res, async () => {
  requireSession(req);
  const pin = pinValue(req.body?.newPin);
  await readSessionProfile(req);
  try { await card.changePin(pin); }
  catch (error) {
    endSession();
    throw new ApiError(401, error instanceof Error ? error.message : "Cần xác thực lại thẻ");
  }
  endSession();
  res.clearCookie(cookie, { path: "/api" });
  return res.json({ success: true, message: "Đổi PIN thành công. Hãy mở khóa bằng PIN mới." });
}));

function textField(value: unknown, label: string, maxBytes: number): string {
  const trimmed = typeof value === "string" ? value.trim().normalize("NFC") : "";
  if (!trimmed || Buffer.byteLength(trimmed) > maxBytes || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new ApiError(400, `${label}: bắt buộc, tối đa ${maxBytes} byte UTF-8`);
  }
  return trimmed;
}
app.put("/api/card/profile", (req, res) => cardRequest(res, async () => {
  requireSession(req);
  const body = req.body ?? {};
  const name = textField(body.name, "Họ tên", 32);
  const dateOfBirth = textField(body.dateOfBirth, "Ngày sinh", 10);
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateOfBirth);
  const date = parts ? new Date(`${parts[3]}-${parts[2]}-${parts[1]}T00:00:00Z`) : undefined;
  if (!date || !parts || Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(parts[1])) {
    throw new ApiError(400, "Ngày sinh không hợp lệ (dd/mm/yyyy)");
  }
  const address = textField(body.address, "Địa chỉ", 48);
  const insuranceNumber = textField(body.insuranceNumber, "Mã thẻ / bảo hiểm", 16);
  const before = await readSessionProfile(req);
  const photo = typeof body.photo === "string" ? body.photo : before.personal?.photo;
  if (photo && (!/^[A-Za-z0-9+/]+={0,2}$/.test(photo) || Buffer.from(photo, "base64").length > 48)) {
    throw new ApiError(400, "Dữ liệu thumbnail trên thẻ không hợp lệ hoặc vượt 48 byte");
  }
  await card.updateProfile({ name, dateOfBirth, address, insuranceNumber, photo });
  return res.json({ success: true, profile: { ...before, encrypted: true, personal: { name, dateOfBirth, address, insuranceNumber, photo } } });
}));

app.post("/api/borrow", (req, res) => handleTransaction(req, res, "BORROW"));
app.post("/api/return", (req, res) => handleTransaction(req, res, "RETURN"));
function handleTransaction(req: Request, res: Response, action: TransactionAction) {
  return cardRequest(res, async () => {
    requireSession(req);
    const { deviceId, quantity = 1 } = req.body ?? {};
    if (quantity !== 1) throw new ApiError(400, "Applet chỉ hỗ trợ 1 thiết bị mỗi giao dịch");
    const device = typeof deviceId === "string" ? database.device(deviceId) : undefined;
    if (!device) throw new ApiError(404, "Không tìm thấy thiết bị");
    if (action === "BORROW" && device.availableQuantity <= 0) throw new ApiError(409, "Thiết bị đã hết trong kho");
    if (action === "RETURN" && device.availableQuantity >= device.totalQuantity) throw new ApiError(409, "Kho đã đầy; hãy kiểm tra dữ liệu SQLite trước khi trả");

    const before = await readSessionProfile(req);
    const registered = database.cardRegistration(before.cardId);
    if (!registered || keyId(registered.publicKey) !== keyId(before.publicKey)) {
      endSession();
      throw new ApiError(401, "Khóa thẻ đã thay đổi. Hãy xác thực lại PIN trước khi giao dịch.");
    }
    if (before.transactionCounter !== registered.counter) {
      throw new ApiError(409, `Counter thẻ (${before.transactionCounter}) khác SQLite (${registered.counter}). Chưa gửi lệnh mượn/trả. Hãy đối chiếu lịch sử và trạng thái thẻ.`);
    }
    const held = before.holding.includes(device.id);
    if (action === "BORROW" && held) throw new ApiError(409, "Thẻ đang giữ thiết bị này");
    if (action === "RETURN" && !held) throw new ApiError(409, "Thẻ không giữ thiết bị này");

    const transaction = await card.transact(action, device.id, quantity);
    if (!transaction.signatureValid || keyId(card.publicKey()) !== keyId(registered.publicKey) || transaction.counter !== registered.counter + 1) {
      throw new ApiError(409, "Không xác minh được giao dịch với khóa và counter trong SQLite. Hãy đối chiếu trạng thái thẻ trước khi thử lại.");
    }
    const recorded = { ...transaction, cardId: registered.cardId, ownerId: registered.ownerId };
    try { database.recordTransaction(recorded); }
    catch (error) {
      console.error("[SMARTCARD] Could not commit transaction", error);
      throw new ApiError(500, "Thẻ đã xử lý lệnh nhưng SQLite chưa ghi nhận. Hãy đối chiếu trước khi thử lại.");
    }
    return res.status(201).json({ transaction: recorded, signatureValid: true, card: {
      ...before, transactionCounter: transaction.counter, holding: transaction.holding,
    } });
  });
}

app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
  if (error instanceof ApiError) return res.status(error.status).json({ message: error.message });
  const status = (error as { status?: number }).status;
  if (status === 400 || status === 413) return res.status(status).json({ message: "Dữ liệu gửi lên không hợp lệ hoặc quá lớn" });
  console.error(error);
  return res.status(500).json({ message: "Backend không xử lý được yêu cầu" });
});
const server = app.listen(port, "localhost", () => {
  const address = server.address();
  console.log(`Smart Card backend listening at http://localhost:${typeof address === "object" && address ? address.port : port}`);
});
