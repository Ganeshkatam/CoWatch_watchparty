import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Search } from "lucide-react";
import { useOverlayAnimation, useTabIndicator } from "../../theme/motion";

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
  const listRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  useTabIndicator(listRef, indicatorRef, value);

  return (
    <div ref={listRef} className="cw-tabs cw-tabs-animated" role="tablist" aria-label={ariaLabel}>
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
      <span ref={indicatorRef} className="cw-tab-indicator" aria-hidden="true" />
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
          <CustomDropdown
            size="sm"
            fullWidth={false}
            ariaLabel="Rows per page"
            value={String(pageSize)}
            options={pageSizeOptions.map((n) => ({ value: String(n), label: `${n} / page` }))}
            onChange={(val) => onPageSizeChange(Number(val))}
          />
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

/* ── CustomDropdown (Accessible, Portaled, GSAP-Animated Select) ─────────── */
export interface CustomDropdownOption {
  value: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface CustomDropdownProps {
  options: CustomDropdownOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  size?: "sm" | "md";
  fullWidth?: boolean;
  id?: string;
  name?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
  style?: React.CSSProperties;
  minMenuWidth?: number;
  maxMenuHeight?: number;
}

export const CustomDropdown: React.FC<CustomDropdownProps> = ({
  options,
  value,
  defaultValue = "",
  onChange,
  placeholder = "Select...",
  disabled = false,
  invalid = false,
  searchable = false,
  searchPlaceholder = "Filter options...",
  size = "md",
  fullWidth = true,
  id,
  name,
  ariaLabel,
  ariaLabelledBy,
  className = "",
  style,
  minMenuWidth,
  maxMenuHeight = 264,
}) => {
  const autoId = useId();
  const triggerId = id || `${autoId}-trigger`;
  const listboxId = `${autoId}-listbox`;

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<string>(defaultValue);
  const currentValue = isControlled ? value : internalValue;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useOverlayAnimation(menuRef, open, "popover");

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searchable || !q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description ? opt.description.toLowerCase().includes(q) : false),
    );
  }, [options, query, searchable]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === currentValue) ?? null,
    [options, currentValue],
  );

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const gap = 6;
    const viewportPad = 10;
    const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad;
    const spaceAbove = rect.top - gap - viewportPad;
    const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
    const menuWidth = Math.max(rect.width, minMenuWidth ?? 160);
    const clampedLeft = Math.min(
      Math.max(viewportPad, rect.left),
      Math.max(viewportPad, window.innerWidth - menuWidth - viewportPad),
    );
    const availableHeight = Math.max(120, Math.min(maxMenuHeight, openUpward ? spaceAbove : spaceBelow));

    if (openUpward) {
      setCoords({
        bottom: window.innerHeight - rect.top + gap,
        left: clampedLeft,
        width: menuWidth,
        maxHeight: availableHeight,
      });
    } else {
      setCoords({
        top: rect.bottom + gap,
        left: clampedLeft,
        width: menuWidth,
        maxHeight: availableHeight,
      });
    }
  }, [maxMenuHeight, minMenuWidth]);

  const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
  useIsoLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, filteredOptions.length]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setCoords(null);
      return;
    }
    const idx = filteredOptions.findIndex((opt) => opt.value === currentValue && !opt.disabled);
    const firstEnabled = filteredOptions.findIndex((opt) => !opt.disabled);
    setActiveIndex(idx >= 0 ? idx : firstEnabled);

    if (searchable) {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onResize = () => updatePosition();
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      updatePosition();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, currentValue, filteredOptions, searchable, updatePosition]);

  const moveActive = (delta: 1 | -1) => {
    if (filteredOptions.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < filteredOptions.length; step++) {
      next = (next + delta + filteredOptions.length) % filteredOptions.length;
      if (!filteredOptions[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const commitValue = (opt: CustomDropdownOption) => {
    if (opt.disabled) return;
    if (!isControlled) setInternalValue(opt.value);
    onChange?.(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveActive(-1);
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      const first = filteredOptions.findIndex((opt) => !opt.disabled);
      if (first >= 0) setActiveIndex(first);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      for (let i = filteredOptions.length - 1; i >= 0; i--) {
        if (!filteredOptions[i]?.disabled) {
          setActiveIndex(i);
          break;
        }
      }
    } else if (e.key === "Enter" || (!searchable && e.key === " ")) {
      if (!open) {
        e.preventDefault();
        setOpen(true);
      } else if (activeIndex >= 0 && filteredOptions[activeIndex]) {
        e.preventDefault();
        commitValue(filteredOptions[activeIndex]);
      }
    } else if (e.key === "Tab" && open) {
      setOpen(false);
    }
  };

  const activeOptId = open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <>
      {name && <input type="hidden" name={name} value={currentValue} />}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        className={`cw-dropdown-trigger${size === "sm" ? " is-sm" : ""}${fullWidth ? " is-full" : ""}${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
        style={style}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
      >
        <span className={`cw-dropdown-value${selectedOption ? "" : " is-placeholder"}`}>
          {selectedOption?.icon && (
            <span className="cw-dropdown-opt-icon" aria-hidden="true">
              {selectedOption.icon}
            </span>
          )}
          <span className="cw-dropdown-value-text">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          size={size === "sm" ? 14 : 15}
          aria-hidden="true"
          className={`cw-dropdown-chevron${open ? " is-open" : ""}`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            className="cw-dropdown-menu"
            style={{
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
            }}
            onKeyDown={handleKeyDown}
          >
            {searchable && (
              <div className="cw-dropdown-search">
                <Search size={13} aria-hidden="true" style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                <input
                  ref={searchInputRef}
                  type="text"
                  className="cw-dropdown-search-input"
                  value={query}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                />
              </div>
            )}
            <ul
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              className="cw-dropdown-list"
              style={{ maxHeight: coords.maxHeight }}
            >
              {filteredOptions.length === 0 ? (
                <li className="cw-dropdown-empty">No matching options</li>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === currentValue;
                  const isActive = idx === activeIndex;
                  return (
                    <li
                      key={`${opt.value}-${idx}`}
                      id={`${listboxId}-opt-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled || undefined}
                      className={`cw-dropdown-option${isSelected ? " is-selected" : ""}${isActive ? " is-active" : ""}${opt.disabled ? " is-disabled" : ""}`}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx);
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        commitValue(opt);
                      }}
                    >
                      <span className="cw-dropdown-option-main">
                        {opt.icon && (
                          <span className="cw-dropdown-opt-icon" aria-hidden="true">
                            {opt.icon}
                          </span>
                        )}
                        <span className="cw-dropdown-option-copy">
                          <span className="cw-dropdown-option-label">{opt.label}</span>
                          {opt.description && (
                            <span className="cw-dropdown-option-desc">{opt.description}</span>
                          )}
                        </span>
                      </span>
                      {isSelected && <Check size={14} className="cw-dropdown-check" aria-hidden="true" />}
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
};

/* ── KeyboardShortcutHint ────────────────────────────────────────────────── */
export const KeyboardShortcutHint: React.FC<{ keys: string }> = ({ keys }) => (
  <kbd className="cw-kbd">{keys}</kbd>
);
