/**
 * Chey Society's own drawings: her mark (a red skyline on the horizon over an
 * open eye) and the night skyline the page stands on. Both are drawn here, not
 * traced from a photo or a real building's logo.
 */

export function CheyMark({ className, title = "Chey Society" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 240 160" className={className} role="img" aria-label={title}>
      <g fill="#e0182d">
        <rect x="34" y="70" width="16" height="30" />
        <rect x="52" y="54" width="18" height="46" />
        <rect x="72" y="62" width="12" height="38" />
        <rect x="86" y="34" width="22" height="66" />
        <rect x="91" y="24" width="12" height="12" />
        <rect x="95" y="8" width="4" height="18" />
        <rect x="110" y="58" width="14" height="42" />
        <polygon points="126,100 126,42 138,28 150,42 150,100" />
        <rect x="137" y="12" width="3" height="18" />
        <rect x="152" y="50" width="16" height="50" />
        <rect x="170" y="66" width="14" height="34" />
        <rect x="186" y="76" width="18" height="24" />
        <rect x="24" y="100" width="192" height="4" />
      </g>
      <g fill="#0a0a0b" opacity="0.85">
        <rect x="92" y="44" width="3" height="5" />
        <rect x="99" y="56" width="3" height="5" />
        <rect x="58" y="66" width="3" height="5" />
        <rect x="157" y="62" width="3" height="5" />
        <rect x="134" y="54" width="3" height="5" />
      </g>
      <g className="chey-lid">
        <path
          d="M40 130 Q120 92 200 130 Q120 168 40 130Z"
          fill="none"
          stroke="#f2ece4"
          strokeWidth="7"
          strokeLinejoin="round"
        />
        <circle cx="120" cy="130" r="17" fill="#e0182d" />
        <circle cx="120" cy="130" r="7" fill="#0a0a0b" />
        <circle cx="126" cy="124" r="3" fill="#f2ece4" />
      </g>
    </svg>
  );
}

type Tower = { x: number; w: number; h: number; cap?: "spire" | "twin" | "step" | "point" };

/** Left to right across a 1440-wide night. A river cuts through at 600-660. */
const TOWERS: Tower[] = [
  { x: 0, w: 64, h: 90 },
  { x: 60, w: 50, h: 130 },
  { x: 106, w: 40, h: 160, cap: "point" },
  { x: 142, w: 62, h: 104 },
  { x: 200, w: 46, h: 186, cap: "step" },
  { x: 244, w: 54, h: 128 },
  { x: 294, w: 38, h: 172 },
  { x: 330, w: 50, h: 196, cap: "point" },
  { x: 378, w: 60, h: 112 },
  { x: 436, w: 74, h: 236, cap: "twin" },
  { x: 508, w: 56, h: 150 },
  { x: 560, w: 40, h: 176 },
  { x: 660, w: 48, h: 140 },
  { x: 706, w: 56, h: 206, cap: "point" },
  { x: 780, w: 66, h: 246, cap: "spire" },
  { x: 846, w: 62, h: 122 },
  { x: 906, w: 44, h: 162, cap: "step" },
  { x: 948, w: 72, h: 100 },
  { x: 1018, w: 38, h: 150 },
  { x: 1054, w: 64, h: 82 },
  { x: 1116, w: 34, h: 56 },
];

const HEIGHT = 300;

/** A small, fixed scatter of windows: the same on the server and in the browser. */
function windowsFor(tower: Tower, index: number) {
  const out: { x: number; y: number; red: boolean; flicker: boolean; delay: number }[] = [];
  const cols = Math.max(1, Math.floor((tower.w - 12) / 12));
  const rows = Math.floor((tower.h - 20) / 16);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const seed = (index * 97 + r * 31 + c * 17) % 23;
      if (seed > 3) continue;
      out.push({
        x: tower.x + 8 + c * 12,
        y: HEIGHT - tower.h + 14 + r * 16,
        red: seed === 0 || seed === 2,
        flicker: seed === 1 && r % 2 === 0,
        delay: 300 + ((index * 13 + r * 7 + c * 5) % 40) * 45,
      });
    }
  }
  return out;
}

export function CheySkyline({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 1440 ${HEIGHT}`}
      preserveAspectRatio="xMidYMax slice"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="chey-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0a0a0b" stopOpacity="0" />
          <stop offset="0.7" stopColor="#3a0710" stopOpacity="0.55" />
          <stop offset="1" stopColor="#7a0a14" stopOpacity="0.8" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="1440" height={HEIGHT} fill="url(#chey-sky)" />
      {/* The sun going down over the water, an open C. */}
      <circle
        cx="1290"
        cy="276"
        r="112"
        fill="none"
        stroke="#e0182d"
        strokeWidth="12"
        strokeDasharray="560 144"
        transform="rotate(28 1290 276)"
      />
      <g fill="#17171b">
        {TOWERS.map((tower) => {
          const top = HEIGHT - tower.h;
          const mid = tower.x + tower.w / 2;
          return (
            <g key={tower.x}>
              <rect x={tower.x} y={top} width={tower.w} height={tower.h} />
              {tower.cap === "point" ? (
                <polygon points={`${tower.x},${top + 1} ${mid},${top - 34} ${tower.x + tower.w},${top + 1}`} />
              ) : null}
              {tower.cap === "spire" ? <rect x={mid - 2} y={top - 60} width="4" height="60" /> : null}
              {tower.cap === "step" ? (
                <>
                  <rect x={tower.x + 6} y={top - 22} width={tower.w - 12} height="22" />
                  <rect x={tower.x + 14} y={top - 38} width={tower.w - 28} height="16" />
                </>
              ) : null}
              {tower.cap === "twin" ? (
                <>
                  <rect x={tower.x + 8} y={top - 26} width={tower.w - 16} height="26" />
                  <rect x={tower.x + 18} y={top - 44} width={tower.w - 36} height="18" />
                  <rect x={mid - 10} y={top - 84} width="4" height="40" />
                  <rect x={mid + 6} y={top - 84} width="4" height="40" />
                </>
              ) : null}
            </g>
          );
        })}
      </g>
      <rect x="600" y={HEIGHT - 10} width="60" height="10" fill="#3a0710" />
      <rect x="1150" y={HEIGHT - 8} width="290" height="8" fill="#1a0508" />
      <g>
        {TOWERS.flatMap((tower, index) =>
          windowsFor(tower, index).map((w) => (
            <rect
              key={`${w.x}-${w.y}`}
              x={w.x}
              y={w.y}
              width="5"
              height="7"
              fill={w.red ? "#e0182d" : "#f2ece4"}
              fillOpacity={w.red ? 0.9 : 0.55}
              className={w.flicker ? "chey-window flicker" : "chey-window"}
              style={{ animationDelay: `${w.delay}ms` }}
            />
          )),
        )}
      </g>
    </svg>
  );
}
