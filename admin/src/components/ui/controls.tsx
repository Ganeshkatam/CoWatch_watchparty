import React, { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { useOverlayAnimation } from "../../theme/motion";

/* ── Button ──────────────────────────────────────────────────────────────── */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-subtle";
export type ControlSize = "sm" | "md" | "lg";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ControlSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  leftIcon,
  rightIcon,
  className = "",
  type = "button",
  children,
  ...rest
}) => {
  const variantCls = variant === "secondary" ? "" : ` cw-btn-${variant}`;
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`cw-btn cw-btn-${size}${variantCls}${className ? ` ${className}` : ""}`}
    >
      {loading ? <span className="cw-spinner" aria-hidden="true" /> : leftIcon}
      {children}
      {rightIcon}
    </button>
  );
};

/* ── IconButton ──────────────────────────────────────────────────────────── */
export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: ControlSize;
  loading?: boolean;
}

export const IconButton: React.FC<IconButtonProps> = ({
  label,
  size = "md",
  loading = false,
  disabled,
  className = "",
  type = "button",
  children,
  ...rest
}) => (
  <button
    {...rest}
    type={type}
    aria-label={label}
    title={rest.title ?? label}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    className={`cw-icon-btn cw-icon-btn-${size}${className ? ` ${className}` : ""}`}
  >
    {loading ? <span className="cw-spinner" aria-hidden="true" /> : children}
  </button>
);

/* ── Menu & Dropdown ─────────────────────────────────────────────────────── */
export interface MenuEntry {
  id: string;
  label: string;
  icon?: React.ReactNode;
  href?: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect?: () => void;
}

export interface MenuProps {
  items: MenuEntry[];
  align?: "left" | "right";
  onClose?: () => void;
  ariaLabel?: string;
}

export const Menu: React.FC<MenuProps> = ({ items, align = "right", onClose, ariaLabel }) => (
  <div
    className={`cw-menu-popover cw-menu-align-${align}`}
    role="menu"
    aria-label={ariaLabel}
  >
    {items.map((item) => (
      <React.Fragment key={item.id}>
        {item.dividerBefore && <div className="cw-menu-divider" role="separator" />}
        <button
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className={`cw-menu-item${item.active ? " is-active" : ""}${item.danger ? " is-danger" : ""}`}
          onClick={() => {
            if (item.disabled) return;
            item.onSelect?.();
            onClose?.();
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      </React.Fragment>
    ))}
  </div>
);

export interface DropdownProps {
  trigger: (props: { open: boolean; toggle: () => void; id: string }) => React.ReactNode;
  items?: MenuEntry[];
  children?: (close: () => void) => React.ReactNode;
  align?: "left" | "right";
  ariaLabel?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export const Dropdown: React.FC<DropdownProps> = ({
  trigger,
  items,
  children,
  align = "right",
  ariaLabel,
  open: controlledOpen,
  onOpenChange,
}) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const id = useId();
  useOverlayAnimation(popRef, open, "popover");

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  });

  return (
    <div className="cw-dropdown-anchor" ref={wrapRef}>
      {trigger({ open, toggle: () => setOpen(!open), id })}
      {open &&
        (children ? (
          <div ref={popRef} className={`cw-menu-popover cw-menu-align-${align}`} role="menu" aria-label={ariaLabel}>
            {children(() => setOpen(false))}
          </div>
        ) : (
          <div ref={popRef}>
            <Menu items={items ?? []} align={align} ariaLabel={ariaLabel} onClose={() => setOpen(false)} />
          </div>
        ))}
    </div>
  );
};

/* ── Tabs ────────────────────────────────────────────────────────────────── */
export interface TabOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export interface TabsProps<T extends string = string> {
  options: TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}

export function Tabs<T extends string = string>({ options, value, onChange, ariaLabel }: TabsProps<T>) {
  return (
    <div className="cw-tabs" role="tablist" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            className={`cw-tab${active ? " is-active" : ""}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className={`cw-badge ${active ? "cw-badge-brand" : "cw-badge-neutral"} cw-tabular`}>
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ── SegmentedControl ────────────────────────────────────────────────────── */
export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div className="cw-segmented" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            className={`cw-segment${active ? " is-active" : ""}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ── Tooltip ─────────────────────────────────────────────────────────────── */
export const Tooltip: React.FC<{ content: string; children: React.ReactNode }> = ({ content, children }) => {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <span
      className="cw-tooltip-wrap"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
      aria-describedby={visible ? id : undefined}
    >
      {children}
      {visible && (
        <span id={id} role="tooltip" className="cw-tooltip">
          {content}
        </span>
      )}
    </span>
  );
};

/* ── Pagination ──────────────────────────────────────────────────────────── */
export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  pageSizeOptions?: number[];
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}

export const Pagination: React.FC<PaginationProps> = ({
  page,
  pageSize,
  total,
  pageSizeOptions = [25, 50, 100],
  onPageChange,
  onPageSizeChange,
}) => {
  if (total <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);

  return (
    <nav className="cw-pagination" aria-label="Pagination">
      <span className="cw-tabular">
        Showing {start}–{end} of {total}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
        {onPageSizeChange && (
          <select
            className="cw-select"
            style={{ width: "auto", height: 30, fontSize: "var(--text-sm)" }}
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
          >
            {pageSizeOptions.map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
        )}
        <Button
          size="sm"
          disabled={safePage <= 1}
          leftIcon={<ChevronLeft size={14} />}
          onClick={() => onPageChange(safePage - 1)}
        >
          Prev
        </Button>
        <span className="cw-tabular" style={{ minWidth: 72, textAlign: "center" }}>
          {safePage} / {totalPages}
        </span>
        <Button
          size="sm"
          disabled={safePage >= totalPages}
          rightIcon={<ChevronRight size={14} />}
          onClick={() => onPageChange(safePage + 1)}
        >
          Next
        </Button>
      </div>
    </nav>
  );
};

/* ── DateRangePicker ─────────────────────────────────────────────────────── */
export interface DateRangeValue {
  from: string;
  to: string;
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  ariaLabel?: string;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  value,
  onChange,
  ariaLabel = "Date range",
}) => (
  <div role="group" aria-label={ariaLabel} style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}>
    <input
      type="date"
      className="cw-input"
      style={{ width: "auto", height: 34 }}
      aria-label="From date"
      value={value.from}
      max={value.to || undefined}
      onChange={(e) => onChange({ ...value, from: e.target.value })}
    />
    <span style={{ color: "var(--text-muted)", fontSize: "var(--text-sm)" }}>to</span>
    <input
      type="date"
      className="cw-input"
      style={{ width: "auto", height: 34 }}
      aria-label="To date"
      value={value.to}
      min={value.from || undefined}
      onChange={(e) => onChange({ ...value, to: e.target.value })}
    />
  </div>
);

export { ChevronDown };

/* ── CopyButton ──────────────────────────────────────────────────────────── */
export const CopyButton: React.FC<{ value: string; label?: string; size?: ControlSize }> = ({
  value,
  label = "Copy value",
  size = "sm",
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable (non-HTTPS or permission denied).
    }
  };

  return (
    <IconButton
      size={size}
      label={copied ? "Copied" : label}
      onClick={() => void handleCopy()}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </IconButton>
  );
};

/* ── KeyboardShortcutHint ────────────────────────────────────────────────── */
export const KeyboardShortcutHint: React.FC<{ keys: string }> = ({ keys }) => (
  <kbd className="cw-kbd">{keys}</kbd>
);
