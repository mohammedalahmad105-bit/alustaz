import { h } from './ui.js';
const s = (t, a, ...k) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); for (const x in a) e.setAttribute(x, a[x]); e.append(...k); return e; };
let tip; const show = (e, t) => { tip?.remove(); tip = h('div', { class: 'tip' }, t); document.body.append(tip); const r = tip.getBoundingClientRect(); tip.style.left = Math.min(innerWidth - r.width - 6, e.clientX + 12) + 'px'; tip.style.top = Math.max(4, e.clientY - r.height - 10) + 'px'; }; const hide = () => { tip?.remove(); tip = null; };
const nice = m => { if (m <= 0) return 1; const p = 10 ** Math.floor(Math.log10(m / 4)); return [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x * 4 >= m); };
const MONTHS = ['ك2', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'ت1', 'ت2', 'ك1'];
const compact = v => v >= 1e9 ? v / 1e9 + 'B' : v >= 1e6 ? v / 1e6 + 'M' : v >= 1e4 ? v / 1e3 + 'K' : v.toLocaleString('en');
export function columns(rows, series, label, fmt) {
  const W = 760, H = 250, L = 52, B = 28, T = 12, step = nice(Math.max(...rows.flatMap(r => series.map(x => r[x[0]])))), max = step * 4, y = v => H - B - Math.max(v, 0) / max * (H - B - T), bw = (W - L - 8) / rows.length, w = Math.min(20, bw / series.length - 5);
  const g = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': series.map(x => x[1]).join(' و'), style: 'display:block;padding:0 8px;direction:ltr' });
  for (let i = 0; i <= 4; i++) g.append(s('line', { x1: L, x2: W - 4, y1: y(i * step), y2: y(i * step), stroke: 'var(--rule)' }), s('text', { x: L - 8, y: y(i * step) + 4, 'text-anchor': 'end' }, compact(i * step)));
  rows.forEach((r, i) => { const cx = L + bw * (i + .5), all = w * series.length + 2 * (series.length - 1);
    series.forEach(([k, , c], j) => { const v = r[k]; if (v <= 0) return; const x = cx - all / 2 + j * (w + 2), t = y(v), hh = H - B - t, q = Math.min(4, hh); g.append(s('path', { d: `M${x} ${H - B}V${t + q}Q${x} ${t} ${x + q} ${t}H${x + w - q}Q${x + w} ${t} ${x + w} ${t + q}V${H - B}Z`, fill: c })); });
    g.append(s('text', { x: cx, y: H - 8, 'text-anchor': 'middle' }, MONTHS[+r.month.slice(5) - 1])); const hit = s('rect', { x: L + bw * i, y: T, width: bw, height: H - T, fill: 'transparent' }); hit.addEventListener('pointermove', e => show(e, label(r) + '\n' + series.map(x => `${x[1]}: ${fmt(r[x[0]])}`).join('\n'))); hit.addEventListener('pointerleave', hide); g.append(hit); });
  return g;
}
export function hbars(rows, fmt) { const m = Math.max(...rows.map(r => r.sales), 1); return h('div', { class: 'hb' }, rows.flatMap(r => [h('span', null, r.label), h('i', { style: `width:${Math.max(r.sales, 0) / m * 100}%`, onpointermove: e => show(e, r.label + '\n' + fmt(r.sales)), onpointerleave: hide }), h('span', { class: 'n' }, fmt(r.sales))])); }
