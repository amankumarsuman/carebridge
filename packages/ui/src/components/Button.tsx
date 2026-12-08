import type { ButtonHTMLAttributes } from "react";
import { cx } from "../cx";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost";
  block?: boolean;
  loading?: boolean;
  /** Square button that holds only an icon. Requires an accessible `aria-label`. */
  iconOnly?: boolean;
}

export function Button({
  variant = "primary",
  block,
  loading,
  iconOnly,
  className,
  disabled,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "cb-btn",
        `cb-btn--${variant}`,
        block && "cb-btn--block",
        iconOnly && "cb-btn--icon",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="cb-spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
