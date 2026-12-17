import { get, post } from "../../api/client";
import { Device, Transaction } from "../../api/types";
import { Feedback, PageHeading, StatusPill } from "../../components/Feedback";
import { useAction, useLoad } from "../../components/useLoad";
import { ReconcileWarning, useStudentMe } from "./StudentOverview";

export function StudentBorrowReturn() {
  const devices = useLoad(() => get<Device[]>("/devices"));
  const me = useStudentMe();
  const action = useAction();
  const holding = new Set(me.data?.holding.map((item) => item.cardCode) ?? []);

  async function act(device: Device, kind: "borrow" | "return") {
    const tx = await action.run(() => post<Transaction & { signatureValid: boolean }>(`/student/${kind}`, { deviceId: device.id, quantity: 1 }));
    if (tx) {
      action.setMessage({ kind: "ok", text: `${kind === "borrow" ? "Đã mượn" : "Đã trả"} ${device.name}. Thẻ đã ký giao dịch số ${tx.counter}${tx.signatureValid ? ", chữ ký hợp lệ" : ""}.` });
    }
    await Promise.all([devices.reload(), me.reload()]);
  }

  return (
    <>
      <PageHeading eyebrow="THIẾT BỊ" title="Mượn / trả" />
      <p className="hint">Mỗi lần mượn hoặc trả, thẻ ghi lại và ký số giao dịch; máy chủ chỉ chấp nhận khi chữ ký đúng là của thẻ bạn.</p>
      {me.data && <ReconcileWarning reconcile={me.data.reconcile} />}
      <Feedback message={action.message} />
      {(devices.error || me.error) && <p className="feedback error">{devices.error ?? me.error}</p>}
      <section className="panel table-wrap">
        <table>
          <thead><tr><th>Thiết bị</th><th>Còn trong kho</th><th>Của bạn</th><th>Thao tác</th></tr></thead>
          <tbody>
            {devices.data?.map((device) => {
              const mine = holding.has(device.cardCode);
              return (
                <tr key={device.id}>
                  <td>{device.name} <small className="mono">({device.cardCode})</small></td>
                  <td>{device.available} / {device.total}</td>
                  <td>{mine ? <StatusPill ok>Đang mượn</StatusPill> : "—"}</td>
                  <td>
                    {mine
                      ? <button className="button" disabled={action.busy} onClick={() => void act(device, "return")}>Trả</button>
                      : <button className="button primary" disabled={action.busy || device.available < 1} onClick={() => void act(device, "borrow")}>
                          {device.available < 1 ? "Hết" : "Mượn 1"}
                        </button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
