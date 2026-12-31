import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useOverlayAnimation } from "../../theme/motion";
import { Button, IconButton } from "../ui/controls";

/* ── Modal ───────────────────────────────────────────────────────────────── */
export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  footer?: React.ReactNode;
  maxWidth?: number;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  title,
  onClose,
  footer,
  maxWidth = 520,
  children,
}) => {
  const modalRef = useRef<HTMLDivElement>(null);
  useOverlayAnimation(modalRef, open, "modal");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    modalRef.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="cw-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        tabIndex={-1}
        className="cw-modal"
        style={{ maxWidth }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cw-modal-header">
          <h3 style={{ margin: 0, fontSize: "var(--text-lg)", color: "var(--text-heading)" }}>{title}</h3>
          <IconButton size="sm" label="Close dialog" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <div className="cw-modal-body">{children}</div>
        {footer && <div className="cw-modal-footer">{footer}</div>}
      </div>
    </div>
  );
};

/* ── Drawer ──────────────────────────────────────────────────────────────── */
export interface DrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const Drawer: React.FC<DrawerProps> = ({
  open,
  title,
  subtitle,
  onClose,
  footer,
  children,
}) => {
  const drawerRef = useRef<HTMLElement>(null);
  useOverlayAnimation(drawerRef, open, "drawer");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    drawerRef.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="cw-drawer-backdrop" onClick={onClose}>
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className="cw-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cw-drawer-header">
          <div>
            <h3 style={{ margin: 0, fontSize: "var(--text-lg)", color: "var(--text-heading)" }}>{title}</h3>
            {subtitle && (
              <div className="cw-mono" style={{ color: "var(--text-muted)", marginTop: 2 }}>
                {subtitle}
              </div>
            )}
          </div>
          <IconButton size="sm" label="Close drawer" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <div className="cw-drawer-body">{children}</div>
        {footer && <div className="cw-drawer-footer">{footer}</div>}
      </aside>
    </div>
  );
};

/* ── ConfirmationDialog (3-tier destructive safeguards) ─────────────────── */
export type ConfirmationTier = "reversible" | "reason-required" | "typed-confirm";

export function validateConfirmationInput(params: {
  tier: ConfirmationTier;
  reason: string;
  typedValue: string;
  confirmPhrase?: string;
  minReasonLength?: number;
}): { valid: boolean; reasonError: string | null; phraseError: string | null } {
  const minLen = params.minReasonLength ?? 5;
  const trimmedReason = params.reason.trim();
  const reasonError =
    (params.tier === "reason-required" || params.tier === "typed-confirm") &&
    trimmedReason.length < minLen
      ? `Please provide a reason (at least ${minLen} characters).`
      : null;
  const phraseError =
    params.tier === "typed-confirm" &&
    params.confirmPhrase &&
    params.typedValue.trim() !== params.confirmPhrase
      ? `Type "${params.confirmPhrase}" to confirm.`
      : null;
  return { valid: !reasonError && !phraseError, reasonError, phraseError };
}

export interface ConfirmationDialogProps {
  open: boolean;
  tier?: ConfirmationTier;
  title: string;
  description: string;
  confirmLabel?: string;
  confirmPhrase?: string;
  destructive?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: (payload: { reason: string }) => void;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  tier = "reversible",
  title,
  description,
  confirmLabel = "Confirm",
  confirmPhrase,
  destructive = true,
  loading = false,
  onCancel,
  onConfirm,
}) => {
  const [reason, setReason] = useState("");
  const [typedValue, setTypedValue] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) {
      setReason("");
      setTypedValue("");
      setSubmitted(false);
    }
  }, [open]);

  const check = validateConfirmationInput({ tier, reason, typedValue, confirmPhrase });

  const handleConfirm = () => {
    setSubmitted(true);
    if (!check.valid) return;
    onConfirm({ reason: reason.trim() });
  };

  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      maxWidth={460}
      footer={
        <>
          <Button onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant={destructive ? "danger" : "primary"} loading={loading} onClick={handleConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
        <p style={{ margin: 0, color: "var(--text-primary)" }}>{description}</p>
        {(tier === "reason-required" || tier === "typed-confirm") && (
          <div className="cw-field">
            <label className="cw-label" htmlFor="cw-confirm-reason">
              Reason
            </label>
            <textarea
              id="cw-confirm-reason"
              className="cw-textarea"
              value={reason}
              aria-invalid={submitted && Boolean(check.reasonError)}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Document why this action is being taken (recorded in audit log)"
            />
            {submitted && check.reasonError && (
              <span className="cw-field-error" role="alert">
                {check.reasonError}
              </span>
            )}
          </div>
        )}
        {tier === "typed-confirm" && confirmPhrase && (
          <div className="cw-field">
            <label className="cw-label" htmlFor="cw-confirm-phrase">
              Type <span className="cw-mono">{confirmPhrase}</span> to confirm
            </label>
            <input
              id="cw-confirm-phrase"
              className="cw-input cw-mono"
              value={typedValue}
              aria-invalid={submitted && Boolean(check.phraseError)}
              onChange={(e) => setTypedValue(e.target.value)}
              autoComplete="off"
            />
            {submitted && check.phraseError && (
              <span className="cw-field-error" role="alert">
                {check.phraseError}
              </span>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

/* ── Alert ───────────────────────────────────────────────────────────────── */
export type AlertTone = "info" | "success" | "warning" | "danger";

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children: React.ReactNode;
}

const ALERT_ICONS: Record<AlertTone, React.ReactNode> = {
  info: <Info size={16} />,
  success: <CheckCircle2 size={16} />,
  warning: <AlertTriangle size={16} />,
  danger: <AlertCircle size={16} />,
};

export const Alert: React.FC<AlertProps> = ({ tone = "info", title, children }) => (
  <div className={`cw-alert cw-alert-${tone}`} role={tone === "danger" ? "alert" : "status"}>
    <span style={{ display: "inline-flex", marginTop: 2, flexShrink: 0 }}>{ALERT_ICONS[tone]}</span>
    <div>
      {title && <div style={{ fontWeight: "var(--weight-semibold)", marginBottom: 2 }}>{title}</div>}
      <div>{children}</div>
    </div>
  </div>
);

/* ── ToastProvider & useToast ────────────────────────────────────────────── */
export interface ToastItem {
  id: string;
  tone: AlertTone;
  message: string;
}

interface ToastContextValue {
  push: (message: string, tone?: AlertTone) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const ToastCard: React.FC<{ item: ToastItem; onDismiss: (id: string) => void }> = ({
  item,
  onDismiss,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useOverlayAnimation(ref, true, "toast");
  return (
    <div
      ref={ref}
      className={`cw-toast cw-toast-${item.tone}`}
      role={item.tone === "danger" ? "alert" : "status"}
    >
      <span>{item.message}</span>
      <IconButton size="sm" label="Dismiss notification" onClick={() => onDismiss(item.id)}>
        <X size={14} />
      </IconButton>
    </div>
  );
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (message: string, tone: AlertTone = "info") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setItems((prev) => [...prev.slice(-2), { id, tone, message }]);
      if (tone !== "danger") {
        window.setTimeout(() => dismiss(id), 4000);
      }
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ push, dismiss }}>
      {children}
      <div className="cw-toast-stack" aria-live="polite">
        {items.map((t) => (
          <ToastCard key={t.id} item={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}

/* ── Loading / Skeleton / ErrorState / Progress ──────────────────────────── */
export const LoadingIndicator: React.FC<{ label?: string }> = ({ label = "Loading..." }) => (
  <div style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", color: "var(--text-secondary)" }} role="status">
    <span className="cw-spinner" aria-hidden="true" />
    <span>{label}</span>
  </div>
);

export const Skeleton: React.FC<{ height?: number; width?: string | number }> = ({
  height = 16,
  width = "100%",
}) => <span className="cw-skeleton" style={{ height, width }} aria-hidden="true" />;

export interface ErrorStateProps {
  title?: string;
  message: string;
  statusCode?: number;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = "Unable to load data",
  message,
  statusCode,
  onRetry,
}) => (
  <div className="cw-card" role="alert">
    <Alert tone="danger" title={statusCode ? `${title} (${statusCode})` : title}>
      {message}
    </Alert>
    {onRetry && (
      <div style={{ marginTop: "var(--space-3)" }}>
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    )}
  </div>
);

export const ProgressIndicator: React.FC<{ value: number; max?: number; label?: string }> = ({
  value,
  max = 100,
  label,
}) => {
  const safeMax = max <= 0 ? 100 : max;
  const pct = Math.min(100, Math.max(0, (value / safeMax) * 100));
  return (
    <div
      className="cw-progress"
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? "Progress"}
    >
      <div className="cw-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
};
