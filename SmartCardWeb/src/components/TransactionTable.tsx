import { Transaction } from "../api/types";
import { formatDateTime } from "../validation";
import { StatusPill } from "./Feedback";

/** Transactions with the card's signature check; `showStudent` adds the student column for admins. */
export function TransactionTable({ items, showStudent }: { items: Transaction[]; showStudent: boolean }) {
  if (items.length === 0) return <p className="empty">Chưa có giao dịch.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Thời gian</th>{showStudent && <th>Sinh viên</th>}<th>Thao tác</th><th>Thiết bị</th><th>Bộ đếm</th><th>Chữ ký thẻ</th>
          </tr>
        </thead>
        <tbody>
          {items.map((tx) => (
            <tr key={tx.id}>
              <td>{formatDateTime(tx.createdAt)}</td>
              {showStudent && <td><span className="mono">{tx.studentCode}</span><small className="block">{tx.studentName}</small></td>}
              <td>{tx.action === "BORROW" ? "Mượn" : "Trả"}</td>
              <td>{tx.deviceName} <small className="mono">({tx.cardCode})</small></td>
              <td>{tx.counter}</td>
              <td><StatusPill ok={tx.signatureValid}>{tx.signatureValid ? "Hợp lệ" : "Không hợp lệ"}</StatusPill></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
