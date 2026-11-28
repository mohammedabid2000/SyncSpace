import { useEffect, useEffectEvent, useId, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import IconButton from "./IconButton";

// Everything that can receive keyboard focus inside the popup
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

interface PopUpProps {
  showPopUp: boolean;
  closePopUp: () => void;
  title?: string;
  children: ReactNode;
}

// Reusable popup (modal): a dark overlay + a centered card.
function PopUp({ showPopUp, closePopUp, title, children }: PopUpProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const titleId = useId();
  const handleClose = useEffectEvent(closePopUp);

  useEffect(() => {
    if (!showPopUp) return;
    const opener = document.activeElement as HTMLElement | null; // the button that opened the popup
    const card = cardRef.current;
    if (!card) return;


    // 1. Move focus inside: the first field if there is one, otherwise the first button
    //    (popups don't use autoFocus, so "opener" above is still the button that opened it)
    (card.querySelector<HTMLElement>("input, select, textarea") ?? card.querySelector<HTMLElement>(FOCUSABLE))?.focus();

    // 2. Don't let the page behind scroll
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // 3. Escape closes — Tab / Shift+Tab loop inside the popup (focus trap)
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

    // When the popup closes: undo everything and give focus back to the opener
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, [showPopUp]);

  if (!showPopUp) return null;

  return (
    // Dark overlay covering the whole page — clicking it closes the popup
    <div onClick={closePopUp} className="fixed inset-0 z-50 flex items-center justify-center bg-secondary/60 p-4">
      {/* The card — stopPropagation: clicking INSIDE the card must not close it */}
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
