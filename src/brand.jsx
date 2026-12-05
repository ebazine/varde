import React from 'react';

// Varde – the cairn mark. Four fell slabs, the capstone in map-lichen green.
// A varde (Norwegian, Danish; Swedish "röse") is a cairn that marks a path across open fells.
const SLABS = [
  '11,58 12.5,50 30,47.5 52,49.5 53.5,58',
  '16.5,44.5 18.5,38 36,35.5 48,37.5 47.5,44.5',
  '19.5,32.5 21.5,26.5 38,24.5 44.5,27 43.5,32.5',
  '25,21.5 27.5,15 36,13 40.5,16 39.5,21.5',
];

const TONES = {
  ink: ['var(--brand-slab)', 'var(--brand-lichen)'],
  light: ['#f3f6f1', '#c9ce5a'],
  mono: ['currentColor', 'currentColor'],
};

export function Cairn({ size = 28, tone = 'ink', title = null, style }) {
  const [slab, cap] = TONES[tone] || TONES.ink;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} style={style}>
      {title && <title>{title}</title>}
      <g transform="translate(0,-3.5)">
        {SLABS.map((p, i) => {
          const c = i === SLABS.length - 1 ? cap : slab;
          return <polygon key={p} points={p} fill={c} stroke={c} strokeWidth="1.6" strokeLinejoin="round" />;
        })}
      </g>
    </svg>
  );
}

export function Wordmark({ size = 30, sub = null, tone = 'ink' }) {
  return (
    <div className="wordmark">
      <Cairn size={size} tone={tone} />
      <div>
        <b>Varde</b>
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

// A small cairn drawn at x,y (bottom centre) with a given scale and colour.
function SmallCairn({ x, y, s, fill, cap }) {
  return (
    <g transform={`translate(${x - 32 * s},${y - 58 * s}) scale(${s})`}>
      {SLABS.map((p, i) => <polygon key={p} points={p} fill={i === SLABS.length - 1 ? cap : fill} stroke={i === SLABS.length - 1 ? cap : fill} strokeWidth={1.6} strokeLinejoin="round" />)}
    </g>
  );
}

// About page: a trail of cairns across the fell, each built within sight of the next.
export function FellScene() {
  return (
    <svg className="fell-scene" viewBox="0 0 1200 340" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path d="M0 214 C130 188 238 176 352 190 C470 205 548 166 676 160 C812 154 918 190 1032 184 C1104 180 1160 170 1200 166 L1200 340 L0 340 Z" fill="var(--scene-far)" />
      <path d="M0 262 C120 246 246 236 380 246 C520 257 610 226 742 222 C880 218 980 246 1200 236 L1200 340 L0 340 Z" fill="var(--scene-mid)" />
      <path d="M0 306 C160 296 330 300 520 298 C700 296 800 282 900 280 C1010 278 1110 292 1200 290 L1200 340 L0 340 Z" fill="var(--scene-near)" />
      <path d="M884 282 C820 270 760 244 700 226 C640 210 560 206 470 196 C410 190 380 184 352 182" fill="none" stroke="var(--scene-trail)" strokeWidth="2" strokeDasharray="1 8" strokeLinecap="round" />
      <SmallCairn x={350} y={186} s={0.38} fill="var(--scene-cairn-far)" cap="var(--scene-cairn-far)" />
      <SmallCairn x={690} y={226} s={0.72} fill="var(--scene-cairn-mid)" cap="var(--scene-cairn-mid)" />
      <SmallCairn x={900} y={286} s={2.35} fill="var(--brand-slab)" cap="var(--brand-lichen)" />
    </svg>
  );
}
