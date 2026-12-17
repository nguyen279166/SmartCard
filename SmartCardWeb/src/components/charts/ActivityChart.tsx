import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";
import { ActivityDay } from "../../api/types";
import { AXIS, longDate, SERIES, shortDate } from "./chart-theme";

const LINES = [
  { key: "borrows", label: "Lượt mượn", color: SERIES.borrows },
  { key: "returns", label: "Lượt trả", color: SERIES.returns },
] as const;

/** Borrows and returns per day: two lines on one axis, a crosshair tooltip and a table view. */
export function ActivityChart({ daily }: { daily: ActivityDay[] }) {
  const empty = daily.every((day) => day.borrows === 0 && day.returns === 0);
  return (
    <>
      <ul className="chart-legend" aria-hidden="true">
        {LINES.map((line) => <li key={line.key}><i style={{ background: line.color }} />{line.label}</li>)}
      </ul>
      {empty ? <p className="empty">Chưa có giao dịch nào trong {daily.length} ngày qua.</p> : (
        <div className="chart-box" role="img" aria-label="Biểu đồ đường lượt mượn và lượt trả theo ngày; số liệu ở bảng bên dưới">
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={daily} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
              <defs>
                {LINES.map((line) => (
                  <linearGradient key={line.key} id={`fill-${line.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={line.color} stopOpacity={0.16} />
                    <stop offset="100%" stopColor={line.color} stopOpacity={0} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid vertical={false} stroke={AXIS.grid} />
              <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: AXIS.tick, fontSize: 12 }} tickLine={false}
                axisLine={{ stroke: AXIS.grid }} minTickGap={16} tickMargin={8} />
              <YAxis allowDecimals={false} tick={{ fill: AXIS.tick, fontSize: 12 }} tickLine={false} axisLine={false} width={40} />
              <Tooltip content={ActivityTooltip} cursor={{ stroke: AXIS.cursor, strokeWidth: 1 }} isAnimationActive={false} />
              {LINES.map((line) => (
                <Area key={line.key} type="monotone" dataKey={line.key} name={line.label} stroke={line.color} strokeWidth={2}
                  fill={`url(#fill-${line.key})`} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff" }} isAnimationActive={false} />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      <details className="chart-table">
        <summary>Xem số liệu dạng bảng</summary>
        <table aria-label="Mượn và trả theo ngày">
          <thead><tr><th>Ngày</th><th>Lượt mượn</th><th>Lượt trả</th></tr></thead>
          <tbody>
            {daily.map((day) => <tr key={day.date}><td>{shortDate(day.date)}</td><td>{day.borrows}</td><td>{day.returns}</td></tr>)}
          </tbody>
        </table>
      </details>
    </>
  );
}

function ActivityTooltip({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{longDate(String(label))}</strong>
      {LINES.map((line) => {
        const item = payload.find((entry) => entry.dataKey === line.key);
        return <span key={line.key}><i style={{ background: line.color }} />{line.label}<b>{item?.value ?? 0}</b></span>;
      })}
    </div>
  );
}
