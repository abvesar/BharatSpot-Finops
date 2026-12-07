interface AppFooterProps {
  usdToInr: number;
}

export function AppFooter({ usdToInr }: AppFooterProps) {
  return (
    <footer className="app-footer">
      <span>
        BharatSpot FinOps · India Cloud Pricing &amp; Spot SLA Optimizer (AWS, Azure, GCP) ·
        Simulated benchmark telemetry
      </span>
      <span>
        FX Reference: 1 USD = ₹{usdToInr.toFixed(2)} · Billing Horizon: 720h (30 days) · All
        timestamps in IST
      </span>
    </footer>
  );
}
