const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const icons = {
  card: 'rect x="3" y="5" width="18" height="14" rx="3"|path d="M3 10h18M7 15h4"',
  grid: 'rect x="3" y="3" width="7" height="7" rx="1"|rect x="14" y="3" width="7" height="7" rx="1"|rect x="3" y="14" width="7" height="7" rx="1"|rect x="14" y="14" width="7" height="7" rx="1"',
  history: 'path d="M3 12a9 9 0 1 1 2.6 6.4M3 12V6m0 6h6m3-5v5l3 2"',
  database: 'ellipse cx="12" cy="5" rx="8" ry="3"|path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"',
  terminal: 'rect x="3" y="5" width="18" height="14" rx="2"|path d="m7 9 3 3-3 3m6 0h4"',
  refresh: 'path d="M20 8a8 8 0 0 0-13-3L4 8m0-4v4h4m-4 8a8 8 0 0 0 13 3l3-3m0 4v-4h-4"',
  lock: 'rect x="5" y="10" width="14" height="11" rx="2"|path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"',
  box: 'path d="m3 7 9-4 9 4v10l-9 4-9-4zm0 0 9 4 9-4m-9 4v10"',
  layers: 'path d="m12 3 9 5-9 5-9-5zm-9 9 9 5 9-5M3 16l9 5 9-5"',
  hand: 'path d="M4 14V9a2 2 0 0 1 4 0v2-6a2 2 0 0 1 4 0v6-4a2 2 0 0 1 4 0v5-2a2 2 0 0 1 4 0v5a7 7 0 0 1-7 7h-1c-4 0-6-4-8-8Z"',
  arrows: 'path d="M3 7h17m-4-4 4 4-4 4m5 6H4m4-4-4 4 4 4"',
  user: 'circle cx="12" cy="8" r="4"|path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"',
};
for (const node of $$("[data-icon]")) {
  // Only static icon definitions are parsed as markup; all API values use text nodes.
  const shapes = icons[node.dataset.icon].split("|").map((shape) => "<" + shape + "/>").join("");
  node.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + shapes + '</svg>';
}

const state = { view: "", devices: null, profile: null, busy: false, dbTable: "devices", dbPage: 1, dbQuery: "" };
const profileFields = { name: "#profile-name", dateOfBirth: "#profile-dob", address: "#profile-address", insuranceNumber: "#profile-insurance" };
const bytes = new TextEncoder();
const localDate = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "medium" });
let profileTimer;
let dashboardEpoch = 0;
let historyEpoch = 0;
let dbEpoch = 0;
let transactions = [];

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
async function request(url, method = "GET", payload) {
  let response;
  try {
    response = await fetch(url, { method, headers: payload === undefined ? undefined : { "Content-Type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  } catch { throw new Error("Không kết nối được backend. Hãy kiểm tra server rồi thử lại."); }
  if (response.status === 204) return;
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const error = new Error(body?.message || "Backend trả về phản hồi không hợp lệ (HTTP " + response.status + ")");
    error.status = response.status;
    throw error;
  }
  return body;
}
function feedback(id, text = "", type = "") {
  const node = $(id);
  node.textContent = text;
  node.className = "feedback " + type;
  node.hidden = !text;
}
function fmtDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : localDate.format(date);
}
function isSigned(row) { return row.signatureValid === true || row.signatureValid === 1; }
function empty(text) { return el("p", text, "empty"); }
function setProfile(profile, replaceFields = false) {
  const previous = state.profile;
  state.profile = profile?.authenticated ? profile : null;
  const current = state.profile;
  if (replaceFields || !current || !previous) {
    for (const [field, selector] of Object.entries(profileFields)) $(selector).value = current?.personal?.[field] ?? "";
    updateByteCounts();
  }
  clearTimeout(profileTimer);
  if (current?.expiresAt) {
    profileTimer = setTimeout(() => {
      setProfile(null);
      feedback("#access-message", "Phiên đã hết hạn. Hãy mở khóa lại.");
    }, Math.max(0, current.expiresAt - Date.now()));
  }
  if (!current) {
    $("#pin-change-form").reset();
    feedback("#profile-message");
    feedback("#pin-message");
  }
  $("#card-state").textContent = current ? "Đã mở khóa" : "Đang khóa";
  $("#card-state").classList.toggle("good", Boolean(current));
  $("#card-name").textContent = current?.ownerName || current?.personal?.name || (current ? "Chưa có hồ sơ" : "—");
  $("#card-id").textContent = current ? current.cardId + " · " + (current.ownerId ?? current.userId) + (current.simulatorPort ? " · Cổng " + current.simulatorPort : "") : "Chưa đọc thẻ";
  $("#card-counter").textContent = current?.transactionCounter ?? "—";
  $("#access-title").textContent = current ? "Thẻ đã mở khóa" : "Mở khóa thẻ";
  $("#access-description").textContent = current ? "Có thể xem hồ sơ và thực hiện mượn trả." : "Xác thực PIN để mở hồ sơ và thực hiện mượn trả.";
  const assigned = accountState?.card;
  $("#pin-form").hidden = Boolean(current) || assigned?.isActive !== 1;
  $("#assigned-slot").textContent = assigned ? assigned.cardId + (assigned.simulatorPort ? " · Cổng " + assigned.simulatorPort : "") : "";
  $("#card-unavailable").hidden = Boolean(current) || assigned?.isActive === 1;
  $("#card-unavailable").textContent = assigned ? "Thẻ chưa được kích hoạt hoặc đã bị vô hiệu hóa." : "Bạn chưa được cấp thẻ. Hãy liên hệ admin.";
  $("#access-open").hidden = !current;
  $("#profile-open").hidden = !current;
  $("#profile-locked").hidden = Boolean(current);
  $("#metric-held").textContent = current?.holding?.length ?? "—";
  const held = (current?.holding ?? []).map((id) => el("span", id, "pill"));
  $("#holding").replaceChildren(...(held.length ? held : [el("span", current ? "Không giữ thiết bị nào." : "Mở khóa thẻ để xem.", "hint")]));
  updateActions();
}
function updateActions() {
  const device = state.devices?.find((item) => item.id === $("#device").value);
  const held = state.profile?.holding?.includes(device?.id);
  const ready = Boolean(device && state.profile && !state.busy);
  $("#borrow").disabled = !ready || held || device.availableQuantity <= 0;
  $("#return").disabled = !ready || !held || device.availableQuantity >= device.totalQuantity;
  $("#device").disabled = !state.devices?.length || state.busy;
  $("#device-hint").textContent = !device ? "Chưa chọn được thiết bị." :
    "Còn " + device.availableQuantity + "/" + device.totalQuantity + " trong kho. " +
    (!state.profile ? "Mở khóa thẻ để mượn hoặc trả." : held ? "Thẻ đang giữ thiết bị này." : "Thẻ chưa giữ thiết bị này.");
  $$("#pin-form input, #pin-form select, #pin-form button, #logout, #profile-open input, #profile-open button, #refresh-dashboard").forEach((input) => { input.disabled = state.busy; });
}
function renderDevices(devices, error) {
  const selected = $("#device").value;
  state.devices = devices;
  $("#metric-devices").textContent = devices?.length ?? "—";
  $("#metric-available").textContent = devices?.reduce((sum, item) => sum + item.availableQuantity, 0) ?? "—";
  const options = (devices ?? []).map((device) => new Option(device.name + " · " + device.id, device.id));
  $("#device").replaceChildren(...(options.length ? options : [new Option(error ? "Không tải được thiết bị" : "Không có thiết bị", "")]));
  if (options.some((option) => option.value === selected)) $("#device").value = selected;
  const cards = (devices ?? []).map((device) => {
    const item = el("div", undefined, "device");
    const name = el("div");
    name.append(el("strong", device.name), el("small", device.id, "mono"));
    const progress = el("progress");
    progress.max = Math.max(1, device.totalQuantity);
    progress.value = device.availableQuantity;
    progress.setAttribute("aria-label", "Tồn kho " + device.name);
    item.append(name, el("span", device.availableQuantity + " / " + device.totalQuantity, device.availableQuantity > 0 ? "stock" : "stock none"), progress);
    return item;
  });
  $("#devices").replaceChildren(...(cards.length ? cards : [empty(error || "Chưa có thiết bị trong SQLite.")]));
  updateActions();
}
async function loadHealth() {
  try {
    await request("/health");
    $("#health").dataset.state = "online";
    $("#health-text").textContent = "Backend đang chạy";
  } catch {
    $("#health").dataset.state = "offline";
    $("#health-text").textContent = "Mất kết nối backend";
  }
}
let slotsRequest;
function loadSimulatorSlots() {
  if (!slotsRequest) slotsRequest = request("/api/card/slots").then((ports) => {
    for (const id of ["#enroll-slot"]) {
      const select = $(id);
      const previous = select.value;
      select.replaceChildren(...ports.map((port) => new Option("Cổng " + port, String(port))));
      if (ports.includes(Number(previous))) select.value = previous;
    }
  }).catch((error) => { slotsRequest = undefined; throw error; });
  return slotsRequest;
}

async function loadDashboard() {
  if (state.busy) return;
  const epoch = ++dashboardEpoch;
  await refreshAccount().catch((error) => feedback("#access-message", error.message, "error"));
  if (accountState?.account?.role !== "USER") { route(); return; }
  if (epoch !== dashboardEpoch) return;
  setProfile(state.profile);
  $("#devices").setAttribute("aria-busy", "true");
  await Promise.all([
    request("/api/devices").then((data) => {
      if (epoch === dashboardEpoch) renderDevices(data);
    }, (error) => {
      if (epoch === dashboardEpoch) renderDevices(null, error.message);
    }).finally(() => { if (epoch === dashboardEpoch) $("#devices").removeAttribute("aria-busy"); }),
    request("/api/card/profile").then((profile) => {
      if (epoch === dashboardEpoch && !state.busy) setProfile(profile);
    }, (error) => {
      if (epoch !== dashboardEpoch || state.busy) return;
      if (error.status !== 409) setProfile(null);
      feedback("#access-message", error.message, "error");
    }),
  ]);
}
async function cardAction(id, pending, operation) {
  if (state.busy) return;
  state.busy = true;
  updateActions();
  feedback(id, pending, "pending");
  try {
    const message = await operation();
    feedback(id, message);
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      setProfile(null);
      if (id !== "#access-message") feedback("#access-message", error.message, "error");
    }
    feedback(id, error.message, "error");
  } finally {
    state.busy = false;
    updateActions();
  }
}
function updateByteCounts() {
  for (const counter of $$("[data-bytes]")) {
    const input = counter.parentElement.querySelector("input");
    const size = bytes.encode(input.value.trim().normalize("NFC")).length;
    const over = size > Number(counter.dataset.bytes);
    counter.textContent = size + " / " + counter.dataset.bytes + " byte UTF-8";
    input.setCustomValidity(over ? "Giá trị vượt giới hạn byte trên thẻ." : "");
    input.setAttribute("aria-invalid", String(over));
  }
}
$("#pin-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const pin = $("#pin").value;
  $("#pin").value = "";
  cardAction("#access-message", "Đang xác thực với thẻ…", async () => {
    const result = await request("/api/card/verify-pin", "POST", { pin });
    setProfile(result.profile, true);
    return "Xác thực PIN thành công.";
  }).then(() => (state.profile ? $("#logout") : $("#pin")).focus());
});
$("#logout").addEventListener("click", () => cardAction("#access-message", "Đang khóa thẻ…", async () => {
  await request("/api/card/logout", "POST");
  setProfile(null);
  feedback("#work-message");
  return "Đã khóa thẻ.";
}).then(() => { if (!state.profile) $("#pin").focus(); }));
$("#pin-change-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const newPin = $("#new-pin").value;
  if (newPin !== $("#confirm-pin").value) {
    feedback("#pin-message", "Hai PIN mới không khớp.", "error");
    $("#confirm-pin").focus();
    return;
  }
  event.target.reset();
  cardAction("#pin-message", "Đang đổi PIN…", async () => {
    const result = await request("/api/card/change-pin", "POST", { newPin });
    setProfile(null);
    feedback("#access-message", result.message);
    return "";
  }).then(() => { if (!state.profile) $("#pin").focus(); });
});
$("#profile-form").addEventListener("input", updateByteCounts);
$("#profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = Object.fromEntries(Object.entries(profileFields).map(([field, selector]) => [field, $(selector).value]));
  cardAction("#profile-message", "Đang lưu hồ sơ trên thẻ…", async () => {
    const result = await request("/api/card/profile", "PUT", data);
    setProfile(result.profile, true);
    return "Đã lưu hồ sơ trên thẻ.";
  });
});
$("#device").addEventListener("change", () => { feedback("#work-message"); updateActions(); });
for (const [action, label] of [["borrow", "Mượn"], ["return", "Trả"]]) {
  $("#" + action).addEventListener("click", () => {
    const device = state.devices?.find((item) => item.id === $("#device").value);
    if (!device) return;
    cardAction("#work-message", "Đang gửi lệnh tới thẻ…", async () => {
      const result = await request("/api/" + action, "POST", { deviceId: device.id, quantity: 1 });
      setProfile(result.card);
      const message = label + " " + device.name + " thành công. Counter: " + result.transaction.counter + ". Chữ ký hợp lệ.";
      ++dashboardEpoch;
      try { renderDevices(await request("/api/devices")); }
      catch { renderDevices(null, "Không tải lại được tồn kho."); return message + " Chọn Làm mới để tải lại kho."; }
      finally { $("#devices").removeAttribute("aria-busy"); }
      return message;
    });
  });
}

function table(headers, rows) {
  const result = el("table");
  const head = result.createTHead().insertRow();
  for (const header of headers) {
    const cell = el("th");
    cell.scope = "col";
    cell.append(header);
    head.append(cell);
  }
  const body = result.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().append(value);
  }
  return result;
}
function showDetail(title, content) {
  $("#detail-title").textContent = title;
  $("#detail-content").replaceChildren(content);
  $("#detail-dialog").showModal();
}
function transactionDetail(row) {
  const entries = {
    "Mã giao dịch": row.id, "Thẻ": row.cardId, "Người dùng trên thẻ": row.userId, "Mã người được cấp": row.ownerId,
    "Thao tác": row.action === "BORROW" ? "Mượn" : "Trả", "Thiết bị": row.deviceId,
    "Mã trên thẻ": row.cardEquipmentId, "Số lượng": row.quantity, "Thời gian": fmtDate(row.timestamp),
    "Counter": row.counter, "Chữ ký": isSigned(row) ? "Hợp lệ" : "Không xác minh được",
    "Payload": row.payload, "Chữ ký (Base64)": row.signature, "Nguồn": row.source,
  };
  const list = el("dl");
  for (const [key, value] of Object.entries(entries)) list.append(el("dt", key), el("dd", value ?? "—"));
  showDetail("Chi tiết giao dịch", list);
}
function renderHistory() {
  const query = $("#history-search").value.trim().toLowerCase();
  const action = $("#history-action").value;
  const rows = transactions.filter((row) => (!action || row.action === action) &&
    [row.deviceId, row.cardId, row.userId, row.ownerId, row.id].some((value) => String(value ?? "").toLowerCase().includes(query)));
  $("#history-status").textContent = rows.length + " / " + transactions.length + " giao dịch";
  $("#transactions").replaceChildren(rows.length ? table(["Thời gian", "Thao tác", "Thiết bị", "Số lượng", "Counter", "Chữ ký", "Chi tiết"], rows.map((row) => {
    const detail = el("button", "Xem", "button");
    detail.setAttribute("aria-label", "Xem giao dịch " + row.id);
    detail.addEventListener("click", () => transactionDetail(row));
    return [fmtDate(row.timestamp), el("span", row.action === "BORROW" ? "Mượn" : "Trả", "pill"), row.deviceId, String(row.quantity), String(row.counter),
      el("span", isSigned(row) ? "Hợp lệ" : "Không hợp lệ", "pill " + (isSigned(row) ? "good" : "bad")), detail];
  })) : empty(transactions.length ? "Không tìm thấy giao dịch phù hợp." : "Chưa có giao dịch được ghi nhận."));
}
async function loadHistory() {
  const epoch = ++historyEpoch;
  $("#history-status").textContent = "Đang tải lịch sử…";
  $("#refresh-history").disabled = true;
  try {
    const rows = await request("/api/transactions?recent=1");
    if (epoch !== historyEpoch) return;
    transactions = rows;
    renderHistory();
  } catch (error) {
    if (epoch !== historyEpoch) return;
    transactions = [];
    $("#history-status").textContent = "Không tải được lịch sử";
    $("#transactions").replaceChildren(empty(error.message));
  } finally { if (epoch === historyEpoch) $("#refresh-history").disabled = false; }
}

function rawCell(column, value) {
  if (value === null || value === undefined) return el("span", "NULL", "null");
  if (typeof value !== "string") return typeof value === "object" ? JSON.stringify(value) : String(value);
  if (value.length < 36 && !value.includes("\n")) return value;
  const button = el("button", value, "cell-button");
  button.addEventListener("click", () => showDetail(column, el("pre", value)));
  return button;
}
function renderDb(data) {
  const totalPages = Math.max(1, Math.ceil(data.count / data.pageSize));
  state.dbPage = data.page;
  const headers = data.columns.map((column) => {
    const label = el("span", column.name, "mono");
    label.append(el("small", (column.type || "—") + (column.primaryKey ? " · PK" : "")));
    return label;
  });
  $("#db-status").textContent = data.name + " · " + data.count + " dòng" + (state.dbQuery ? " phù hợp" : "") + " · " + data.columns.length + " cột";
  $("#db-data").replaceChildren(table(headers, data.rows.map((row) => data.columns.map((column) => rawCell(column.name, row[column.name])))));
  if (!data.rows.length) $("#db-data").append(empty(state.dbQuery ? "Không có dòng khớp bộ lọc." : "Bảng chưa có dữ liệu."));
  $("#db-pagination").hidden = !data.count;
  $("#db-page-label").textContent = "Trang " + data.page + " / " + totalPages;
  $("#db-prev").disabled = data.page <= 1;
  $("#db-next").disabled = data.page >= totalPages;
}
async function loadDb() {
  const epoch = ++dbEpoch;
  const name = state.dbTable;
  const params = new URLSearchParams({ q: state.dbQuery, page: state.dbPage });
  $("#db-status").textContent = "Đang tải bảng " + name + "…";
  $("#db-pagination").hidden = true;
  $("#db-data").replaceChildren();
  try {
    const [overview, data] = await Promise.all([request("/api/db"), request("/api/db/" + name + "?" + params)]);
    if (epoch !== dbEpoch) return;
    $("#db-file").textContent = overview.filename;
    $("#db-tables").replaceChildren(...overview.tables.map((table) => {
      const link = el("a", table.name + " · " + table.count, "button mono");
      link.href = "#sqlite/" + table.name;
      if (table.name === name) link.setAttribute("aria-current", "page");
      return link;
    }));
    renderDb(data);
  } catch (error) {
    if (epoch !== dbEpoch) return;
    $("#db-status").textContent = "Không tải được SQLite";
    $("#db-data").replaceChildren(empty(error.message));
  }
}
let registryEpoch = 0;
let adminBusy = false;
let passwordUser;
function passwordButton(user) {
  const button = el("button", user.hasPassword ? "Đặt lại mật khẩu" : "Đặt mật khẩu", "button");
  button.addEventListener("click", () => {
    passwordUser = user.id;
    $("#password-form").reset();
    $("#password-user").textContent = user.id;
    feedback("#password-message");
    $("#password-dialog").showModal();
  });
  return button;
}
$("#password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  const password = $("#user-password").value;
  $("#user-password").value = "";
  submit.disabled = true;
  try {
    const result = await request("/api/cards/users/" + encodeURIComponent(passwordUser) + "/password", "PUT", { password });
    $("#password-dialog").close();
    feedback("#cards-message", result.message);
    await loadRegistry();
  } catch (error) { feedback("#password-message", error.message, "error"); }
  finally { submit.disabled = false; }
});
function renderUsers(users) {
  const picker = $("#owner-id");
  const selected = picker.value;
  const available = users.filter((user) => user.cardCount === 0);
  picker.replaceChildren(new Option(available.length ? "Chọn người dùng" : "Không có người nào chờ cấp thẻ", ""), ...available.map((user) => new Option(user.id + " · " + (user.name || "Chưa có họ tên"), user.id)));
  if (available.some((user) => user.id === selected)) picker.value = selected;
  $("#issue-card").disabled = !available.length;
  $("#users-data").replaceChildren(users.length ? table(["Mã người dùng", "Họ tên", "Trạng thái", "Tài khoản"], users.map((user) => [
    el("span", user.id, "mono"), user.name || "—", el("span", user.cardCount > 1 ? "Nhiều thẻ cũ · cần xử lý" : user.cardCount === 1 ? "Đã cấp thẻ" : "Chờ cấp thẻ", "pill"), passwordButton(user),
  ])) : empty("Chưa có người dùng đăng ký."));
}
$("#user-register").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  feedback("#registration-message", "Đang gửi đăng ký…", "pending");
  try {
    const result = await request("/api/users/register", "POST", { id: $("#register-id").value, name: $("#register-name").value, password: $("#register-password").value });
    event.target.reset();
    feedback("#registration-message", result.message);
  } catch (error) { feedback("#registration-message", error.message, "error"); }
  finally { submit.disabled = false; }
});
function renderRegistry(cards) {
  $("#cards-status").textContent = cards.filter((card) => !card.deletedAt).length + " thẻ đăng ký · " + cards.filter((card) => card.isActive === 1 && !card.deletedAt).length + " đang hoạt động";
  $("#cards-data").replaceChildren(cards.length ? table(["Mã thẻ", "Người được cấp", "Trạng thái", "Khe lúc đăng ký", "Counter", "Thao tác"], cards.map((card) => {
    const active = card.isActive === 1 && !card.deletedAt;
    const status = card.deletedAt ? "Đã gỡ" : active ? "Đã kích hoạt" : "Chưa kích hoạt";
    const actions = el("div", undefined, "button-row");
    const endpoint = "/api/cards/" + encodeURIComponent(card.cardId);
    const toggle = el("button", card.deletedAt ? "Khôi phục" : active ? "Vô hiệu hóa" : "Kích hoạt", "button");
    toggle.addEventListener("click", () => runAdmin("Đang cập nhật trạng thái…", async () => {
      const result = await request(endpoint, "PATCH", card.deletedAt ? { restore: true } : { isActive: !active });
      if (!card.deletedAt && active && state.profile?.cardId === card.cardId) setProfile(null);
      return result.message;
    }));
    actions.append(toggle);
    if (!card.deletedAt) {
      const remove = el("button", "Gỡ thẻ", "button danger");
      remove.addEventListener("click", () => {
        if (!window.confirm("Gỡ thẻ " + card.cardId + "? Thẻ sẽ mất quyền sử dụng; lịch sử giao dịch vẫn được giữ.")) return;
        runAdmin("Đang gỡ thẻ…", async () => {
          let result;
          try { result = await request(endpoint, "DELETE"); }
          catch (error) {
            if (error.status !== 409) throw error;
            if (!window.confirm(error.message + " Gỡ thẻ dù còn thiết bị chưa trả?")) return "";
            result = await request(endpoint, "DELETE", { confirmOutstanding: true });
          }
          if (state.profile?.cardId === card.cardId) setProfile(null);
          return result.message;
        });
      });
      actions.append(remove);
    }
    const owner = el("div", card.ownerName || "Chưa gán họ tên");
    owner.append(el("small", card.ownerId, "block mono"));
    return [el("span", card.cardId, "mono"), owner, el("span", status, "pill" + (active ? " good" : card.deletedAt ? " bad" : "")), String(card.simulatorPort ?? "—"), String(card.counter), actions];
  })) : empty("Chưa có thẻ được đăng ký."));
}
async function loadRegistry() {
  const epoch = ++registryEpoch;
  try {
    const [cards, users] = await Promise.all([request("/api/cards"), request("/api/cards/users"), loadSimulatorSlots()]);
    if (epoch === registryEpoch) { renderRegistry(cards); renderUsers(users); }
  } catch (error) {
    if (epoch !== registryEpoch) return;
    if (error.status === 401 || error.status === 403) { await refreshAccount().catch(() => {}); if (accountState?.account?.role !== "ADMIN") route(); }
    feedback("#cards-message", error.message, "error");
  }
}
async function runAdmin(pending, action) {
  if (adminBusy) return;
  adminBusy = true;
  $("#view-the").setAttribute("aria-busy", "true");
  const controls = $$("#view-the button, #view-the input, #view-the select");
  controls.forEach((control) => { control.disabled = true; });
  feedback("#cards-message", pending, "pending");
  try {
    const message = await action();
    feedback("#cards-message", message);
    await loadRegistry();
  } catch (error) {
    feedback("#cards-message", error.message, "error");
    if (error.status === 401) await loadRegistry();
  } finally {
    adminBusy = false;
    controls.forEach((control) => { control.disabled = control.id === "issue-card" && $("#owner-id").options.length <= 1; });
    $("#view-the").removeAttribute("aria-busy");
  }
}
$("#card-register").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = { ownerId: $("#owner-id").value, pin: $("#enroll-pin").value, simulatorPort: Number($("#enroll-slot").value) };
  $("#enroll-pin").value = "";
  runAdmin("Đang đọc thẻ trên simulator…", async () => {
    const result = await request("/api/cards", "POST", data);
    event.target.reset();
    return result.message;
  });
});
$("#refresh-cards").addEventListener("click", () => { feedback("#cards-message"); loadRegistry(); });

let accountState;
let accountTimer;
function applyAccount(data) {
  const previous = accountState?.account;
  accountState = data;
  clearTimeout(accountTimer);
  if (previous?.role !== data.account?.role || previous?.userId !== data.account?.userId) {
    ++dashboardEpoch;
    ++historyEpoch;
    ++dbEpoch;
    ++registryEpoch;
    setProfile(null);
    transactions = [];
    for (const id of ["#transactions", "#db-data", "#db-tables", "#users-data", "#cards-data"]) $(id).replaceChildren();
    for (const id of ["#access-message", "#work-message", "#cards-message"]) feedback(id);
    for (const id of ["#detail-dialog", "#password-dialog"]) if ($(id).open) $(id).close();
  }
  const account = data.account;
  $("#account-role").hidden = !account;
  $("#account-role").textContent = account?.role === "ADMIN" ? "Quản trị viên" : account ? "Người dùng · " + account.userId : "";
  $("#account-logout").hidden = !account;
  $("#history-description").textContent = account?.role === "ADMIN" ? "100 giao dịch gần nhất của hệ thống. Xem toàn bộ trong mục SQLite." : "100 giao dịch gần nhất của bạn.";
  updateLoginRole();
  if (account && data.expiresAt) accountTimer = setTimeout(() => {
    applyAccount({ account: null, adminConfigured: data.adminConfigured });
    route();
    feedback("#login-message", "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.");
  }, Math.max(0, data.expiresAt - Date.now()));
}
function updateLoginRole() {
  const admin = $("#login-role").value === "ADMIN";
  $("#login-user-field").hidden = admin;
  $("#login-id").required = !admin;
  $("#admin-setup").hidden = !(admin && accountState?.adminConfigured === false);
}
async function refreshAccount() {
  applyAccount(await request("/api/auth/me"));
}
function screenForRole() {
  switch (accountState?.account?.role) {
    case "ADMIN": return ["the", "lich-su", "sqlite"];
    case "USER": return ["tong-quan", "lich-su"];
    default: return ["dang-nhap", "dang-ky"];
  }
}
$("#login-role").addEventListener("change", updateLoginRole);
$("#account-login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  const admin = $("#login-role").value === "ADMIN";
  const password = $("#login-password").value;
  $("#login-password").value = "";
  submit.disabled = true;
  feedback("#login-message", "Đang đăng nhập…", "pending");
  try {
    await request(admin ? "/api/cards/login" : "/api/users/login", "POST", admin ? { password } : { id: $("#login-id").value, password });
    await refreshAccount();
    feedback("#login-message");
    route();
  } catch (error) { feedback("#login-message", error.message, "error"); }
  finally { submit.disabled = false; }
});
$("#account-logout").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request("/api/auth/logout", "POST");
    applyAccount({ account: null, adminConfigured: accountState?.adminConfigured });
    route();
    feedback("#login-message", "Đã đăng xuất.");
  } catch (error) { $("#account-message").textContent = error.message; }
  finally { button.disabled = false; }
});

function route() {
  const [hash, tableName] = location.hash.slice(1).split("/");
  const views = { "dang-nhap": "Đăng nhập", "tong-quan": "Tổng quan", "dang-ky": "Đăng ký", the: "Quản lý thẻ", "lich-su": "Giao dịch", sqlite: "SQLite" };
  if (hash === "workspace") return;
  const allowed = screenForRole();
  const view = allowed.includes(hash) ? hash : allowed[0];
  const changed = state.view !== view;
  state.view = view;
  $("#breadcrumb").textContent = views[view];
  for (const id of Object.keys(views)) $("#view-" + id).hidden = id !== view;
  for (const link of $$("[data-view]")) {
    link.hidden = !allowed.includes(link.dataset.view);
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (changed) window.scrollTo(0, 0);
  if (view === "tong-quan") loadDashboard();
  if (view === "the") loadRegistry();
  if (view === "lich-su") loadHistory();
  if (view === "sqlite") {
    const selected = ["devices", "cards", "transactions", "users"].includes(tableName) ? tableName : "devices";
    if (selected !== state.dbTable) {
      state.dbQuery = $("#db-search").value = "";
      state.dbPage = 1;
    }
    state.dbTable = selected;
    loadDb();
  }
}
$("#db-search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  state.dbQuery = $("#db-search").value.trim();
  state.dbPage = 1;
  loadDb();
});
$("#clear-db-search").addEventListener("click", () => { $("#db-search").value = ""; $("#db-search-form").requestSubmit(); });
$("#db-prev").addEventListener("click", () => { --state.dbPage; loadDb(); });
$("#db-next").addEventListener("click", () => { ++state.dbPage; loadDb(); });
$("#refresh-db").addEventListener("click", loadDb);
$("#history-search").addEventListener("input", renderHistory);
$("#history-action").addEventListener("change", renderHistory);
$("#refresh-history").addEventListener("click", loadHistory);
$("#refresh-dashboard").addEventListener("click", () => { feedback("#access-message"); loadDashboard(); loadHealth(); });
$("#health").addEventListener("click", loadHealth);
window.addEventListener("hashchange", route);
refreshAccount().catch((error) => feedback("#login-message", error.message, "error")).finally(route);
loadHealth();
