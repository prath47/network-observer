export interface MetricPoint {
  time?: string;
  timestamp?: string;
  value: number;
}

type Listener = (points: MetricPoint[]) => void;

const listeners = new Map<string, Set<Listener>>();
let socket: WebSocket | null = null;

function wsUrl(): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws`;
}

function ensureSocket(): WebSocket {
  if (socket && socket.readyState <= WebSocket.OPEN) return socket;

  socket = new WebSocket(wsUrl());
  socket.addEventListener("open", () => {
    // Re-subscribe to everything after a reconnect.
    const metrics = [...listeners.keys()];
    if (metrics.length > 0) {
      socket!.send(JSON.stringify({ type: "subscribe", metrics }));
    }
  });
  socket.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "update") {
      listeners.get(msg.metric)?.forEach((cb) => cb(msg.points));
    }
  });
  socket.addEventListener("close", () => {
    socket = null;
    setTimeout(ensureSocket, 1000);
  });
  return socket;
}

export function subscribeMetric(metric: string, listener: Listener): () => void {
  const sock = ensureSocket();
  if (!listeners.has(metric)) {
    listeners.set(metric, new Set());
  }
  listeners.get(metric)!.add(listener);

  if (sock.readyState === WebSocket.OPEN) {
    sock.send(JSON.stringify({ type: "subscribe", metrics: [metric] }));
  }

  return () => {
    const set = listeners.get(metric);
    set?.delete(listener);
    if (set && set.size === 0) {
      listeners.delete(metric);
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify({ type: "unsubscribe", metrics: [metric] }));
      }
    }
  };
}
