export const S = { boot: null, dirty: false };
export const $ = (s, r = document) => r.querySelector(s);
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v; else if (['value', 'checked', 'disabled', 'selected'].includes(k)) e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  put(e, kids); return e;
}
export const put = (e, kids) => { for (const k of [kids].flat(9)) if (k != null && k !== false) e.append(k); return e; };
export const fill = (e, ...k) => { e.replaceChildren(); return put(e, k); };
export async function post(url, p) {
  const body = JSON.stringify(p ?? {}, (_, v) => { if (Number.isNaN(v)) throw new Error('توجد خانة فيها رقم غير مفهوم. راجع الأرقام التي أدخلتها'); return v; });
  let r; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alustaz': '1' }, body }); } catch { throw new Error('الخادم لا يستجيب. تأكد أن نافذة البرنامج مفتوحة'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || 'حدث خطأ'); e.code = j.code; if (j.code === 'AUTH' && S.boot) { await relogin(); return post(url, p); } throw e; } return j;
}
// انتهاء الجلسة أثناء العمل: يعيد الدخول فوق الشاشة نفسها كي لا يضيع السند المفتوح
let again;
const relogin = () => again ??= new Promise((ok, no) => {
  const o = { username: S.boot.user.username, password: '' }; let done = false;
  modal('انتهت الجلسة', close => h('form', { onsubmit: guard(async e => { e.preventDefault(); await post('/api/login', o); done = true; close(); }) }, h('p', null, `أدخل كلمة مرور ${S.boot.user.name} للمتابعة. ما كتبته على الشاشة باقٍ.`), field('كلمة المرور', inp(o, 'password', { type: 'password', dir: 'ltr', autocomplete: 'current-password' })), h('div', { class: 'end' }, h('button', { class: 'btn pri' }, 'متابعة'), btn('الدخول بمستخدم آخر', () => { S.dirty = false; location.reload(); }))), { onclose: () => { again = null; done ? ok() : no(new Error('انتهت الجلسة. سجّل الدخول للمتابعة')); } });
});
export const api = async (n, p) => (await post('/api/' + n, p)).data;
export const can = (...c) => { const k = S.boot.user.caps; return k[0] === '*' || c.some(x => k.includes(x)); };
export const cur = c => S.boot.currencies.find(x => x.code === (c || S.boot.base)) ?? { decimals: 2, code: c, rate: 1 };
export const fmt = (n, c) => { const d = cur(c).decimals; const v = Number(n) || 0; return (Object.is(v, -0) ? 0 : v).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(+v.toFixed(d)) ? 0 : d, maximumFractionDigits: d }); };
export const q3 = n => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
export const price = n => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 6 });
export const money = (n, c) => h('span', { class: n < 0 ? 'neg' : null }, fmt(n, c));
export const norm = s => String(s ?? '').toLowerCase().replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
export const num = v => { const n = Number(norm(v).replace(/[,٬\s]/g, '').replace('٫', '.')); return Number.isFinite(n) ? n : NaN; };
export const round = (v, c) => { const f = 10 ** cur(c).decimals; return Math.sign(v) * Math.round(Math.abs(v) * f + 1e-7) / f; };
export function toast(m, err) { const t = h('div', { class: 'toast' + (err ? ' err' : ''), role: err ? 'alert' : null }, m); $('#toasts').append(t); setTimeout(() => t.remove(), err ? 7000 : 2600); }
export const guard = f => async (...a) => { const b = a[0]?.currentTarget; const btn = b?.tagName === 'BUTTON' ? b : null; if (btn) btn.disabled = true; try { return await f(...a); } catch (e) { toast(e.message, 1); if (!e.code) console.error(e); } finally { if (btn) btn.disabled = false; } };
export const btn = (label, on, cls = '', key) => h('button', { class: 'btn ' + cls, type: 'button', onclick: guard(on) }, label, key && h('kbd', null, key));
export const link = (label, href, cls = '') => h('a', { class: 'btn ' + cls, href }, label);
export const field = (label, el, cls = '') => h('label', { class: 'f ' + cls }, label, el);
export const inp = (o, k, p = {}) => h('input', { value: o[k] ?? '', autocomplete: 'off', ...p, oninput: e => { o[k] = p.type === 'number' || p.num ? num(e.target.value) : e.target.value; S.dirty = S.dirty || !!p.mark; p.on?.(o[k]); } , inputmode: p.num ? 'decimal' : null, num: null, on: null, mark: null });
export const sel = (o, k, opts, on, p = {}) => { const e = h('select', { ...p, onchange: e => { const v = e.target.value; o[k] = v === '' ? null : typeof opts.find(x => String(x[0]) === v)?.[0] === 'number' ? Number(v) : v; on?.(o[k]); } }, opts.map(([v, t]) => h('option', { value: v ?? '' }, t))); e.value = o[k] ?? ''; return e; };
export const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: e => o[k] = e.target.checked }), label);

export function modal(title, body, { big, onclose } = {}) {
  const prev = document.activeElement; const close = () => { v.remove(); document.removeEventListener('keydown', esc); onclose?.(); prev?.focus?.(); };
  const esc = e => { if (e.key === 'Escape' && v === [...document.querySelectorAll('.veil')].at(-1)) { e.stopPropagation(); close(); } };
  const d = h('div', { class: 'dlg' + (big ? ' big' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'head' }, h('h1', null, title), h('button', { class: 'x', 'aria-label': 'إغلاق', onclick: close }, '×')));
  const v = h('div', { class: 'veil', onmousedown: e => { if (e.target === v) close(); } }, d); put(d, body(close)); $('#layer').append(v); document.addEventListener('keydown', esc);
  setTimeout(() => $('input:not([type=checkbox]),select,.pri', d)?.focus()); return close;
}
export const ask = (title, text, yes = 'تأكيد', bad) => new Promise(r => { let a = false; const c = modal(title, close => [h('p', null, text), h('div', { class: 'end' }, btn(yes, () => { a = true; close(); }, bad ? 'bad' : 'pri'), btn('إلغاء', () => close()))], { onclose: () => r(a) }); });
// نافذة إدخال عامة: save تُستدعى مع Enter أو زر الحفظ
export const formModal = (title, fields, save, o = {}) => modal(title, close => { const f = h('form', { onsubmit: guard(async e => { e.preventDefault(); const b = $('.pri', f); b.disabled = true; try { await save(); close(); toast('تم الحفظ'); } finally { b.disabled = false; } }) }, h('div', { class: 'form' }, fields), o.extra, h('div', { class: 'end' }, h('button', { class: 'btn pri' }, 'حفظ'), btn('إلغاء', close), o.del && btn('حذف', async () => { if (await ask('حذف', 'هل تريد الحذف نهائياً؟', 'حذف', 1)) { await o.del(); close(); toast('تم الحذف'); } }, 'bad'))); return f; }, o);

// حقل بحث منسدل: opts() تعيد [{id,label,sub,keys}]
export function combo({ opts, value, on, placeholder = '', create, exact, id, clear = true }) {
  let pop, list = [], at = 0; const find = v => opts().find(o => o.id === v);
  const show = v => { i.value = find(v)?.label ?? ''; };
  const hide = () => { pop?.remove(); pop = null; };
  const pick = o => { hide(); if (o.make) return create(o.make, v => { value = v; show(v); on(v); }); value = o.id; show(value); on(value); };
  const draw = () => {
    const words = norm(i.value).split(/\s+/).filter(Boolean); list = opts().filter(o => { const t = norm(o.label + ' ' + (o.sub ?? '') + ' ' + (o.keys ?? '')); return words.every(w => t.includes(w)); }).slice(0, 60);
    if (create && i.value.trim()) list.push({ make: i.value.trim(), label: `إضافة «${i.value.trim()}»`, sub: 'جديد' }); at = 0;
    if (!pop) { pop = h('div', { class: 'pop' }); document.body.append(pop); } const r = i.getBoundingClientRect(); pop.style.width = Math.max(r.width, 250) + 'px'; pop.style.left = Math.max(4, Math.min(r.right - Math.max(r.width, 250), innerWidth - 254)) + 'px'; if (r.bottom + 290 > innerHeight && r.top > 300) { pop.style.bottom = innerHeight - r.top + 2 + 'px'; pop.style.top = 'auto'; } else { pop.style.top = r.bottom + 2 + 'px'; pop.style.bottom = 'auto'; }
    fill(pop, list.length ? list.map((o, k) => h('div', { class: k === at ? 'on' : null, onmousedown: e => { e.preventDefault(); pick(o); } }, h('span', null, o.label), h('span', null, o.sub ?? ''))) : h('div', { class: 'mut' }, 'لا توجد نتائج'));
  };
  const i = h('input', { id, placeholder, autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false',
    onfocus: () => i.select(), onclick: () => pop || draw(), oninput: draw, onblur: () => { hide(); if (clear && !i.value.trim() && value) { value = null; on(null); } else show(value); },
    onkeydown: e => {
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); if (!pop) return draw(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % (list.length || 1);[...pop.children].forEach((c, k) => c.classList.toggle('on', k === at)); pop.children[at]?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'Enter') { const x = exact?.(i.value.trim()); if (x) { e.preventDefault(); hide(); value = x.id; show(value); on(value, x); } else if (pop && list[at] && i.value.trim()) { e.preventDefault(); pick(list[at]); } }
      else if (e.key === 'Escape' && pop) { e.stopPropagation(); hide(); show(value); } } });
  i.setValue = v => { value = v; show(v); }; show(value); return i;
}
// داخل النماذج: Enter ينقل إلى الحقل التالي
export function enterNav(root, onEnd) { root.addEventListener('keydown', e => { if (e.key !== 'Enter' || !e.target.matches('input,select') || e.defaultPrevented) return; e.preventDefault(); const L = [...root.querySelectorAll('input:not(:disabled),select')].filter(x => x.offsetParent); const n = L[L.indexOf(e.target) + 1]; if (n) { n.focus(); n.select?.(); } else onEnd?.(); }); }
export const accOpts = (f = () => true) => () => S.boot.accounts.filter(a => !a.is_group && a.active && f(a)).map(a => ({ id: a.id, label: a.name, sub: a.code + (a.currency ? ' ' + a.currency : '') }));
export const partyOpts = k => () => S.boot.parties.filter(p => p.kind === k && p.active).map(p => ({ id: p.id, label: p.name, sub: p.phone || p.code }));
export const itemOpts = f => () => S.boot.items.filter(i => i.active && (!f || f(i))).map(i => ({ id: i.id, label: i.name, sub: i.kind === 'stock' ? `${q3(i.qty)} ${i.units[0].name}` : 'خدمة', keys: i.code + ' ' + i.units.map(u => u.barcode ?? '').join(' ') }));
export const barcode = t => { if (!t) return null; for (const i of S.boot.items) if (i.active) { const u = i.units.find(u => u.barcode === t); if (u) return { id: i.id, unit: u.name }; } const c = S.boot.items.find(i => i.code === t && i.active); return c ? { id: c.id } : null; };
export const curOpts = () => S.boot.currencies.map(c => [c.code, c.name]);
export const reboot = async () => { S.boot = await api('boot'); };
// جدول: cols = [{t عنوان, k حقل أو دالة, n رقمي, x قيمة للتصدير}]
export function table(cols, rows, { go, foot, cls, empty = 'لا توجد بيانات ضمن هذا البحث' } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  const v = (c, r) => typeof c.k === 'function' ? c.k(r) : r[c.k];
  return h('div', { class: 'scroll' }, h('table', { class: 'data' }, h('thead', null, h('tr', null, cols.map(c => h('th', { class: c.n ? 'n' : null }, c.t)))),
    h('tbody', null, rows.map(r => h('tr', { class: (go?.(r) ? 'go ' : '') + (cls?.(r) ?? ''), tabindex: go?.(r) ? 0 : null, onclick: e => { const g = go?.(r); if (g && !e.target.closest('button,a,input')) typeof g === 'string' ? location.hash = g : g(); }, onkeydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) e.currentTarget.click(); } }, cols.map(c => { const x = v(c, r); return h('td', { class: c.n ? 'n' : c.nw ? 'nw' : null }, x); })))),
    foot && h('tfoot', null, h('tr', null, foot.map((f, i) => h('td', { class: cols[i].n ? 'n' : null }, f))))));
}
export function csv(root, name) {
  const rows = [...root.querySelectorAll('table.data tr')].map(r => [...r.children].map(c => { let t = c.innerText.trim(); if (/^-?[\d,]+(\.\d+)?$/.test(t)) t = t.replaceAll(',', ''); else if (/^[=+@-]/.test(t)) t = "'" + t; return '"' + t.replaceAll('"', '""') + '"'; }).join(','));
  const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv' })), download: name + '.csv' }); a.click(); URL.revokeObjectURL(a.href);
}
// تنبيه حين تكون القائمة مقتطعة، كي لا تبدو كاملة
export const more = (R, max, which = 'أحدث') => R.length >= max && h('div', { class: 'note' }, `تظهر ${which} ${max || 500} نتيجة فقط. ضيّق البحث أو حدّد الفترة لترى الباقي.`);
export const dayStr = (d = new Date()) => d.toLocaleDateString('en-CA');
