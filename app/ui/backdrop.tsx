// Фон страницы (PLAN §6): мягкое свечение, линии-созвездия, мерцающие звёзды. Только SVG/CSS, без библиотек.
// Позиции из генератора с постоянным зерном: сервер и браузер рисуют одно и то же (без ошибки гидрации).
// Под prefers-reduced-motion всё неподвижно (globals.css).
function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}
const r = rng(19112026);
const STARS = Array.from({ length: 90 }, () => ({
  x: +(r() * 1600).toFixed(1), y: +(r() * 1000).toFixed(1), s: +(0.5 + r() * 1.3).toFixed(2),
  o: +(0.25 + r() * 0.55).toFixed(2), d: +(r() * 6).toFixed(2), t: +(3 + r() * 5).toFixed(2),
}));
// Созвездия: ломаные из 4–6 точек в свободных от текста зонах (края экрана).
const CONST: [number, number][][] = [
  [[60, 820], [180, 760], [300, 790], [410, 700], [520, 735]],
  [[1280, 90], [1370, 150], [1470, 110], [1540, 190]],
  [[1180, 860], [1300, 800], [1420, 850], [1500, 760], [1570, 820]],
  [[760, 40], [850, 95], [960, 60]],
];

export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <div className="glow glow-a" />
      <div className="glow glow-b" />
      <svg className="sky" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
        <g className="constellations">
          {CONST.map((pts, i) => (
            <g key={i} className="cst" style={{ animationDelay: `${i * 1.7}s` }}>
              <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="#3A4A6B" strokeWidth="1" />
              {pts.map(([x, y], k) => <circle key={k} cx={x} cy={y} r="2.2" fill="#8DB4FF" />)}
            </g>
          ))}
        </g>
        <g>
          {STARS.map((s, i) => (
            <circle key={i} className="star" cx={s.x} cy={s.y} r={s.s} fill="#C9D7FF"
              style={{ opacity: s.o, animationDelay: `${s.d}s`, animationDuration: `${s.t}s` }} />
          ))}
        </g>
      </svg>
    </div>
  );
}
