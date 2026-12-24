"use client";

/** What the client's funds were worth at each month's end, against what they had put in. */
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartMount } from "@/components/dashboards/ChartMount";
import { CHART, CHART_INK, TOOLTIP_STYLE } from "@/lib/dashboard/chart-palette";
import { formatDate, formatMoney } from "@/lib/format";
import type { HistoryPoint } from "@/lib/client-portal/portfolio-core";

/** "₹13.5 L": a plain space would break the label over two lines. */
const axisMoney = (v: number) => formatMoney(v, { decimals: 1 }).replace(" Lakh", "\u00a0L").replace(" Cr", "\u00a0Cr");

export function ValueChart({ points }: { points: HistoryPoint[] }) {
  return (
    <div className="relative">
      <ChartMount className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={CHART_INK.grid} strokeDasharray="3 4" vertical={false} />
            <XAxis dataKey="on" tickFormatter={(d: string) => formatDate(d, "dayMonth").split(" ")[1]} tick={{ fontSize: 12, fill: CHART_INK.tick }} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis width={60} tick={{ fontSize: 12, fill: CHART_INK.tick }} tickLine={false} axisLine={false} tickFormatter={axisMoney} />
            <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={(d) => formatDate(String(d))} formatter={(v, name) => [formatMoney(Number(v)), String(name)]} />
            <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} formatter={(v) => <span style={{ color: CHART_INK.tick }}>{v}</span>} />
            <Area dataKey="value" name="Value" type="monotone" stroke={CHART.navy} strokeWidth={2} fill={CHART.navy} fillOpacity={0.08} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            <Line dataKey="invested" name="Invested" type="monotone" stroke={CHART.slate} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartMount>
      {/* The class goes on a div: a table keeps its full width under sr-only and would widen a phone page. */}
      <div className="sr-only">
        <table>
          <caption>Value and what you invested, month by month</caption>
          <thead><tr><th>Date</th><th>Value</th><th>Invested</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.on}><td>{formatDate(p.on)}</td><td>{formatMoney(p.value)}</td><td>{formatMoney(p.invested)}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
