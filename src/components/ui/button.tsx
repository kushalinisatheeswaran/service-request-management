import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  pending?: boolean;
  pendingText?: string;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-terracotta text-white shadow-xs hover:bg-terracotta-hover focus-visible:ring-terracotta disabled:bg-border-strong disabled:text-muted",
  secondary:
    "border border-border-strong bg-surface text-ink shadow-xs hover:bg-surface-subtle focus-visible:ring-terracotta disabled:bg-surface-subtle disabled:text-muted",
  ghost:
    "text-ink hover:bg-surface-subtle focus-visible:ring-terracotta disabled:text-muted",
};

export function Button({
  variant = "primary",
  pending = false,
  pendingText,
  disabled,
  type = "button",
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={Boolean(disabled || pending)}
      aria-busy={pending ? true : undefined}
      className={`inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    >
      {pending ? (pendingText ?? "Working...") : children}
    </button>
  );
}
