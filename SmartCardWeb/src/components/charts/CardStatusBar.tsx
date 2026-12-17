import { CardStatus } from "../../api/types";
import { STATUS } from "./chart-theme";

const PARTS: { status: CardStatus; label: string; color: string }[] = [
  { status: "ACTIVE", label: "Đang hoạt động", color: STATUS.good },
  { status: "DISABLED", label: "Đã vô hiệu hóa", color: STATUS.warning },
  { status: "REMOVED", label: "Đã gỡ", color: STATUS.neutral },
];

/** Cards by status as one segmented bar; every segment is named with its count below it. */
export function CardStatusBar({ cards }: { cards: Record<CardStatus, number> }) {
  const total = PARTS.reduce((sum, part) => sum + cards[part.status], 0);
  return (
    <>
      <div className="segment-bar" aria-hidden="true">
        {total === 0 ? <span className="segment-empty" /> : PARTS.filter((part) => cards[part.status] > 0).map((part) => (
          <span key={part.status} style={{ flexGrow: cards[part.status], background: part.color }}
            title={`${part.label}: ${cards[part.status]}`} />
        ))}
      </div>
      <ul className="segment-legend" aria-label="Trạng thái thẻ">
        {PARTS.map((part) => (
          <li key={part.status}><i style={{ background: part.color }} /><span>{part.label}</span><strong>{cards[part.status]}</strong></li>
        ))}
      </ul>
    </>
  );
}
