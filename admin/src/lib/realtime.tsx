import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../context/AuthContext";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:8080").replace(/\/+$/, "");

export type AdminRealtimeTopic =
  | "overview"
  | "users"
  | "rooms"
  | "moderation"
  | "analytics"
  | "subscriptions"
  | "notifications"
  | "emails"
  | "system"
  | "audit"
  | "access"
  | "settings";

interface RealtimeListener {
  topics: Set<AdminRealtimeTopic>;
  callback: () => void;
  timer: number | null;
}

interface AdminRealtimeContextValue {
  connected: boolean;
  lastEventAt: number | null;
  subscribe: (topics: readonly AdminRealtimeTopic[], callback: () => void) => () => void;
}

const AdminRealtimeContext = createContext<AdminRealtimeContextValue>({
  connected: false,
  lastEventAt: null,
  subscribe: () => () => undefined,
});

export const AdminRealtimeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { principal, mfaPending, isDenied, refreshPrincipal } = useAuth();
  const [connected, setConnected] = useState(false);
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const listenersRef = useRef<Set<RealtimeListener>>(new Set());

  const active = Boolean(principal && !mfaPending && !isDenied);

  useEffect(() => {
    if (!active) {
      setConnected(false);
      return;
    }

    const socket: Socket = io(`${API_BASE}/admin`, {
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));

    socket.on("admin:update", (payload: { topic?: AdminRealtimeTopic }) => {
      const topic = payload?.topic;
      if (!topic) return;
      setLastEventAt(Date.now());
      for (const listener of listenersRef.current) {
        if (!listener.topics.has(topic)) continue;
        if (listener.timer !== null) window.clearTimeout(listener.timer);
        listener.timer = window.setTimeout(() => {
          listener.timer = null;
          listener.callback();
        }, 250);
      }
    });

    socket.on("admin:session_revoked", () => {
      setConnected(false);
      void refreshPrincipal();
    });

    return () => {
      for (const listener of listenersRef.current) {
        if (listener.timer !== null) {
          window.clearTimeout(listener.timer);
          listener.timer = null;
        }
      }
      socket.disconnect();
      setConnected(false);
    };
  }, [active, refreshPrincipal]);

  const value = useMemo<AdminRealtimeContextValue>(
    () => ({
      connected,
      lastEventAt,
      subscribe: (topics, callback) => {
        const entry: RealtimeListener = {
          topics: new Set(topics),
          callback,
          timer: null,
        };
        listenersRef.current.add(entry);
        return () => {
          if (entry.timer !== null) {
            window.clearTimeout(entry.timer);
          }
          listenersRef.current.delete(entry);
        };
      },
    }),
    [connected, lastEventAt],
  );

  return <AdminRealtimeContext.Provider value={value}>{children}</AdminRealtimeContext.Provider>;
};

export function useAdminRealtime(
  topics: readonly AdminRealtimeTopic[],
  onUpdate: () => void,
): { connected: boolean; lastEventAt: number | null } {
  const { connected, lastEventAt, subscribe } = useContext(AdminRealtimeContext);
  const callbackRef = useRef(onUpdate);
  callbackRef.current = onUpdate;
  const key = topics.join(",");

  useEffect(() => {
    const list = key ? (key.split(",") as AdminRealtimeTopic[]) : [];
    if (list.length === 0) return;
    return subscribe(list, () => callbackRef.current());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, subscribe]);

  return { connected, lastEventAt };
}

export function useAdminRealtimeStatus(): { connected: boolean; lastEventAt: number | null } {
  const { connected, lastEventAt } = useContext(AdminRealtimeContext);
  return { connected, lastEventAt };
}
