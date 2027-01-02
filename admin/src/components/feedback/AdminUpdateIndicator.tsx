import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw, Sparkles } from "lucide-react";
import { useEnterAnimation } from "../../theme/motion";
import { Button } from "../ui/index";
import { Modal } from "./feedback";

export interface AdminBuildInfo {
  buildId: string;
  commit: string;
  appVersion: string;
  protocolVersion: number;
  deploymentTime: string;
}

export type AdminUpdateState = "current" | "recommended" | "required";

export const ADMIN_AUTO_REFRESH_GRACE_MS = 5 * 60 * 1000; // 5 minutes
export const ADMIN_POLL_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
export const ADMIN_THROTTLE_MS = 60 * 1000; // 1 minute
export const ADMIN_STARTUP_DELAY_MS = 3 * 1000;

const DETECTED_ID_KEY = "cowatch_admin_update_build_id";
const DETECTED_AT_KEY = "cowatch_admin_update_detected_at";
const DISMISSED_ID_KEY = "cowatch_admin_dismissed_build_id";
const AUTO_REFRESHED_ID_KEY = "cowatch_admin_auto_refreshed_build_id";

const FALLBACK_BUILD: AdminBuildInfo = {
  buildId: "development",
  commit: "dev",
  appVersion: "1.0.0",
  protocolVersion: 1,
  deploymentTime: new Date(0).toISOString(),
};

export function getCurrentAdminBuildInfo(): AdminBuildInfo {
  return typeof __APP_BUILD_INFO__ !== "undefined" && __APP_BUILD_INFO__
    ? __APP_BUILD_INFO__
    : FALLBACK_BUILD;
}

export function evaluateAdminUpdateState(
  current: AdminBuildInfo,
  latest: AdminBuildInfo,
): AdminUpdateState {
  if (latest.protocolVersion > current.protocolVersion) return "required";
  if (latest.buildId !== current.buildId) return "recommended";
  return "current";
}

export function getAdminRemainingMs(
  state: AdminUpdateState,
  currentBuildId: string,
  firstDetectedAt: number | null,
  now: number = Date.now(),
  graceMs: number = ADMIN_AUTO_REFRESH_GRACE_MS,
): number | null {
  if (state !== "recommended" || !firstDetectedAt || currentBuildId === "development") {
    return null;
  }
  return Math.max(0, graceMs - Math.max(0, now - firstDetectedAt));
}

export function shouldAdminAutoRefresh(
  state: AdminUpdateState,
  currentBuildId: string,
  latestBuildId: string | undefined,
  firstDetectedAt: number | null,
  autoRefreshedBuildId: string | null,
  now: number = Date.now(),
  graceMs: number = ADMIN_AUTO_REFRESH_GRACE_MS,
): boolean {
  if (!latestBuildId || currentBuildId === "development" || autoRefreshedBuildId === latestBuildId) {
    return false;
  }
  const remaining = getAdminRemainingMs(state, currentBuildId, firstDetectedAt, now, graceMs);
  return remaining !== null && remaining <= 0;
}

export function formatAdminCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function readSession(key: string): string | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

let adminReloadInFlight = false;

async function performSafeAdminReload(targetBuildId?: string): Promise<boolean> {
  if (adminReloadInFlight) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  adminReloadInFlight = true;
  try {
    if (targetBuildId) {
      writeSession(AUTO_REFRESHED_ID_KEY, targetBuildId);
    }
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 2000) : null;
    try {
      await fetch("/", {
        cache: "reload",
        headers: { "Cache-Control": "no-cache" },
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch {
      // Non-fatal; verify online status before reloading
    } finally {
      if (timer) window.clearTimeout(timer);
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      adminReloadInFlight = false;
      return false;
    }
    window.location.reload();
    return true;
  } catch {
    adminReloadInFlight = false;
    return false;
  }
}

export const AdminUpdateIndicator: React.FC = () => {
  const currentRef = useRef<AdminBuildInfo | null>(null);
  if (currentRef.current === null) {
    currentRef.current = getCurrentAdminBuildInfo();
  }
  const current = currentRef.current;
  const [state, setState] = useState<AdminUpdateState>("current");
  const [latest, setLatest] = useState<AdminBuildInfo | null>(null);
  const [firstDetectedAt, setFirstDetectedAt] = useState<number | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(() => readSession(DISMISSED_ID_KEY));
  const lastCheckRef = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);

  useEnterAnimation(cardRef, { y: 10, duration: 0.28, key: latest?.buildId ?? "none" });

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const activeBuild = currentRef.current ?? getCurrentAdminBuildInfo();

    const check = async (force = false) => {
      const ts = Date.now();
      if (!force && ts - lastCheckRef.current < ADMIN_THROTTLE_MS) return;
      lastCheckRef.current = ts;
      try {
        const res = await fetch(`/version.json?t=${ts}`, {
          cache: "no-store",
          headers: {
            "Cache-Control": "no-cache, no-store, must-revalidate",
            Pragma: "no-cache",
          },
        });
        if (!res.ok) return;
        const manifest = (await res.json()) as AdminBuildInfo;
        if (!manifest || typeof manifest.buildId !== "string" || cancelled) return;

        const nextState = evaluateAdminUpdateState(activeBuild, manifest);
        if (nextState === "current") {
          writeSession(DETECTED_ID_KEY, null);
          writeSession(DETECTED_AT_KEY, null);
          writeSession(DISMISSED_ID_KEY, null);
          writeSession(AUTO_REFRESHED_ID_KEY, null);
          writeSession("cowatch_admin_preload_reload", null);
          setFirstDetectedAt(null);
          setDismissedId(null);
        } else {
          const savedId = readSession(DETECTED_ID_KEY);
          const savedAt = Number(readSession(DETECTED_AT_KEY));
          if (savedId === manifest.buildId && Number.isFinite(savedAt) && savedAt > 0) {
            setFirstDetectedAt(savedAt);
          } else {
            writeSession(DETECTED_ID_KEY, manifest.buildId);
            writeSession(DETECTED_AT_KEY, String(ts));
            setFirstDetectedAt(ts);
          }
        }
        setLatest(manifest);
        setState(nextState);
      } catch {
        // Offline or transient network failure; keep current state
      }
    };

    const startTimer = window.setTimeout(() => void check(), ADMIN_STARTUP_DELAY_MS);
    const pollTimer = window.setInterval(() => void check(), ADMIN_POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    const onFocus = () => void check();
    const onOnline = () => void check(true);
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [current.buildId, current.protocolVersion]);

  // Silent auto-refresh once recommended grace window elapses (no live countdown UI)
  useEffect(() => {
    if (state !== "recommended" || !latest?.buildId || !firstDetectedAt) return;
    const remainingMs = getAdminRemainingMs(state, current.buildId, firstDetectedAt);
    if (remainingMs === null) return;

    const triggerIfDue = () => {
      if (
        shouldAdminAutoRefresh(
          state,
          current.buildId,
          latest.buildId,
          firstDetectedAt,
          readSession(AUTO_REFRESHED_ID_KEY),
        )
      ) {
        void performSafeAdminReload(latest.buildId);
      }
    };

    if (remainingMs <= 0) {
      triggerIfDue();
      return;
    }
    const id = window.setTimeout(triggerIfDue, remainingMs);
    return () => window.clearTimeout(id);
  }, [state, latest, firstDetectedAt, current.buildId]);

  if (state === "current" || !latest) return null;

  if (state === "required") {
    return (
      <Modal
        open={true}
        title="Update Required"
        onClose={() => {}}
        footer={
          <Button variant="primary" leftIcon={<RefreshCw size={14} />} onClick={() => void performSafeAdminReload(latest.buildId)}>
            Update Now
          </Button>
        }
      >
        <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "flex-start" }}>
          <AlertTriangle size={20} style={{ color: "var(--status-warning-fg)", flexShrink: 0 }} aria-hidden="true" />
          <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            CoWatch Admin has been updated with required compatibility changes. Refresh to continue safely.
          </p>
        </div>
      </Modal>
    );
  }

  const isDismissed = dismissedId === latest.buildId;

  if (isDismissed) {
    return (
      <button
        type="button"
        onClick={() => void performSafeAdminReload(latest.buildId)}
        role="status"
        aria-live="polite"
        style={{
          position: "fixed",
          top: "calc(var(--topnav-height) + var(--space-3))",
          right: "var(--space-5)",
          zIndex: 900,
          display: "inline-flex",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: "var(--space-2) var(--space-3)",
          borderRadius: "var(--radius-pill)",
          border: "1px solid var(--border)",
          background: "var(--bg-card)",
          color: "var(--text-heading)",
          boxShadow: "var(--shadow-popover)",
          fontSize: "var(--text-xs)",
          fontWeight: "var(--weight-medium)",
          cursor: "pointer",
        }}
      >
        <Sparkles size={13} style={{ color: "var(--brand-primary)" }} aria-hidden="true" />
        <span>Update ready</span>
      </button>
    );
  }

  return (
    <div
      ref={cardRef}
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        top: "calc(var(--topnav-height) + var(--space-3))",
        right: "var(--space-5)",
        zIndex: 900,
        width: "min(360px, calc(100vw - 32px))",
        background: "var(--bg-card)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius-lg)",
        padding: "var(--space-4)",
        boxShadow: "var(--shadow-popover)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-3)",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-3)" }}>
        <div
          aria-hidden="true"
          style={{
            width: 32,
            height: 32,
            borderRadius: "var(--radius-md)",
            background: "var(--brand-primary-soft)",
            color: "var(--brand-text-on-soft)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Sparkles size={16} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "var(--text-sm)", fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
            New update available
          </div>
          <p style={{ margin: "var(--space-1) 0 0", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.45 }}>
            Refresh to get the latest improvements and fixes.
          </p>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            writeSession(DISMISSED_ID_KEY, latest.buildId);
            setDismissedId(latest.buildId);
          }}
        >
          Later
        </Button>
        <Button
          size="sm"
          variant="primary"
          leftIcon={<RefreshCw size={14} />}
          onClick={() => void performSafeAdminReload(latest.buildId)}
        >
          Update Now
        </Button>
      </div>
    </div>
  );
};
