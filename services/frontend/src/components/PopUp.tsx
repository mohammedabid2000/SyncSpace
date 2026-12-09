import { useEffect, useEffectEvent, useId, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import IconButton from "./IconButton";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

interface PopUpProps {
  showPopUp: boolean;
  closePopUp: () => void;
  title?: string;
  children: ReactNode;
}

function PopUp({ showPopUp, closePopUp, title, children }: PopUpProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const titleId = useId();
  const handleClose = useEffectEvent(closePopUp);

  useEffect(() => {
    if (!showPopUp) return;
    const opener = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    if (!card) return;


    (card.querySelector<HTMLElement>("input, select, textarea") ?? card.querySelector<HTMLElement>(FOCUSABLE))?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleClose();
      if (event.key !== "Tab") return;
      const focusable = [...card.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKey);

    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, [showPopUp]);

  if (!showPopUp) return null;

  return (
    <div onClick={closePopUp} className="fixed inset-0 z-50 flex items-center justify-center bg-secondary/60 p-4">
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        onClick={(event) => event.stopPropagation()}
        className="animate-pop relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-[0_16px_48px_rgb(13_36_52/18%)]"
      >
        <IconButton label="Close" variant="muted" size="sm" onClick={closePopUp} className="absolute end-4 top-[22px]">
          <X className="size-[18px]" aria-hidden="true" />
        </IconButton>

        {title && (
          <h2 id={titleId} className="pe-10 text-xl font-medium leading-7 text-secondary">
            {title}
          </h2>
        )}

        {children}
      </div>
    </div>
  );
}

export default PopUp;
