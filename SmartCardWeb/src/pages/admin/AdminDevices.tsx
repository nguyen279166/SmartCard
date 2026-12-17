import { FormEvent, useState } from "react";
import { get, patch, post } from "../../api/client";
import { Device } from "../../api/types";
import { Feedback, PageHeading, StatusPill } from "../../components/Feedback";
import { useUi } from "../../components/ui/ui-provider";
import { useAction, useLoad } from "../../components/useLoad";
import { DEVICE_CODE } from "../../validation";

export function AdminDevices() {
  const devices = useLoad(() => get<Device[]>("/admin/devices"));
  const action = useAction();
  const ui = useUi();

  async function update(device: Device, changes: Partial<Pick<Device, "name" | "total" | "archived">>, success: string) {
    await action.run(() => patch(`/admin/devices/${device.id}`, changes), success);
    await devices.reload();
  }

  async function editTotal(device: Device) {
    const lent = device.total - device.available;
    const value = await ui.prompt({
      title: `Sửa số lượng ${device.name}`,
      description: `Đang cho mượn ${lent}. Tổng số không được nhỏ hơn số đang cho mượn.`,
      label: "Tổng số",
      defaultValue: String(device.total),
      inputMode: "numeric",
      validate: (raw) => {
        const total = Number(raw.trim());
        if (!/^\d+$/.test(raw.trim()) || total > 10000) return "Nhập một số nguyên từ 0 đến 10000.";
        return total < lent ? `Đang cho mượn ${lent}, tổng số phải ít nhất ${lent}.` : null;
      },
    });
    if (value !== null) await update(device, { total: Number(value.trim()) }, "Đã cập nhật số lượng.");
  }

  async function rename(device: Device) {
    const name = await ui.prompt({
      title: "Đổi tên thiết bị",
      label: "Tên thiết bị",
      defaultValue: device.name,
      validate: (value) => (value.trim() ? (value.trim().length > 100 ? "Tên tối đa 100 ký tự." : null) : "Tên không được để trống."),
    });
    if (name !== null) await update(device, { name: name.trim() }, "Đã đổi tên.");
  }

  async function toggleArchived(device: Device) {
    if (!device.archived) {
      const ok = await ui.confirm({
        title: `Ngừng cho mượn ${device.name}?`,
        description: "Sinh viên không mượn thêm được thiết bị này. Ai đang giữ vẫn trả lại bình thường.",
        confirmLabel: "Ngừng cho mượn",
        tone: "warning",
      });
      if (!ok) return;
    }
    await update(device, { archived: !device.archived }, device.archived ? "Đã mở lại cho mượn." : "Đã ngừng cho mượn (vẫn nhận trả).");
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
                  <button className="button" onClick={() => void rename(device)}>Đổi tên</button>
                  <button className="button" onClick={() => void editTotal(device)}>Sửa số lượng</button>
                  <button className="button" onClick={() => void toggleArchived(device)}>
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
