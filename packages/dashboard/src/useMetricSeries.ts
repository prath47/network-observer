import { useEffect, useRef, useState } from "react";
import { subscribeMetric, type MetricPoint } from "./wsClient.js";

export interface ChartPoint {
  time: number;
  value: number;
}

const MAX_POINTS = 500;

export function useMetricSeries(metricName: string, range: string) {
  const [points, setPoints] = useState<ChartPoint[]>([]);
  const [tier, setTier] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    fetch(`/metrics/${encodeURIComponent(metricName)}?range=${range}`)
      .then((r) => r.json())
      .then((data: { tier: string; points: MetricPoint[] }) => {
        if (cancelled) return;
        setTier(data.tier);
        setPoints(
          data.points.map((p) => ({
            time: new Date(p.time ?? p.timestamp ?? Date.now()).getTime(),
            value: p.value,
          })),
        );
        setLoading(false);
      })
      .catch(() => setLoading(false));

    return () => {
      cancelled = true;
    };
  }, [metricName, range]);

  useEffect(() => {
    const unsubscribe = subscribeMetric(metricName, (incoming) => {
      setPoints((prev) => {
        const next = [
          ...prev,
          ...incoming.map((p) => ({
            time: new Date(p.timestamp ?? p.time ?? Date.now()).getTime(),
            value: p.value,
          })),
        ];
        return next.length > MAX_POINTS ? next.slice(next.length - MAX_POINTS) : next;
      });
    });
    return unsubscribe;
  }, [metricName]);

  return { points, tier, loading };
}
