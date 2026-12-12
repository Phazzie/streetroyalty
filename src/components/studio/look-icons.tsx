/** Line icons on a 16 by 16 grid: the inspector's look toggles, the layer list and the stage's lock badge. */
export const LOOK_ICONS = {
  flipX: "M8 1.5v13M6 4.5L2 8l4 3.5zM10 4.5L14 8l-4 3.5z",
  flipY: "M1.5 8h13M4.5 6L8 2l3.5 4zM4.5 10L8 14l3.5-4z",
  locked: "M3.5 7.5h9v6.5h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5",
  unlocked: "M3.5 7.5h9v6.5h-9zM5.5 7.5V5a2.5 2.5 0 0 1 4.9-.7",
  shown: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z",
  hidden: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM2.5 2.5l11 11",
} as const;

export type LookIconName = keyof typeof LOOK_ICONS;

export function LookIcon({ name, className = "size-4" }: { name: LookIconName; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
      <path d={LOOK_ICONS[name]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
