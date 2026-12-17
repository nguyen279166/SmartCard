import { Device } from "../../api/types";

/** Each device's stock as a bar: the filled part is on loan, the rest is still in the lab. */
export function DeviceStockList({ devices }: { devices: Device[] }) {
  const shown = devices.filter((device) => !device.archived)
    .map((device) => ({ ...device, onLoan: device.total - device.available }))
    .sort((a, b) => b.onLoan / Math.max(b.total, 1) - a.onLoan / Math.max(a.total, 1) || a.name.localeCompare(b.name, "vi"));
  if (shown.length === 0) return <p className="empty">Chưa có thiết bị nào.</p>;
  return (
    <ul className="stock-list" aria-label="Tồn kho thiết bị">
      {shown.map((device) => (
        <li key={device.id}>
          <div className="stock-row"><span>{device.name}</span><small>{device.onLoan} / {device.total} đang cho mượn</small></div>
          <div className="stock-track" aria-hidden="true">
            <span style={{ width: `${device.total ? (device.onLoan / device.total) * 100 : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
