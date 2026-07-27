import { useState } from "react";
import { MetricChart } from "./MetricChart.js";

export function App() {
  const [metrics, setMetrics] = useState<string[]>(["checkout.duration_ms"]);
  const [newMetric, setNewMetric] = useState("");

  return (
    <div style={{ maxWidth: 900, margin: "0 auto", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <h1>Network Observer</h1>
      <div style={{ marginBottom: 24 }}>
        <input
          value={newMetric}
          onChange={(e) => setNewMetric(e.target.value)}
          placeholder="metric name, e.g. checkout.duration_ms"
          style={{ padding: 8, width: 300 }}
        />
        <button
          style={{ marginLeft: 8, padding: "8px 16px" }}
          onClick={() => {
            if (newMetric && !metrics.includes(newMetric)) {
              setMetrics([...metrics, newMetric]);
              setNewMetric("");
            }
          }}
        >
          Add chart
        </button>
      </div>
      {metrics.map((m) => (
        <MetricChart key={m} metricName={m} />
      ))}
    </div>
  );
}
