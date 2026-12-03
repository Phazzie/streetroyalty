/**
 * The Chey Society wordmark: Big Shoulders letters with the first E drawn as an eye
 * (its middle arm is a small almond with a red iris). Built in code so it stays sharp.
 */
export function EyeE({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 66 100" className={className} overflow="visible" aria-hidden="true">
      <g fill="currentColor">
        <rect x="0" y="0" width="19" height="100" />
        <rect x="0" y="0" width="56" height="15" />
        <rect x="0" y="85" width="56" height="15" />
        <path d="M12 50 Q40 26 68 50 Q40 74 12 50Z" />
        <path d="M60 46 L76 36 L66 50Z" />
      </g>
      <path d="M24 50 Q41 36 58 50 Q41 64 24 50Z" fill="var(--chey-eye-white, #0a0a0b)" />
      <circle cx="41" cy="50" r="9" fill="#e0182d" />
      <circle cx="41" cy="50" r="3.8" fill="#0a0a0b" />
    </svg>
  );
}

export function CheyWordmark({ className, stacked = false }: { className?: string; stacked?: boolean }) {
  const eye = <EyeE className="mx-[0.03em] mb-[0.08em] inline-block h-[0.72em] w-auto" />;
  return (
    <span
      className={`inline-flex items-end font-black uppercase leading-none whitespace-nowrap ${stacked ? "flex-col items-center" : ""} ${className ?? ""}`}
      style={{ fontFamily: '"Big Shoulders Display", "Archivo Black", sans-serif' }}
      role="img"
      aria-label="Chey Society"
    >
      <span className="inline-flex items-end">
        CH{eye}Y
      </span>
      <span className={stacked ? "mt-1 text-[0.42em] tracking-[0.32em]" : "ml-[0.28em]"}>Society</span>
    </span>
  );
}
