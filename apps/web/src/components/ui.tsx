import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { formatNumber, parseNumber } from '../lib/form-helpers.js';
import { Icon } from './icons.js';
import type { IconName } from './icons.js';

// ------------------------------------------------------------------ buttons

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'accent' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  block?: boolean;
};

export function Button({
  variant = 'default',
  size = 'md',
  icon,
  loading,
  block,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  const cls = [
    'btn',
    variant !== 'default' ? variant : '',
    size === 'sm' ? 'sm' : '',
    block ? 'block' : '',
    !children ? 'icon' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type="button" {...rest} className={cls} disabled={disabled || loading}>
      {loading ? (
        <span className="spinner" aria-hidden="true" />
      ) : icon ? (
        <Icon name={icon} size={size === 'sm' ? 15 : 17} />
      ) : null}
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ fields

export function Field({
  label,
  hint,
  error,
  hintTone,
  children,
  htmlFor,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  hintTone?: 'warn' | 'bad';
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="field">
      {label ? <label htmlFor={htmlFor}>{label}</label> : null}
      {children}
      {error ? (
        <div className="error" role="alert">
          {error}
        </div>
      ) : hint ? (
        <div className={`hint ${hintTone ?? ''}`}>{hint}</div>
      ) : null}
    </div>
  );
}

/** A labelled text input / textarea with a stable id. */
export function TextField({
  label,
  value,
  onChange,
  hint,
  error,
  multiline,
  rows,
  placeholder,
  type = 'text',
  maxLength,
  autoComplete,
  hintTone,
  disabled,
  onCommit,
}: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  /** Called with the final text when the field loses focus. */
  onCommit?: (v: string) => void;
  hint?: ReactNode;
  error?: ReactNode;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  type?: string;
  maxLength?: number;
  autoComplete?: string;
  hintTone?: 'warn' | 'bad';
  disabled?: boolean;
}) {
  const id = useId();
  const cls = `${multiline ? 'textarea' : 'input'}${error ? ' invalid' : ''}`;
  return (
    <Field label={label} hint={hint} error={error} hintTone={hintTone} htmlFor={id}>
      {multiline ? (
        <textarea
          id={id}
          className={cls}
          value={value}
          rows={rows ?? 3}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onCommit?.(e.target.value)}
        />
      ) : (
        <input
          id={id}
          className={cls}
          type={type}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete={autoComplete}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onCommit?.(e.target.value)}
        />
      )}
    </Field>
  );
}

/**
 * Number input that lets people type freely ("1," on the way to "1,5") and only reports a value
 * when the text is a valid number inside [min, max]. Empty reports `undefined` when allowed.
 */
export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  suffix,
  hint,
  error,
  allowEmpty,
  placeholder,
  decimals = 2,
}: {
  label: ReactNode;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  min?: number;
  max?: number;
  suffix?: string;
  hint?: ReactNode;
  error?: ReactNode;
  allowEmpty?: boolean;
  placeholder?: string;
  decimals?: number;
}) {
  const id = useId();
  const [text, setText] = useState(formatNumber(value, decimals));
  const [focused, setFocused] = useState(false);
  // follow outside changes (undo, selecting another scene) unless the user is typing
  useEffect(() => {
    if (!focused) setText(formatNumber(value, decimals));
  }, [value, focused, decimals]);
  const parsed = parseNumber(text);
  const outOfRange =
    parsed !== undefined &&
    ((min !== undefined && parsed < min) || (max !== undefined && parsed > max));
  const bad =
    (text.trim() !== '' && (parsed === undefined || outOfRange)) ||
    (text.trim() === '' && !allowEmpty);
  const range =
    min !== undefined && max !== undefined
      ? `Từ ${formatNumber(min)} đến ${formatNumber(max)}`
      : undefined;
  return (
    <Field label={label} hint={hint ?? (bad ? range : undefined)} error={error} htmlFor={id}>
      <div className="input-group">
        <input
          id={id}
          className={`input${bad || error ? ' invalid' : ''}`}
          inputMode="decimal"
          value={text}
          placeholder={placeholder}
          aria-invalid={bad || error ? true : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setText(formatNumber(value, decimals));
          }}
          onChange={(e) => {
            const t = e.target.value;
            setText(t);
            if (t.trim() === '') {
              if (allowEmpty) onChange(undefined);
              return;
            }
            const n = parseNumber(t);
            if (n === undefined) return;
            if ((min !== undefined && n < min) || (max !== undefined && n > max)) return;
            onChange(n);
          }}
        />
        {suffix ? <span className="suffix">{suffix}</span> : null}
      </div>
    </Field>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  error,
  disabled,
}: {
  label: ReactNode;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  hint?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} hint={hint} error={error} htmlFor={id}>
      <select
        id={id}
        className={`select${error ? ' invalid' : ''}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Switch({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="track" />
      <span>{children}</span>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ feedback

export function Banner({
  kind = 'info',
  title,
  children,
  onClose,
  actions,
}: {
  kind?: 'info' | 'warn' | 'error' | 'success';
  title?: ReactNode;
  children?: ReactNode;
  onClose?: () => void;
  actions?: ReactNode;
}) {
  const icon: IconName =
    kind === 'error' || kind === 'warn' ? 'alert' : kind === 'success' ? 'check' : 'info';
  return (
    <div className={`banner ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon name={icon} size={18} />
      <div className="body">
        {title ? <strong>{title}</strong> : null}
        {children ? <div>{children}</div> : null}
        {actions ? (
          <div className="row wrap" style={{ marginTop: 8 }}>
            {actions}
          </div>
        ) : null}
      </div>
      {onClose ? (
        <Button variant="ghost" size="sm" icon="x" aria-label="Đóng" onClick={onClose} />
      ) : null}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="row" role="status">
      <span className="spinner" aria-hidden="true" />
      {label ? <span className="muted">{label}</span> : <span className="sr-only">Đang tải</span>}
    </span>
  );
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

// ------------------------------------------------------------------ modal

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`modal${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        tabIndex={-1}
      >
        <header>
          <h2>{title}</h2>
          <Button variant="ghost" icon="x" aria-label="Đóng" onClick={onClose} />
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ toasts

interface Toast {
  id: number;
  kind: 'info' | 'error';
  text: string;
}
const ToastContext = createContext<(text: string, kind?: 'info' | 'error') => void>(
  () => undefined,
);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const counter = useRef(0);
  const push = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    const id = ++counter.current;
    setItems((cur) => [...cur.slice(-3), { id, kind, text }]);
    setTimeout(
      () => setItems((cur) => cur.filter((t) => t.id !== id)),
      kind === 'error' ? 9000 : 4000,
    );
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span style={{ flex: 1 }}>{t.text}</span>
            <button
              type="button"
              aria-label="Đóng"
              onClick={() => setItems((cur) => cur.filter((x) => x.id !== t.id))}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ------------------------------------------------------------------ popover (closes on outside click / Escape)

export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}
