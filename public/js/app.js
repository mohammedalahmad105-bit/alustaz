import { S, $, h, fill, api, post, can, btn, link, guard, toast, field, inp, sel, chk, modal, ask, norm, reboot, fmt, q3, cur, money } from './ui.js';
import * as docs from './docs.js'; import * as acc from './acc.js'; import * as mast from './masters.js'; import * as rep from './reports.js'; import { columns, hbars } from './charts.js';

const app = $('#app');
const NAV = [
  ['', [['لوحة المتابعة', '#/', 'any'], ['نقطة البيع', '#/pos', 'sales']]],
  ['المبيعات', [['فواتير المبيع', '#/docs/sale', 'sales'], ['مرتجعات المبيع', '#/docs/sale_return', 'sales'], ['عروض الأسعار', '#/docs/quote', 'sales'], ['الزبائن', '#/parties/customer', 'parties']]],
  ['المشتريات', [['فواتير الشراء', '#/docs/purchase', 'purchase'], ['مرتجعات الشراء', '#/docs/purchase_return', 'purchase'], ['طلبات الشراء', '#/docs/purchase_order', 'purchase'], ['الموردون', '#/parties/supplier', 'purchase']]],
  ['المخزون', [['المواد', '#/items', 'items,sales'], ['إدخال مخزون', '#/docs/stock_in', 'stock'], ['إخراج مخزون', '#/docs/stock_out', 'stock'], ['مناقلات', '#/docs/transfer', 'stock'], ['تصنيع', '#/docs/production', 'stock'], ['جرد', '#/count', 'stock'], ['بضاعة أول المدة', '#/docs/opening_stock', 'stock']]],
  ['المحاسبة', [['سندات القبض', '#/journals/receipt', 'receipt'], ['سندات الدفع', '#/journals/payment', 'acc'], ['سندات القيد', '#/journals/journal', 'acc'], ['الأرصدة الافتتاحية', '#/journals/opening', 'acc'], ['الشيكات', '#/cheques', 'acc'], ['دليل الحسابات', '#/accounts', 'acc'], ['العملات والصرف', '#/currencies', 'acc'], ['الأصول الثابتة', '#/assets', 'acc']]],
  ['التقارير', Object.entries(rep.REPORTS).map(([k, r]) => [r.name, '#/report/' + k, r.cap ?? 'reports'])],
  ['النظام', [['الإعدادات', '#/settings', 'admin'], ['المستخدمون', '#/users', 'admin'], ['المستودعات ومراكز الكلفة', '#/lists', 'acc,stock'], ['الفحص والإقفال', '#/health', 'admin'], ['سجل التعديلات', '#/audit', 'admin']]],
];
const allowed = c => c === 'any' || can(...c.split(','));
const CREATE = { sale: 'فاتورة مبيع', purchase: 'فاتورة شراء', quote: 'عرض سعر', transfer: 'مناقلة' };

function palette() {
  const acts = [...NAV.flatMap(([g, l]) => l.filter(x => allowed(x[2])).map(x => ({ t: x[0], s: g, go: x[1] }))), ...Object.entries(CREATE).filter(([k]) => can(S.boot.docs[k].cap)).map(([k, t]) => ({ t: t + ' جديدة', s: 'إنشاء', go: `#/doc/${k}/new` })),
    ...(can('receipt') ? [{ t: 'سند قبض جديد', s: 'إنشاء', go: '#/journal/receipt/new' }] : []), ...(can('acc') ? [{ t: 'سند دفع جديد', s: 'إنشاء', go: '#/journal/payment/new' }, { t: 'سند قيد جديد', s: 'إنشاء', go: '#/journal/journal/new' }] : []),
    ...(can('reports', 'acc') ? S.boot.accounts.map(a => ({ t: 'كشف ' + a.name, s: a.code, go: '#/report/ledger?account_id=' + a.id })) : []), ...(can('reports', 'stock') ? S.boot.items.map(i => ({ t: 'حركة ' + i.name, s: i.code, go: '#/report/itemCard?item_id=' + i.id })) : [])];
  let list = [], at = 0;
  modal('بحث سريع', close => {
    const out = h('div', { style: 'max-height:55vh;overflow:auto;margin-top:8px' }), go = a => { close(); location.hash = a.go; };
    const draw = () => { const w = norm(i.value).split(/\s+/).filter(Boolean); list = acts.filter(a => { const t = norm(a.t + ' ' + a.s); return w.every(x => t.includes(x)); }).slice(0, 40); at = 0; paint(); };
    const paint = () => fill(out, h('div', { class: 'pop', style: 'position:static;max-height:none;border:0;box-shadow:none' }, list.map((a, k) => h('div', { class: k === at ? 'on' : null, onclick: () => go(a) }, h('span', null, a.t), h('span', null, a.s)))));
    const i = h('input', { placeholder: 'اكتب اسم شاشة أو حساب أو مادة', oninput: draw, onkeydown: e => { if (e.key.startsWith('Arrow') && list.length) { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; paint(); $('.on', out)?.scrollIntoView({ block: 'nearest' }); } else if (e.key === 'Enter' && list[at]) { e.preventDefault(); go(list[at]); } } });
    draw(); return [i, out];
  });
}
function theme() { const r = document.documentElement, dark = r.dataset.theme ? r.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches; r.dataset.theme = dark ? 'light' : 'dark'; localStorage.setItem('theme', r.dataset.theme); }
const updateBar = v => { const e = $('#upd'); if (e) fill(e, h('div', { class: 'note' }, `النسخة ${v} جاهزة، وستُركّب عند إغلاق البرنامج. `, btn('إعادة التشغيل الآن', () => window.desktop.restart(), 'sm'))); };
window.desktop?.onReady(updateBar);
function shell() {
  const side = h('nav', { class: 'side', 'aria-label': 'القائمة الرئيسية' }, h('div', { class: 'brand' }, 'الأستاذ', h('small', null, S.boot.company.name)),
    NAV.map(([g, l]) => { l = l.filter(x => allowed(x[2])); if (!l.length) return null; const a = l.map(([t, u]) => h('a', { href: u, onclick: () => side.classList.remove('open') }, t)); return g ? h('details', { name: 'nav' }, h('summary', null, g), a) : a; }));
  fill(app, h('div', { class: 'shell' }, side, h('div', { class: 'main' }, h('div', { class: 'top' }, h('button', { class: 'btn menu', onclick: () => side.classList.toggle('open') }, 'القائمة'),
    h('button', { class: 'find', onclick: palette }, 'بحث سريع', h('kbd', null, 'Ctrl K')), h('span', { class: 'sp' }), h('span', { class: 'mut who' }, `${S.boot.user.name} (${S.boot.user.role_name})`), btn('المظهر', theme, 'sm'), btn('خروج', async () => { if (S.dirty && !await ask('خروج', 'لديك تعديلات غير محفوظة. هل تريد الخروج دون حفظها؟', 'خروج دون حفظ', 1)) return; S.dirty = false; await post('/api/logout'); location.reload(); }, 'sm')), h('div', { id: 'upd' }), h('main', { id: 'page' }))));
  window.desktop?.status().then(s => s?.ready && updateBar(s.ready));
}

async function dashboard(p) {
  const d = await api('dashboard'), b = S.boot.base, C = cur().name;
  const facts = [['مبيعات اليوم', d.sales_today, d.count_today != null ? `عدد الفواتير ${d.count_today}` : ''], ['مبيعات الشهر', d.sales_month], ['صافي ربح الشهر', d.net_month], ['لنا عند الزبائن', d.receivable], ['علينا للموردين', d.payable]].filter(x => x[1] != null);
  fill(p, h('div', { class: 'head' }, h('h1', null, 'لوحة المتابعة'), h('div', { class: 'quickacts' }, can('sales') && link('فاتورة مبيع', '#/doc/sale/new', 'pri'), can('purchase') && link('فاتورة شراء', '#/doc/purchase/new'), can('receipt') && link('سند قبض', '#/journal/receipt/new'), can('acc') && link('سند دفع', '#/journal/payment/new'))),
    h('div', { class: 'cols' },
      facts.length ? h('section', { class: 'sheet facts c12' }, facts.map(([t, v, s]) => h('div', null, h('span', null, t), h('b', { class: v < 0 ? 'neg' : null }, fmt(v)), h('span', null, s || C)))) : null,
      d.months && h('section', { class: 'sheet c8' }, h('div', { class: 'hh' }, h('h2', null, 'المبيعات والمشتريات، آخر 12 شهراً'), h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--s1)' }), 'مبيعات'), h('span', null, h('i', { style: 'background:var(--s2)' }), 'مشتريات'))), columns(d.months, [['sales', 'مبيعات', 'var(--s1)'], ['purchases', 'مشتريات', 'var(--s2)']], x => x.month, v => fmt(v)),
        h('details', { class: 'pad' }, h('summary', { class: 'mut' }, 'عرض كجدول'), h('table', null, h('thead', null, h('tr', null, h('th', null, 'الشهر'), h('th', { class: 'n' }, 'مبيعات'), h('th', { class: 'n' }, 'مشتريات'))), h('tbody', null, d.months.map(m => h('tr', null, h('td', null, m.month), h('td', { class: 'n' }, fmt(m.sales)), h('td', { class: 'n' }, fmt(m.purchases)))))))),
      d.cash && h('section', { class: 'sheet c4' }, h('h2', null, 'النقدية'), h('table', null, h('tbody', null, d.cash.map(a => h('tr', { class: 'go', onclick: () => location.hash = '#/report/ledger?account_id=' + a.id }, h('td', null, a.name), h('td', { class: 'n' }, money(a.currency && a.currency !== b ? a.fc : a.balance, a.currency), a.currency && a.currency !== b ? ' ' + a.currency : '')))), h('tfoot', null, h('tr', null, h('td', null, 'المجموع'), h('td', { class: 'n' }, money(d.cash.reduce((s, a) => s + a.balance, 0))))))),
      d.top && h('section', { class: 'sheet c5' }, h('h2', null, 'الأكثر مبيعاً هذا الشهر'), d.top.length ? hbars(d.top, v => fmt(v)) : h('div', { class: 'empty' }, 'لا توجد مبيعات هذا الشهر بعد')),
      d.overdue && h('section', { class: 'sheet c7' }, h('div', { class: 'hh' }, h('h2', null, 'ديون تأخر سدادها'), h('a', { href: '#/report/aging' }, 'أعمار الديون')), d.overdue.length ? h('table', null, h('thead', null, h('tr', null, h('th', null, 'الزبون'), h('th', { class: 'n' }, 'المتأخر'), h('th', { class: 'n' }, 'كامل الرصيد'))), h('tbody', null, d.overdue.map(r => h('tr', { class: 'go', onclick: () => location.hash = '#/report/ledger?account_id=' + r.account_id }, h('td', null, r.name), h('td', { class: 'n neg' }, fmt(r.late)), h('td', { class: 'n' }, fmt(r.balance)))))) : h('div', { class: 'empty' }, 'لا توجد ديون متأخرة')),
      d.low.length ? h('section', { class: 'sheet c6' }, h('div', { class: 'hh' }, h('h2', null, 'مواد وصلت حد الطلب')), h('table', null, h('thead', null, h('tr', null, h('th', null, 'المادة'), h('th', { class: 'n' }, 'المتوفر'), h('th', { class: 'n' }, 'حد الطلب'))), h('tbody', null, d.low.map(i => h('tr', null, h('td', null, i.name), h('td', { class: 'n' }, q3(i.qty)), h('td', { class: 'n' }, q3(i.min_qty))))))) : null,
      d.cheques?.length ? h('section', { class: 'sheet c6' }, h('div', { class: 'hh' }, h('h2', null, 'شيكات تستحق خلال أسبوع'), h('a', { href: '#/cheques' }, 'كل الشيكات')), h('table', null, h('tbody', null, d.cheques.map(c => h('tr', null, h('td', null, c.dir === 'in' ? 'قبض' : 'دفع'), h('td', null, c.account), h('td', null, c.due_date), h('td', { class: 'n' }, fmt(c.amount, c.currency), ' ', c.currency)))))) : null));
}

const R = { '': dashboard, pos: docs.pos, docs: docs.list, doc: docs.form, journals: acc.list, journal: acc.form, cheques: acc.cheques, assets: acc.assets, accounts: acc.accounts, currencies: acc.currencies, parties: mast.parties, items: mast.items, count: mast.count, lists: mast.lists, settings: mast.settings, users: mast.users, health: mast.health, audit: mast.auditLog, report: rep.page };
let at = location.hash, skip = false, keys = {};
export const setKeys = k => keys = k;
S.setKeys = setKeys;
async function route() {
  if (skip) { skip = false; return; }
  if (S.dirty) { const want = location.hash; skip = true; history.replaceState(null, '', at || '#/'); skip = false; if (!await ask('تعديلات غير محفوظة', 'إذا غادرت الآن ستضيع التعديلات على هذا السند.', 'مغادرة دون حفظ', 1)) return; S.dirty = false; location.hash = want; if (location.hash === want && at === want) return; }
  at = location.hash; keys = {}; document.querySelectorAll('.pop,.veil,.tip').forEach(x => x.remove());
  const [path, qs] = (at.replace(/^#\/?/, '')).split('?'), [name, ...a] = path.split('/'), p = $('#page');
  for (const l of document.querySelectorAll('.side a')) { const on = l.getAttribute('href') === '#/' + path || (name === 'doc' && l.getAttribute('href') === '#/docs/' + a[0]) || (name === 'journal' && l.getAttribute('href') === '#/journals/' + a[0]); on ? l.setAttribute('aria-current', 'page') : l.removeAttribute('aria-current'); if (on && l.parentElement.tagName === 'DETAILS') l.parentElement.open = true; }
  const box = h('div'); fill(p, box); scrollTo(0, 0);
  try { await (R[name] ?? dashboard)(box, a, Object.fromEntries(new URLSearchParams(qs))); document.title = ($('h1', box)?.textContent ?? '') + ' - الأستاذ'; } catch (e) { console.error(e); fill(box, h('div', { class: 'empty sheet' }, e.message, h('br'), btn('إعادة المحاولة', route))); }
}
S.route = route;
addEventListener('hashchange', route);
addEventListener('beforeunload', e => { if (S.dirty) e.preventDefault(); });
addEventListener('keydown', e => { if (!S.boot) return; if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); if (!$('.veil')) palette(); return; } if ($('.veil')) return; const f = keys[e.key]; if (f) { e.preventDefault(); document.activeElement?.blur?.(); guard(f)({}); } });

function auth(st) {
  const o = { currency: 'SYP', second_currency: 'USD', second_rate: '', demo: false }, cs = st.currencies && Object.entries(st.currencies).map(([k, v]) => [k, v[0]]);
  const rate = h('span'); const lab = () => fill(rate, field(`سعر صرف ${st.currencies?.[o.second_currency]?.[0] ?? ''} مقابل ${st.currencies?.[o.currency]?.[0] ?? ''}`, inp(o, 'second_rate', { num: 1 })));
  const go = async e => { e.preventDefault(); await post(st.setup ? '/api/login' : '/api/setup', o); history.replaceState(null, '', '#/'); start(); }; if (!st.setup) lab();
  fill(app, h('div', { class: 'auth' }, h('div', { class: 'dlg' }, h('h1', null, 'الأستاذ'), h('div', { class: 'mut' }, st.setup ? 'سجّل الدخول للمتابعة' : 'جهّز شركتك. تستغرق دقيقة واحدة'), h('form', { class: 'form', onsubmit: guard(go) },
    st.setup ? null : [field('اسم الشركة', inp(o, 'company', { required: true }), 'full'), field('العملة الأساسية (لا تتغير لاحقاً)', sel(o, 'currency', cs, lab)), field('عملة ثانية', sel(o, 'second_currency', [[null, 'بدون'], ...cs], v => v ? lab() : fill(rate))), h('div', { style: 'grid-column:1/-1' }, rate), field('اسمك', inp(o, 'name', { required: true }), 'full')],
    field('اسم المستخدم', inp(o, 'username', { required: true, autocomplete: 'username', dir: 'ltr' }), st.setup ? 'full' : ''), field('كلمة المرور', inp(o, 'password', { type: 'password', required: true, autocomplete: st.setup ? 'current-password' : 'new-password', dir: 'ltr', minlength: st.setup ? null : 6 }), st.setup ? 'full' : ''),
    st.setup ? null : h('div', { style: 'grid-column:1/-1' }, chk(o, 'demo', 'إضافة بيانات تجريبية (للتعرف على البرنامج فقط)')), h('button', { class: 'btn pri' }, st.setup ? 'دخول' : 'إنشاء الشركة')))));
  $('input', app).focus();
}
async function start() { const st = await post('/api/state'); if (!st.setup || !st.user) return auth(st); await reboot(); shell(); route(); }
start().catch(e => fill(app, h('div', { class: 'empty' }, e.message)));
