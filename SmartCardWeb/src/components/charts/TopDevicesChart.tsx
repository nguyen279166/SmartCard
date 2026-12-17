import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";
import { Stats } from "../../api/types";
import { AXIS, SERIES } from "./chart-theme";

/** Most borrowed devices: one series, horizontal bars with the value at the end of each bar. */
export function TopDevicesChart({ devices }: { devices: Stats["topDevices"] }) {
  if (devices.length === 0) return <p className="empty">Chưa có thiết bị nào được mượn.</p>;
  return (
    <div className="chart-box" role="img" aria-label={devices.map((d) => `${d.name}: ${d.borrows} lượt mượn`).join("; ")}>
      <ResponsiveContainer width="100%" height={devices.length * 44 + 16}>
        <BarChart data={devices} layout="vertical" margin={{ top: 4, right: 36, bottom: 4, left: 0 }} barCategoryGap={10}>
          <CartesianGrid horizontal={false} stroke={AXIS.grid} />
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={130} tickLine={false} axisLine={false}
            tick={{ fill: "#334155", fontSize: 13 }} />
          <Tooltip content={DeviceTooltip} cursor={{ fill: "rgb(37 125 224 / 0.06)" }} isAnimationActive={false} />
          <Bar dataKey="borrows" fill={SERIES.borrows} radius={[0, 4, 4, 0]} maxBarSize={18} isAnimationActive={false}>
            <LabelList dataKey="borrows" position="right" fill="#334155" fontSize={12} fontWeight={600} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function DeviceTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const device = payload[0].payload as Stats["topDevices"][number];
  return <div className="chart-tooltip"><strong>{device.name}</strong><span>{device.borrows} lượt mượn</span></div>;
}
