"use client";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart } from "recharts";

export interface Datum {
  label: string;
  value: number;
  sub?: string;
  highlight?: boolean;
}

const axis = { stroke: "var(--faint)", fontSize: 11, tickLine: false, axisLine: false } as const;

function TooltipBox({ active, payload, fmt }: { active?: boolean; payload?: { payload: Datum }[]; fmt: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="card px-3 py-2 text-xs">
      <div className="text-muted">{d.sub ?? d.label}</div>
      <div className="font-bold tnum text-sm">{fmt(d.value)}</div>
    </div>
  );
}

export function BarsChart({ data, fmt, height = 180, color = "var(--brand)" }: { data: Datum[]; fmt: (v: number) => string; height?: number; color?: string }) {
  return (
    <div style={{ height }} className="-mx-1">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={8} />
          <YAxis {...axis} width={44} tickFormatter={(v) => fmt(v).replace(/\.00$/, "")} />
          <Tooltip cursor={{ fill: "var(--card-2)" }} content={<TooltipBox fmt={fmt} />} />
          <Bar dataKey="value" radius={[6, 6, 2, 2]} fill={color} maxBarSize={34} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendChart({ data, fmt, height = 180, area = true }: { data: Datum[]; fmt: (v: number) => string; height?: number; area?: boolean }) {
  return (
    <div style={{ height }} className="-mx-1">
      <ResponsiveContainer width="100%" height="100%">
        {area ? (
          <AreaChart data={data} margin={{ top: 6, right: 6, left: 4, bottom: 0 }}>
            <defs>
              <linearGradient id="wm-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--live)" stopOpacity={0.35} />
                <stop offset="100%" stopColor="var(--live)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
            <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={10} />
            <YAxis {...axis} width={44} tickFormatter={(v) => fmt(v).replace(/\.00$/, "")} />
            <Tooltip content={<TooltipBox fmt={fmt} />} />
            <Area type="monotone" dataKey="value" stroke="var(--live)" strokeWidth={2.2} fill="url(#wm-area)" isAnimationActive={false} />
          </AreaChart>
        ) : (
          <LineChart data={data} margin={{ top: 6, right: 6, left: 4, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
            <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={10} />
            <YAxis {...axis} width={44} tickFormatter={(v) => fmt(v).replace(/\.00$/, "")} />
            <Tooltip content={<TooltipBox fmt={fmt} />} />
            <Line type="monotone" dataKey="value" stroke="var(--live)" strokeWidth={2.2} dot={false} isAnimationActive={false} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

/** Two series side by side (e.g. estimated vs actual). */
export function PairBars({ data, fmt, height = 200, labels }: { data: { label: string; a: number; b: number | null }[]; fmt: (v: number) => string; height?: number; labels: [string, string] }) {
  return (
    <div style={{ height }} className="-mx-1">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} width={44} tickFormatter={(v) => fmt(v).replace(/\.00$/, "")} />
          <Tooltip
            cursor={{ fill: "var(--card-2)" }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <div className="card px-3 py-2 text-xs space-y-0.5">
                  <div className="text-muted">{label}</div>
                  <div className="tnum">{labels[0]}: <b>{fmt(Number(payload[0]?.value ?? 0))}</b></div>
                  <div className="tnum">{labels[1]}: <b>{payload[1]?.value != null ? fmt(Number(payload[1].value)) : "—"}</b></div>
                </div>
              ) : null
            }
          />
          <Bar dataKey="a" name={labels[0]} fill="var(--faint)" radius={[5, 5, 2, 2]} maxBarSize={22} isAnimationActive={false} />
          <Bar dataKey="b" name={labels[1]} fill="var(--live)" radius={[5, 5, 2, 2]} maxBarSize={22} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
