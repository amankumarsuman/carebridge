import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cx } from "../cx";
import { Button } from "./Button";
import { Icon } from "./Icon";

export function Textarea({
  label,
  error,
  className,
  id,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string | undefined }) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <div className="cb-field">
      <label className="cb-field__label" htmlFor={fieldId}>
        {label}
      </label>
      <textarea
        id={fieldId}
        className={cx("cb-input cb-textarea", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fieldId}-error` : undefined}
        {...rest}
      />
      {error ? (
        <p id={`${fieldId}-error`} className="cb-field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Checkbox({
  label,
  hint,
  error,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label: ReactNode;
  hint?: string;
  error?: string | undefined;
}) {
  const id = useId();
  return (
    <div className="cb-field">
      <label className="cb-check" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...rest}
        />
        <span>{label}</span>
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="cb-field__hint">
          {hint}
        </p>
      ) : null}
      {error ? <p className="cb-field__error">{error}</p> : null}
    </div>
  );
}

/** A list of short text entries (allergies, medications…). Add with Enter or the button; remove with the x on each tag. */
export function TagListField({
  label,
  values,
  onChange,
  addLabel,
  removeLabel,
  disabled,
}: {
  label: string;
  values: readonly string[];
  onChange(values: string[]): void;
  addLabel: string;
  removeLabel(value: string): string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const id = useId();
  const add = () => {
    const value = draft.trim();
    if (value && !values.includes(value)) onChange([...values, value]);
    setDraft("");
  };
  return (
    <div className="cb-field">
      <label className="cb-field__label" htmlFor={id}>
        {label}
      </label>
      <ul className="cb-tags" aria-label={label}>
        {values.map((value) => (
          <li key={value} className="cb-tag">
            {value}
            {!disabled ? (
              <button
                type="button"
                className="cb-tag__remove"
                aria-label={removeLabel(value)}
                onClick={() => onChange(values.filter((v) => v !== value))}
              >
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {!disabled ? (
        <div className="cb-tagadd">
          <input
            id={id}
            className="cb-input"
            value={draft}
            maxLength={200}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button variant="secondary" onClick={add} disabled={!draft.trim()}>
            {addLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function DescriptionList({
  items,
}: {
  items: readonly { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="cb-dl">
      {items.map((item) => (
        <div key={item.label} className="cb-dl__row">
          <dt>{item.label}</dt>
          <dd>{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
