import { FormEvent, useState } from "react";
import { get, patch, post } from "../../api/client";
import { Device } from "../../api/types";
import { Feedback, PageHeading, StatusPill } from "../../components/Feedback";
import { useAction, useLoad } from "../../components/useLoad";
import { DEVICE_CODE } from "../../validation";

export function AdminDevices() {
  const devices = useLoad(() => get<Device[]>("/admin/devices"));
  const action = useAction();

  async function update(device: Device, changes: Partial<Pick<Device, "name" | "total" | "archived">>, success: string) {
    await action.run(() => patch(`/admin/devices/${device.id}`, changes), success);
    await devices.reload();
  }

  function editTotal(device: Device) {
    const value = window.prompt(`Tổng số "${device.name}" (đang cho mượn ${device.total - device.available})`, String(device.total));
    if (value === null) return;
    void update(device, { total: Number(value) }, "Đã cập nhật số lượng.");
  }

  function rename(device: Device) {
    const name = window.prompt("Tên thiết bị", device.name);
    if (name !== null) void update(device, { name }, "Đã đổi tên.");
  }

  return (
    <>
      <PageHeading eyebrow="QUẢN TRỊ" title="Thiết bị" />
      <AddDevice onAdded={() => void devices.reload()} />
      <Feedback message={action.message} />
      {devices.error && <p className="feedback error">{devices.error}</p>}
      <section className="panel table-wrap">
        <table>
          <thead><tr><th>Tên</th><th>Mã trên thẻ</th><th>Còn / tổng</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>
            {devices.data?.map((device) => (
              <tr key={device.id}>
                <td>{device.name}</td>
                <td className="mono">{device.cardCode}</td>
                <td>{device.available} / {device.total}</td>
                <td><StatusPill ok={!device.archived}>{device.archived ? "Ngừng cho mượn" : "Đang cho mượn"}</StatusPill></td>
                <td className="button-row">
                  <button className="button" onClick={() => rename(device)}>Đổi tên</button>
                  <button className="button" onClick={() => editTotal(device)}>Sửa số lượng</button>
                  <button className="button" onClick={() => void update(device, { archived: !device.archived },
                    device.archived ? "Đã mở lại cho mượn." : "Đã ngừng cho mượn (vẫn nhận trả).")}>
                    {device.archived ? "Mở lại" : "Ngừng cho mượn"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function AddDevice({ onAdded }: { onAdded(): void }) {
  const [cardCode, setCardCode] = useState("");
  const [name, setName] = useState("");
  const [total, setTotal] = useState("1");
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, message, run } = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = !DEVICE_CODE.test(cardCode) ? "Mã trên thẻ gồm đúng 4 ký tự A-Z hoặc 0-9, ví dụ CAM1."
      : !name.trim() ? "Nhập tên thiết bị." : !/^\d{1,5}$/.test(total) ? "Số lượng là số nguyên từ 0 đến 10000." : null;
    setProblem(issue);
    if (issue) return;
    const ok = await run(() => post("/admin/devices", { cardCode, name, total: Number(total) }), `Đã thêm ${name}.`);
    if (ok) {
      setCardCode(""); setName(""); setTotal("1");
      onAdded();
    }
  }

  return (
    <form className="panel add-form" onSubmit={submit} noValidate aria-label="Thêm thiết bị">
      <h2>Thêm thiết bị</h2>
      <div className="field-grid three">
        <label>Mã trên thẻ (4 ký tự)<input value={cardCode} maxLength={4} onChange={(e) => setCardCode(e.target.value.toUpperCase().trim())} /></label>
        <label>Tên<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
        <label>Số lượng<input value={total} inputMode="numeric" onChange={(e) => setTotal(e.target.value.replace(/\D/g, ""))} /></label>
      </div>
      {problem && <p className="feedback error">{problem}</p>}
      <button className="button primary" disabled={busy}>Thêm</button>
      <Feedback message={message} />
    </form>
  );
}
