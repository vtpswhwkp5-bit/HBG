// 靜態心電圖產生器：給 rhythm 代碼，回傳一段 6 秒的 SVG 心電圖
export const RHYTHMS = {
  nsr: "正常竇性心律", stach: "竇性心搏過速", sbrady: "竇性心搏過緩", af: "心房顫動 (AF)",
  afl: "心房撲動 (AFL)", vt: "心室頻脈 (VT)", vf: "心室顫動 (VF)", tdp: "Torsades de Pointes",
  asys: "心搏停止 (Asystole)", avb1: "一度房室傳導阻斷", avb3: "三度房室傳導阻斷",
  stemi: "ST 段上升 (STEMI)", paced: "節律器心律", bigem: "心室早期收縮二聯律"
};
const G = (t, c, w, a) => a * Math.exp(-((t - c) * (t - c)) / (2 * w * w));
const P2 = 2 * Math.PI;
function shape(b, t) {
  const T = b.t; let v = 0;
  if (b.k === "n") {
    if (b.pr) v += G(t, T - b.pr, .022, .13);
    v += G(t, T - .028, .008, -.09) + G(t, T, .010, 1) + G(t, T + .028, .009, -.24);
    v += G(t, T + Math.min(.3, b.rr * .38 + .06), .045, b.st ? .6 : .26);
    if (b.st) v += G(t, T + .13, .065, .5);
  } else {
    if (b.k === "p") v += G(t, T - .045, .004, 1.3);
    v += G(t, T, .032, 1.05) + G(t, T + .075, .03, -.38) + G(t, T + .34, .065, -.32);
  }
  return v;
}
const RD = {
  nsr: { gen: r => ({ k: "n", pr: .16, rr: .86 + (r() - .5) * .04 }) },
  stach: { gen: () => ({ k: "n", pr: .13, rr: .45 }) },
  sbrady: { gen: () => ({ k: "n", pr: .17, rr: 1.5 }) },
  avb1: { gen: () => ({ k: "n", pr: .34, rr: .95 }) },
  stemi: { gen: () => ({ k: "n", pr: .16, rr: .8, st: 1 }) },
  af: { gen: r => ({ k: "n", rr: .38 + r() * .72 }), base: t => .045 * Math.sin(P2 * 6.3 * t) + .035 * Math.sin(P2 * 8.1 * t + 1) + .025 * Math.sin(P2 * 4.7 * t + 2) },
  afl: { gen: () => ({ k: "n", rr: .8 }), base: t => .17 * (.5 - ((t * 5) % 1)) },
  vt: { gen: () => ({ k: "w", rr: .36 }) },
  bigem: { gen: (r, s) => { s.i = (s.i || 0) + 1; return s.i % 2 ? { k: "n", pr: .16, rr: .5 } : { k: "w", rr: 1.1 }; } },
  paced: { gen: () => ({ k: "p", rr: .857 }) },
  avb3: { gen: () => ({ k: "w", rr: 1.75 }), p: .72 },
  vf: { none: 1, base: t => .42 * Math.sin(P2 * 4.6 * t + .9 * Math.sin(1.3 * t)) * (.55 + .45 * Math.sin(P2 * .37 * t)) + .16 * Math.sin(P2 * 7.1 * t + .5) },
  tdp: { none: 1, base: t => .95 * Math.sin(P2 * 4 * t) * Math.sin(P2 * .2 * t + .3) + .05 * Math.sin(P2 * 9 * t) },
  asys: { none: 1, base: t => .025 * Math.sin(P2 * .3 * t) + .008 * Math.sin(P2 * 3.7 * t) }
};
export function ecgSVG(key, dur = 6) {
  const R = RD[key]; if (!R) return "";
  let seed = 12345; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const beats = [], ps = [], st = {};
  if (!R.none) for (let t = .35; t < dur + 1;) { const b = R.gen(r, st); b.t = t; beats.push(b); t += b.rr; }
  if (R.p) for (let t = .15; t < dur + 1; t += R.p) ps.push(t);
  const W = 1200, H = 300, pps = W / dur, sc = H * .3, base = H * .62;
  let d = "";
  for (let i = 0; i <= dur * 250; i++) {
    const t = i / 250; let v = R.base ? R.base(t) : 0;
    for (const b of beats) if (Math.abs(t - b.t) < .8) v += shape(b, t);
    for (const p of ps) if (Math.abs(t - p) < .1) v += G(t, p, .022, .13);
    d += (i ? "L" : "M") + (t * pps).toFixed(1) + " " + (base - v * sc).toFixed(1);
  }
  return `<svg class="ecg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="心電圖">
<defs><pattern id="ecgS" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M12 0H0V12" fill="none" stroke="#0f3326" stroke-width="1"/></pattern>
<pattern id="ecgB" width="60" height="60" patternUnits="userSpaceOnUse"><rect width="60" height="60" fill="url(#ecgS)"/><path d="M60 0H0V60" fill="none" stroke="#1d5a43" stroke-width="1.5"/></pattern></defs>
<rect width="${W}" height="${H}" fill="#04100c"/><rect width="${W}" height="${H}" fill="url(#ecgB)"/>
<path class="trace" d="${d}" fill="none" stroke="#46e68a" stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
