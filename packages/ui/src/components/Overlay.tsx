import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "../cx";
import { Button } from "./Button";
import { Icon } from "./Icon";

export interface OverlayProps {
  open: boolean;
  onClose(): void;
  title: string;
  closeLabel: string;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Modal built on the native <dialog>: focus is trapped, Escape closes, and the page behind is inert.
 * `variant="drawer"` slides in from the inline-end edge (left in right-to-left languages) and fills the screen on phones.
 */
function Overlay({
  open,
  onClose,
  title,
  closeLabel,
  children,
  footer,
  variant,
}: OverlayProps & { variant: "dialog" | "drawer" }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      // jsdom (tests) has no showModal; the open attribute is a faithful fallback there.
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={cx("cb-overlay", `cb-overlay--${variant}`)}
      aria-labelledby="cb-overlay-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose(); // click on the backdrop
      }}
    >
      {open ? (
        <div className="cb-overlay__panel">
          <header className="cb-overlay__header">
            <h2 id="cb-overlay-title">{title}</h2>
            <Button variant="ghost" iconOnly aria-label={closeLabel} onClick={onClose}>
              <Icon name="close" />
            </Button>
          </header>
          <div className="cb-overlay__body">{children}</div>
          {footer ? <footer className="cb-overlay__footer">{footer}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export const Dialog = (props: OverlayProps) => <Overlay {...props} variant="dialog" />;
export const Drawer = (props: OverlayProps) => <Overlay {...props} variant="drawer" />;
