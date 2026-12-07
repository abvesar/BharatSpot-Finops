import { useEffect, useRef } from "react";

interface MethodologyModalProps {
  open: boolean;
  onClose: () => void;
}

export function MethodologyModal({ open, onClose }: MethodologyModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    if ("closedBy" in HTMLDialogElement.prototype) {
      return () => {
        dialog.removeEventListener("close", handleClose);
      };
    }

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      className="methodology-dialog"
      aria-labelledby="methodology-dialog-title"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id="methodology-dialog-title" className="dialog-title">
          Simulation &amp; FinOps Methodology
        </h1>
        <form method="dialog">
          <button type="submit" className="secondary-btn compact-btn" autoFocus>
            Close
          </button>
        </form>
      </div>

      <div className="dialog-body">
        <section className="dialog-section">
          <h2>1. Simulated Cloud Pricing Telemetry</h2>
          <p>
            This hosted edition uses deterministic benchmark tables for AWS, Azure, and GCP across 6
            India regions (Mumbai, Hyderabad, Pune, Chennai, Delhi NCR) and 3 US reference regions,
            plus an Ornstein-Uhlenbeck mean-reverting spot volatility stream.
          </p>
        </section>

        <section className="dialog-section">
          <h2>2. Normalized Compute Cost</h2>
          <p>
            Vendor SKUs are parsed via regex ETL and compared per capacity unit using{" "}
            <code>Spot ($/hr) / (vCPU + 0.25 × RAM_GB)</code>. Malformed vendor rows are filtered
            and tracked in the Schema Normalization Rate metric.
          </p>
        </section>

        <section className="dialog-section">
          <h2>3. 10,000-Run Monte Carlo SLA Engine</h2>
          <p>
            For each SKU, the optimizer sweeps Spot allocations from 100% down to 0% in 10%
            increments over a 720-hour (30-day) window. Hourly eviction risk scales with 48h price
            delta volatility (σ) and Spot ratio, selecting the lowest-cost mix that stays within
            your SLA breach probability and downtime cap.
          </p>
        </section>
      </div>
    </dialog>
  );
}
