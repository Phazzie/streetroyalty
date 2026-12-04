/**
 * The Chey Society mark: "CH" in a lipstick scrawl with her mascara eye after the H
 * (C, H, eye reads as "Chey"). The artwork is a traced vector in /public/chey/chy-logo.svg,
 * drawn for dark backgrounds (the eye has a bone keyline so the lashes read on black).
 */
export function CheyWordmark({ className, stacked = false }: { className?: string; stacked?: boolean }) {
  return (
    <span
      className={`inline-flex leading-none whitespace-nowrap ${stacked ? "flex-col items-center gap-1" : "items-center gap-[0.3em]"} ${className ?? ""}`}
      role="img"
      aria-label="Chey Society"
    >
      <img src="/chey/chy-logo.svg" alt="" width={660} height={260} className="h-[1.8em] w-auto" />
      <span
        className={`font-black uppercase text-fg/80 ${stacked ? "text-[0.42em] tracking-[0.32em]" : "text-[0.5em] tracking-[0.24em]"}`}
        style={{ fontFamily: '"Big Shoulders Display", "Archivo Black", sans-serif' }}
      >
        Society
      </span>
    </span>
  );
}
