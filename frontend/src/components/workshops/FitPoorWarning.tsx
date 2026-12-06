/** Minimal warning shown under a fit readout when the optimiser reported
 *  success but the residuals still carry structure (lag-1 autocorrelation
 *  > 0.5, flagged server-side as `systematic_residual`). Additive to the
 *  "(not converged)" note — it never replaces or implies `success`. */
export function FitPoorWarning({
  systematic,
  lag1,
}: {
  systematic?: boolean;
  lag1?: number | null;
}) {
  if (!systematic) return null;
  return (
    <div
      className="fvd-ws-note"
      role="status"
      title={
        lag1 != null
          ? `Lag-1 autocorrelation of the residuals: ${lag1.toFixed(2)} (white noise ≈ 0)`
          : undefined
      }
    >
      ⚠ Fit may be poor: residuals show a systematic pattern
    </div>
  );
}
