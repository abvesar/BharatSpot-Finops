import { useEffect, useRef } from "react";

interface ClipboardToastProps {
  message: string | null;
  onDismiss: () => void;
}

export function ClipboardToast({ message, onDismiss }: ClipboardToastProps) {
  const toastRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = toastRef.current as (HTMLDivElement & {
      showPopover?: () => void;
      hidePopover?: () => void;
    }) | null;
    if (!el) return;

    const hasPopover = typeof el.showPopover === "function";
    if (message) {
      if (hasPopover) {
        try {
          if (!el.matches(":popover-open")) el.showPopover?.();
        } catch {
          // Ignore popover state mismatch
        }
      }
      const timer = window.setTimeout(() => {
        onDismiss();
      }, 4000);
      return () => window.clearTimeout(timer);
    } else if (hasPopover) {
      try {
        if (el.matches(":popover-open")) el.hidePopover?.();
      } catch {
        // Ignore popover state mismatch
      }
    }
  }, [message, onDismiss]);

  if (!message) return null;

  return (
    <div
      ref={toastRef}
      {...({ popover: "manual" } as Record<string, string>)}
      className="clipboard-toast"
      role="status"
      aria-live="polite"
    >
      <div className="clipboard-toast-inner">
        <span className="clipboard-toast-icon" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8.5l3 3 6-6.5" />
          </svg>
        </span>
        <span className="clipboard-toast-text">{message}</span>
        <button
          type="button"
          className="clipboard-toast-close"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
    </div>
  );
}
