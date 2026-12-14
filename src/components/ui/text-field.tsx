import type { InputHTMLAttributes } from "react";

interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "className"> {
  id: string;
  label: string;
  error?: string;
  hint?: string;
}

export function TextField({
  id,
  label,
  error,
  hint,
  required,
  ...props
}: TextFieldProps) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-sm font-medium text-ink"
      >
        {label}
        {required ? <span className="ml-0.5 text-danger-fg">*</span> : null}
      </label>
      <input
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`block w-full rounded-lg border px-3 py-2 text-sm text-ink shadow-xs outline-none transition-colors placeholder:text-muted/70 focus:ring-2 ${
          error
            ? "border-danger-fg bg-danger-bg/50 focus:border-danger-fg focus:ring-danger-fg/20"
            : "border-border-strong bg-surface focus:border-terracotta focus:ring-terracotta/20"
        } disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:text-muted`}
        {...props}
      />
      {hint && !error ? (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-danger-fg">
          {error}
        </p>
      ) : null}
    </div>
  );
}
