import { useState } from "react";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { useMetricSeries } from "./useMetricSeries.js";

const RANGES = ["5m", "1h", "6h", "1d", "30d"];

export function MetricChart({ metricName }: { metricName: string }) {
  const [range, setRange] = useState("1h");
  const { points, tier, loading } = useMetricSeries(metricName, range);

  return (
    <div style={{ border: "1px solid #333", borderRadius: 8, padding: 16, marginBottom: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>{metricName}</h3>
        <div>
          {RANGES.map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              style={{
                marginLeft: 8,
                fontWeight: r === range ? "bold" : "normal",
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 12, opacity: 0.7 }}>
        {loading ? "Loading…" : `tier: ${tier} · ${points.length} points`}
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={points}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="time"
            tickFormatter={(t) => new Date(t).toLocaleTimeString()}
            minTickGap={40}
          />
          <YAxis />
          <Tooltip labelFormatter={(t) => new Date(t as number).toLocaleString()} />
          <Line type="monotone" dataKey="value" stroke="#4f8ef7" dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
