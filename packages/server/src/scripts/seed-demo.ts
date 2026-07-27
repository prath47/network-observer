/**
 * Registers a demo service, creates a sample alert rule, and sends a
 * steady stream of metric points so the dashboard has something to show.
 * Run with: npm run seed --workspace=@network-observer/server
 */
const BASE_URL = process.env.OBS_BASE_URL ?? "http://localhost:8080";

async function main() {
  const registerRes = await fetch(`${BASE_URL}/admin/services`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "demo-service" }),
  });
  const { apiKey } = (await registerRes.json()) as { apiKey: string };
  console.log(`Registered demo-service with key: ${apiKey}`);

  await fetch(`${BASE_URL}/admin/alert-rules`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "high-error-rate",
      metricName: "checkout.error_rate",
      condition: "gt",
      threshold: 0.05,
      windowSeconds: 300,
      aggregation: "avg",
      notifyChannel: "console:ops",
      renotifySeconds: 600,
    }),
  });
  console.log("Created alert rule: high-error-rate");

  console.log("Sending sample metrics every second (Ctrl+C to stop)...");
  setInterval(async () => {
    const duration = 150 + Math.random() * 200;
    const errorRate = Math.random() < 0.05 ? 0.9 : Math.random() * 0.02;

    await fetch(`${BASE_URL}/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        events: [
          {
            type: "metric",
            name: "checkout.duration_ms",
            value: duration,
            tags: { region: "us-east" },
            timestamp: new Date().toISOString(),
          },
          {
            type: "metric",
            name: "checkout.error_rate",
            value: errorRate,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    }).catch((err) => console.error("ingest failed:", err));
  }, 1000);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
