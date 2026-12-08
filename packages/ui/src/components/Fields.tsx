import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { cx } from "../cx";

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
}

export function TextField({ label, error, id, className, ...rest }: TextFieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const errorId = `${inputId}-error`;
  return (
    <div className="cb-field">
      <label className="cb-field__label" htmlFor={inputId}>
        {label}
      </label>
      <input
        id={inputId}
        className={cx("cb-input", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        {...rest}
      />
      {error ? (
        <p id={errorId} className="cb-field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  /** Hide the visible label (it stays available to assistive technology). */
  hideLabel?: boolean;
  compact?: boolean;
  children: ReactNode;
}

export function Select({
  label,
  hideLabel,
  compact,
  id,
  className,
  children,
  ...rest
}: SelectProps) {
  const generated = useId();
  const selectId = id ?? generated;
  return (
    <div className="cb-field">
      <label
        className={cx("cb-field__label", hideLabel && "cb-visually-hidden")}
        htmlFor={selectId}
      >
        {label}
      </label>
      <select
        id={selectId}
        className={cx("cb-select", compact && "cb-select--compact", className)}
        {...rest}
      >
        {children}
      </select>
    </div>
  );
}
