import type { Server as HttpServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { Redis as IORedis } from "ioredis";
import { env } from "../env.js";
import { metricChannel } from "../queue/queue.js";
import { MetricThrottle, type MetricPoint } from "./throttle.js";

interface ClientMessage {
  type: "subscribe" | "unsubscribe";
  metrics: string[];
}

/**
 * Pub/sub-per-metric WebSocket layer. A client only receives updates for
 * metrics it explicitly subscribes to — never a firehose of everything
 * ingested across every service. Cross-instance delivery goes through a
 * Redis pub/sub relay: a metric ingested on one server instance still
 * reaches a dashboard client connected to a different instance.
 */
export function startWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
  const subscriber = new IORedis(env.REDIS_URL);

  // channel -> sockets subscribed to that metric
  const channelSockets = new Map<string, Set<WebSocket>>();
  // socket -> metrics it's subscribed to (for cleanup on disconnect)
  const socketMetrics = new Map<WebSocket, Set<string>>();

  const throttle = new MetricThrottle(env.WS_THROTTLE_MS, (channelKey, points) => {
    const sockets = channelSockets.get(channelKey);
    if (!sockets) return;
    const payload = JSON.stringify({ type: "update", metric: points[0].metric, points });
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN) socket.send(payload);
    }
  });

  subscriber.on("message", (channel: string, message: string) => {
    try {
      const point = JSON.parse(message) as MetricPoint;
      throttle.push(channel, point);
    } catch {
      // Ignore malformed relay messages rather than crashing the socket layer.
    }
  });

  function ensureChannelSubscribed(metric: string) {
    const channel = metricChannel(metric);
    if (!channelSockets.has(channel)) {
      channelSockets.set(channel, new Set());
      subscriber.subscribe(channel).catch((err: unknown) => console.error("Redis subscribe failed:", err));
    }
    return channel;
  }

  function maybeUnsubscribeChannel(channel: string) {
    const sockets = channelSockets.get(channel);
    if (sockets && sockets.size === 0) {
      channelSockets.delete(channel);
      subscriber.unsubscribe(channel).catch(() => {});
    }
  }

  wss.on("connection", (socket) => {
    socketMetrics.set(socket, new Set());

    socket.on("message", (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!Array.isArray(msg.metrics)) return;

      const subscribed = socketMetrics.get(socket)!;

      if (msg.type === "subscribe") {
        for (const metric of msg.metrics) {
          const channel = ensureChannelSubscribed(metric);
          channelSockets.get(channel)!.add(socket);
          subscribed.add(metric);
        }
      } else if (msg.type === "unsubscribe") {
        for (const metric of msg.metrics) {
          const channel = metricChannel(metric);
          channelSockets.get(channel)?.delete(socket);
          subscribed.delete(metric);
          maybeUnsubscribeChannel(channel);
        }
      }
    });

    socket.on("close", () => {
      const subscribed = socketMetrics.get(socket);
      if (subscribed) {
        for (const metric of subscribed) {
          const channel = metricChannel(metric);
          channelSockets.get(channel)?.delete(socket);
          maybeUnsubscribeChannel(channel);
        }
      }
      socketMetrics.delete(socket);
    });
  });

  return wss;
}
