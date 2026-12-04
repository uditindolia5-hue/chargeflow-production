export function LoadingDots({ label = "Loading ChargeFlow" }: { label?: string }) {
  return <div className="chargeflow-loader" role="status" aria-live="polite" aria-label={label}><div className="loader-mark">✦</div><span>{label}</span><div className="loader-dots" aria-hidden="true"><i /><i /><i /></div></div>;
}
