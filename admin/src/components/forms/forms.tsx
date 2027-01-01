import React, { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { CustomDropdown, IconButton } from "../ui/controls";

/* ── FormField / FormError / FormActions ─────────────────────────────────── */
export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  htmlFor,
  required,
  hint,
  error,
  children,
}) => (
  <div className="cw-field">
    <label className="cw-label" htmlFor={htmlFor}>
      {label}
      {required && (
        <span style={{ color: "var(--status-danger-fg)", marginLeft: 3 }} aria-hidden="true">
          *
        </span>
      )}
    </label>
    {children}
    {error ? (
      <span className="cw-field-error" role="alert">
        {error}
      </span>
    ) : hint ? (
      <span className="cw-hint">{hint}</span>
    ) : null}
  </div>
);

export const FormError: React.FC<{ message?: string | null }> = ({ message }) => {
  if (!message) return null;
  return (
    <div className="cw-alert cw-alert-danger" role="alert">
      {message}
    </div>
  );
};

export const FormActions: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="cw-form-actions">{children}</div>
);

/* ── TextInput & PasswordInput ───────────────────────────────────────────── */
export interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  leadingIcon?: React.ReactNode;
}

export const TextInput: React.FC<TextInputProps> = ({
  invalid,
  leadingIcon,
  className = "",
  ...rest
}) => {
  if (!leadingIcon) {
    return (
      <input
        {...rest}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        className={`cw-input${className ? ` ${className}` : ""}`}
      />
    );
  }
  return (
    <div className="cw-input-group">
      <span className="cw-input-lead" aria-hidden="true">
        {leadingIcon}
      </span>
      <input
        {...rest}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        className={`cw-input cw-input-with-lead${className ? ` ${className}` : ""}`}
      />
    </div>
  );
};

export interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  invalid?: boolean;
  leadingIcon?: React.ReactNode;
}

export const PasswordInput: React.FC<PasswordInputProps> = ({
  invalid,
  leadingIcon,
  className = "",
  ...rest
}) => {
  const [shown, setShown] = useState(false);
  return (
    <div className="cw-input-group">
      {leadingIcon && (
        <span className="cw-input-lead" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      <input
        {...rest}
        type={shown ? "text" : "password"}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        className={`cw-input${leadingIcon ? " cw-input-with-lead" : ""} cw-input-with-trail${className ? ` ${className}` : ""}`}
      />
      <span className="cw-input-trail">
        <IconButton
          size="sm"
          label={shown ? "Hide password" : "Show password"}
          onClick={() => setShown((v) => !v)}
          disabled={rest.disabled}
        >
          {shown ? <EyeOff size={14} /> : <Eye size={14} />}
        </IconButton>
      </span>
    </div>
  );
};

/* ── Textarea ────────────────────────────────────────────────────────────── */
export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea: React.FC<TextareaProps> = ({ invalid, className = "", ...rest }) => (
  <textarea
    {...rest}
    aria-invalid={invalid || rest["aria-invalid"] || undefined}
    className={`cw-textarea${className ? ` ${className}` : ""}`}
  />
);

/* ── Select & MultiSelect ────────────────────────────────────────────────── */
export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SelectProps {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  options: SelectOption[];
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  searchable?: boolean;
  className?: string;
  style?: React.CSSProperties;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  onChange?: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  onValueChange?: (value: string) => void;
}

export const Select: React.FC<SelectProps> = ({
  id,
  name,
  value,
  defaultValue,
  options,
  placeholder,
  invalid,
  disabled,
  searchable,
  className = "",
  style,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-invalid": ariaInvalid,
  onChange,
  onValueChange,
}) => {
  const combinedOptions =
    placeholder !== undefined
      ? [{ value: "", label: placeholder }, ...options]
      : options;

  return (
    <CustomDropdown
      id={id}
      name={name}
      value={value}
      defaultValue={defaultValue}
      options={combinedOptions}
      placeholder={placeholder}
      invalid={Boolean(invalid || (ariaInvalid && ariaInvalid !== "false"))}
      disabled={disabled}
      searchable={searchable}
      className={className}
      style={style}
      ariaLabel={ariaLabel}
      ariaLabelledBy={ariaLabelledBy}
      onChange={(nextValue) => {
        onValueChange?.(nextValue);
        if (onChange) {
          onChange({
            target: { value: nextValue, name: name ?? "", id: id ?? "" },
            currentTarget: { value: nextValue, name: name ?? "", id: id ?? "" },
          } as React.ChangeEvent<HTMLSelectElement>);
        }
      }}
    />
  );
};

export interface MultiSelectProps {
  options: SelectOption[];
  value: string[];
  onChange: (next: string[]) => void;
  ariaLabel: string;
  disabled?: boolean;
}

export const MultiSelect: React.FC<MultiSelectProps> = ({
  options,
  value,
  onChange,
  ariaLabel,
  disabled,
}) => {
  const toggle = (optValue: string) => {
    if (disabled) return;
    if (value.includes(optValue)) {
      onChange(value.filter((v) => v !== optValue));
    } else {
      onChange([...value, optValue]);
    }
  };
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "var(--space-2)",
        padding: "var(--space-2)",
        border: "1px solid var(--border-input)",
        borderRadius: "var(--radius-md)",
        background: disabled ? "var(--bg-disabled)" : "var(--bg-input)",
      }}
    >
      {options.map((opt) => {
        const selected = value.includes(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled || opt.disabled}
            aria-pressed={selected}
            className={`cw-btn cw-btn-sm${selected ? " cw-btn-primary" : ""}`}
            onClick={() => toggle(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};

/* ── Checkbox, RadioGroup, Switch ────────────────────────────────────────── */
export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: string;
}

export const Checkbox: React.FC<CheckboxProps> = ({ label, id, ...rest }) => {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <label className="cw-check-label" htmlFor={fieldId}>
      <input {...rest} id={fieldId} type="checkbox" />
      <span>{label}</span>
    </label>
  );
};

export interface RadioGroupProps {
  name: string;
  options: Array<{ value: string; label: string; description?: string; disabled?: boolean }>;
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
}

export const RadioGroup: React.FC<RadioGroupProps> = ({
  name,
  options,
  value,
  onChange,
  ariaLabel,
}) => (
  <div role="radiogroup" aria-label={ariaLabel} style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
    {options.map((opt) => (
      <label key={opt.value} className="cw-check-label">
        <input
          type="radio"
          name={name}
          value={opt.value}
          checked={value === opt.value}
          disabled={opt.disabled}
          onChange={() => onChange(opt.value)}
        />
        <span>
          <span style={{ display: "block", color: "var(--text-heading)", fontWeight: "var(--weight-medium)" }}>
            {opt.label}
          </span>
          {opt.description && <span className="cw-hint">{opt.description}</span>}
        </span>
      </label>
    ))}
  </div>
);

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}

export const Switch: React.FC<SwitchProps> = ({ checked, onChange, label, disabled }) => (
  <label style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", cursor: disabled ? "not-allowed" : "pointer" }}>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`cw-switch${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="cw-switch-thumb" />
    </button>
    <span style={{ fontSize: "var(--text-base)", color: "var(--text-primary)" }}>{label}</span>
  </label>
);
