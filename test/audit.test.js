// تدقيق مستقل: يعيد حساب الكميات والكلفة والذمم من المستندات بطريقة مختلفة عن المحرك ويقارنها بالدفاتر والتقارير
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DB from '../server/db.js';
import { setupCompany } from '../server/setup.js';
import { call } from '../server/api.js';

const u = { id: 1, name: 'مدير', role: 'admin' }, c = (n, p = {}, who = u) => call(n, p, who);
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} مقابل ${b}`);
const world = (cur, second, rate) => { DB.open(':memory:'); DB.tx(() => setupCompany({ company: 'س', currency: cur, second_currency: second, second_rate: rate, name: 'م', username: 'a', password: 'secret1' })); return DB.getSetting('accounts'); };
const DIR = { sale: [-1, 1], sale_return: [1, -1], purchase: [1, -1], purchase_return: [-1, 1], stock_in: [1, 0], stock_out: [-1, 0], opening_stock: [1, 0] };

function run(seed, cur, second, rate, neg, N = 260) {
  const A = world(cur, second, rate); const b0 = { SYP: 1, USD: .01, JOD: .001 }[cur], unit = Math.max(10 ** -{ SYP: 0, USD: 2, JOD: 3 }[cur], .01 * rate * 1.3), // أكبر أثر لتقريب سطر واحد: سنت من العملة الثانية بسعر صرفها
     k = cur === 'SYP' ? 13000 : 1;
  if (neg) c('settings.save', { allow_negative: true });
  let s = seed; const r = n => (s = (s * 48271) % 2147483647) % n, W = [1, c('warehouses.save', { name: 'فرع' })];
  const I = [0, 1, 2, 3].map(i => c('items.save', { name: 'م' + i, units: [{ name: 'قطعة', factor: 1 }, { name: 'علبة', factor: 12 }] })), svc = c('items.save', { name: 'خدمة', kind: 'service', units: [{ name: 'مرة', factor: 1 }] });
  const P = { sale: [0, 1].map(i => c('parties.save', { kind: 'customer', name: 'ز' + i, currency: i ? second : null })), purchase: [c('parties.save', { kind: 'supplier', name: 'د' })] };
  const docs = new Set(), js = new Set(); let ok = 0; const refused = {};
  const mk = () => { const type = ['purchase', 'purchase', 'purchase', 'sale', 'sale', 'sale', 'sale_return', 'purchase_return', 'stock_in', 'stock_out', 'transfer', 'production'][r(12)], fam = type.split('_')[0], inv = P[fam], fc = inv && r(3) === 0, pr = () => +((1 + r(900) / 37) * (fc ? 1 : k)).toFixed(3);
    const d = { type, date: `2025-0${1 + r(6)}-${String(1 + r(28)).padStart(2, '0')}`, warehouse_id: W[r(2)], currency: fc ? second : cur, rate: fc ? rate * (1 + r(20) / 100) : 1, cash_account_id: A.cash, landed_account_id: A.cash };
    d.to_warehouse_id = W.find(x => x !== d.warehouse_id); d.lines = [...new Set([I[r(3)], I[r(3)]])].map(i => ({ item_id: i, unit: r(4) ? 'قطعة' : 'علبة', qty: (1 + r(60)) / [1, 2, 3][r(3)], price: pr(), discount: inv ? r(3) * 5 : 0, tax_rate: inv ? r(3) * 5.5 : 0 }));
    if (inv) { if (r(2)) d.due_date = '2025-08-0' + (1 + r(9)); if (r(3)) d.party_id = inv[r(inv.length)]; if (r(4) === 0) d.lines.push({ item_id: svc, unit: 'مرة', qty: 1 + r(3), price: pr(), tax_rate: 0 }); if (r(3) === 0) d.discount = +(d.lines[0].qty * d.lines[0].price * .1).toFixed(0); if (r(4) === 0) d.extra = +(3 * (fc ? 1 : k)).toFixed(0); if (d.party_id && r(3) === 0) d.paid = +(d.lines[0].price * d.lines[0].qty * .3).toFixed(0); }
    if (type === 'purchase' && r(3) === 0 && d.lines[0].item_id !== svc) d.landed_cost = 7 * k;
    if (type === 'production') { d.lines = d.lines.map(l => ({ ...l, price: 0 })); d.lines.unshift({ item_id: I[3], unit: 'قطعة', qty: 1 + r(9), role: 'product' }); if (r(2)) d.landed_cost = 5 * k; } return d; };
  for (let n = 0; n < N; n++) try {
    const x = r(12);
    if (x === 0 && docs.size) { const id = [...docs][r(docs.size)]; c('docs.delete', { id }); docs.delete(id); }
    else if (x === 1 && docs.size) { const d = c('docs.get', { id: [...docs][r(docs.size)] }); d.lines[0].qty = 1 + r(40); d.date = `2025-0${1 + r(6)}-15`; if (d.due_date) d.due_date = '2025-08-09'; c('docs.save', d); }
    else if (x === 2) js.add(c('journals.save', { type: 'receipt', date: '2025-05-05', main_account_id: A.cash, lines: [{ account_id: DB.one('SELECT account_id a FROM parties WHERE id=?', P.sale[r(2)]).a, amount: (5 + r(90)) * k }] }));
    else if (x === 3 && r(3) === 0) { const d = `2025-0${2 + r(4)}-28`; c('currencies.save', { code: second, rate: rate * (1 + r(30) / 100), date: d }); js.add(c('fx.run', { date: d })); }
    else docs.add(c('docs.save', mk())); ok++;
  } catch (e) { if (!(e instanceof DB.UserError)) throw e; refused[e.message.slice(0, 22)] = 1 + (refused[e.message.slice(0, 22)] ?? 0); }
  assert.ok(!Object.keys(refused).some(m => m.includes('غير متوازن')), 'رُفض سند لأن قيده غير متوازن');
  assert.ok(ok > N * .4, `نجح ${ok} فقط ${JSON.stringify(refused)}`);

  // إعادة البناء من المستندات
  const D = [...docs].map(id => c('docs.get', { id })), qty = {}, whq = {}, party = {}, V = {}, Q = {}, C = {}; let moves = 0, sales = 0, variance = false;
  const prio = t => t === 'opening_stock' ? 0 : ['purchase', 'stock_in'].includes(t) ? 1 : 2; D.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : prio(a.type) - prio(b.type) || a.id - b.id);
  for (const d of D) {
    const wq = (w, i, q) => { whq[w + ':' + i] = (whq[w + ':' + i] ?? 0) + q; };
    const put = (i, q, v) => { v = Math.round(v / b0 + 1e-6) * b0; moves++; Q[i] ??= 0; V[i] ??= 0; if (Q[i] < -1e-9) { const x = v / q; Q[i] += q; V[i] = Q[i] * x; variance = true; } else { Q[i] += q; V[i] += v; } C[i] = Q[i] > 1e-9 ? V[i] / Q[i] : v / q; };
    const take = (i, q) => { moves++; Q[i] ??= 0; V[i] ??= 0; const have = Math.max(Q[i], 0), v = q <= have + 1e-9 ? (have ? V[i] * q / have : 0) : (have ? V[i] : 0) + (q - have) * (C[i] ?? 0); if (q > have + 1e-9) variance = true; Q[i] -= q; V[i] -= v; if (Q[i] > 1e-9) C[i] = V[i] / Q[i]; return v; };
    const st = d.lines.filter(l => l.kind === 'stock'), sg = DIR[d.type];
    const cu = { SYP: 1, USD: .01, JOD: .001, EUR: .01 }[d.currency]; let g = 0; const net = d.lines.map(l => { const gr = Math.round(l.qty * l.price / cu + 1e-6) * cu, n = gr - Math.round(gr * l.discount / 100 / cu + 1e-6) * cu; g += n; return n; }), tax = d.lines.reduce((a, l, i) => a + (net[i] - (g ? d.discount * net[i] / g : 0)) * l.tax_rate / 100, 0);
    if (sg?.[1]) { near(d.total, g - d.discount + tax + d.extra, cu * d.lines.length * 2, `إجمالي ${d.type} ${d.number}`); if (d.party_id) party[d.party_id] = (party[d.party_id] ?? 0) + sg[1] * (d.total - d.paid) * d.rate; }
    if (d.type.startsWith('sale')) sales += sg[1] * (g - d.discount) * d.rate;
    if (sg) { let extraBase = d.type === 'purchase' ? d.extra * d.rate : 0; const nets = d.lines.map((l, i) => net[i] - (g ? d.discount * net[i] / g : 0)), tot = nets.reduce((a, b) => a + b, 0), bn = nets.map(n => (n * d.rate) + (tot ? extraBase * n / tot : 0)), sb = d.lines.reduce((a, l, i) => a + (l.kind === 'stock' ? bn[i] : 0), 0);
      if (sg[0] > 0) d.lines.forEach((l, i) => { if (l.kind !== 'stock') return; put(l.item_id, l.base_qty, d.type === 'sale_return' ? l.base_qty * (C[l.item_id] ?? 0) : bn[i] + (sb ? d.landed_cost * bn[i] / sb : 0)); wq(d.warehouse_id, l.item_id, l.base_qty); });
      else st.forEach(l => { take(l.item_id, l.base_qty); wq(d.warehouse_id, l.item_id, -l.base_qty); }); }
    else if (d.type === 'transfer') st.forEach(l => { wq(d.warehouse_id, l.item_id, -l.base_qty); wq(d.to_warehouse_id, l.item_id, l.base_qty); });
    else if (d.type === 'production') { let v = d.landed_cost; st.filter(l => l.role !== 'product').forEach(l => { v += take(l.item_id, l.base_qty); wq(d.warehouse_id, l.item_id, -l.base_qty); }); const p = st.find(l => l.role === 'product'); put(p.item_id, p.base_qty, v); wq(d.warehouse_id, p.item_id, p.base_qty); }
  }
  // المقارنة
  const items = c('items.list'), tolV = unit * (moves + 5) * 2;
  for (const i of I) { const x = items.find(y => y.id === i); near(x.qty, Q[i] ?? 0, 1e-6, `كمية ${x.name}`); near(x.value, V[i] ?? 0, tolV, `قيمة ${x.name}`); }
  for (const w of W) { const R = c('report.stock', { warehouse_id: w, all: 1 }); for (const i of I) near(R.find(x => x.id === i).qty, whq[w + ':' + i] ?? 0, 1e-6, 'كمية المستودع'); }
  for (const j of js) { const x = c('journals.get', { id: j }); for (const l of x.lines) { const p = DB.one('SELECT id FROM parties WHERE account_id=?', l.account_id)?.id; if (p) party[p] = (party[p] ?? 0) + l.debit - l.credit; } }
  const bals = c('parties.balances'); for (const p in party) near(bals.find(b => b.id === +p).balance, party[p], unit * (docs.size + 2), 'رصيد الطرف');
  const T = c('report.trial'), leaf = T.rows.filter(x => !x.is_group), acct = id => leaf.find(x => x.id === id)?.closing ?? 0, inc = c('report.income'), bal = c('report.balance', { to: '2099-01-01' });
  near(T.totals.debit, T.totals.credit, 1e-6, 'ميزان المراجعة'); near(bal.asset.total, bal.total_right, 1e-6, 'الميزانية'); near(inc.net_sales, sales, unit * (docs.size * 3 + 5), 'صافي المبيعات');
  near(acct(A.inventory), c('report.stock', { all: 1 }).reduce((a, x) => a + x.value, 0), 1e-6, 'المخزون بالدفتر والتقرير');
  for (const group of ['item', 'party', 'month', 'day', 'user', 'warehouse', 'category', 'doc']) near(c('report.sales', { group }).reduce((a, x) => a + x.sales, 0), inc.net_sales, unit * (docs.size + 1), 'تحليل المبيعات ' + group);
  const vat = c('report.vat'), vt = f => vat.rows.filter(x => x.type.startsWith(f)).reduce((a, x) => a + (x.type === f ? 1 : -1) * x.tax, 0); near(vt('sale'), vat.output, unit * docs.size, 'ضريبة المبيعات'); near(vt('purchase'), vat.input, unit * docs.size, 'ضريبة المشتريات');
  for (const [kind, sg] of [['customer', 1], ['supplier', -1]]) for (const x of c('report.aging', { kind, to: '2025-08-05' })) { near(x.not_due + x.d0 + x.d30 + x.d60 + x.d90, x.balance, 1e-6, 'أعمار الديون'); near(sg * x.balance, bals.find(b => b.id === x.id).balance, 1e-6, 'رصيد الأعمار'); }
  for (const a of leaf) near(c('report.ledger', { account_id: a.id }).closing, a.closing, 1e-6, 'كشف ' + a.name);
  const a1 = c('report.trial', { to: '2025-03-31' }).rows, a2 = c('report.trial', { from: '2025-04-01' }).rows; for (const a of a2) near(a.opening, a1.find(x => x.id === a.id)?.closing ?? 0, 1e-6, 'الرصيد المدور ' + a.name);
  for (const x of c('check')) if (!(neg && x.name.includes('سالبة'))) assert.ok(x.ok, x.name + ' ' + x.detail);
  // إعادة حفظ كل مستند كما هو لا تغير شيئاً، وحذف كل شيء يعيد الدفاتر إلى الصفر
  const snap = () => JSON.stringify(c('report.trial').rows.map(x => [x.id, x.closing])), before = snap(); if (!neg) { for (const d of D) c('docs.save', c('docs.get', { id: d.id })); assert.equal(snap(), before, 'إعادة الحفظ'); }
  c('settings.save', { allow_negative: true }); for (const id of docs) c('docs.delete', { id }); for (const id of js) c('journals.delete', { id });
  assert.equal(DB.one('SELECT count(*) n FROM journal_lines').n, 0); assert.equal(DB.one('SELECT count(*) n FROM moves').n, 0); for (const i of c('items.list')) { assert.equal(i.qty, 0); if (i.kind === 'stock') assert.equal(i.value, 0); }
}
test('أمين المستودع لا يرى أسعار الشراء، والمبيعات لا ترفع سقف الدين', () => {
  const A = world('USD'), as = role => ({ id: 1, name: 'م', role }), i = c('items.save', { name: 'x', units: [{ name: 'ق', factor: 1 }] });
  c('docs.save', { type: 'purchase', date: '2025-01-01', warehouse_id: 1, cash_account_id: A.cash, lines: [{ item_id: i, unit: 'ق', qty: 5, price: 7 }] });
  assert.equal(c('report.itemCard', { item_id: i }, as('store')).rows[0].price, undefined); assert.equal(c('report.itemCard', { item_id: i }).rows[0].price, 7);
  const id = c('parties.save', { kind: 'customer', name: 'ز', credit_limit: 10 }); c('parties.save', { id, name: 'ز2', credit_limit: 999 }, as('sales')); const p = c('boot').parties[0]; assert.equal(p.credit_limit, 10); assert.equal(p.name, 'ز2');
  c('parties.save', { id, name: 'ز2', credit_limit: 999 }, as('accountant')); assert.equal(c('boot').parties[0].credit_limit, 999);
});
test('الضريبة الافتراضية تتبعها المواد العادية وتبقى المادة المعفاة معفاة', () => {
  world('SAR'); const mk = (name, tax_rate) => c('items.save', { name, tax_rate, units: [{ name: 'ق', factor: 1 }] }), rate = id => c('items.list').find(x => x.id === id).tax_rate;
  const a = mk('عادية', 0); c('settings.save', { default_tax: 15 }); assert.equal(rate(a), 15); const e = mk('معفاة', 0); c('settings.save', { default_tax: 16 }); assert.equal(rate(a), 16); assert.equal(rate(e), 0);
});
test('كسر صغير متبقٍ لا يشوّه كلفة البيع على المكشوف', () => {
  const A = world('USD'); c('settings.save', { allow_negative: true }); const i = c('items.save', { name: 'x', units: [{ name: 'ق', factor: 1 }] }), d = (type, qty, price) => c('docs.save', { type, date: '2025-01-01', warehouse_id: 1, cash_account_id: A.cash, lines: [{ item_id: i, unit: 'ق', qty, price }] });
  d('purchase', 1, 5.55); d('sale', 0.999, 9); d('sale', 100.001, 9); near(DB.one('SELECT sum(debit-credit)/1000.0 v FROM journal_lines WHERE account_id=?', A.cogs).v, 101 * 5.55, 0.03, 'كلفة المبيعات');
});
test('التفقيط', async () => { const { words } = await import('../public/js/tafqit.js'); for (const [n, t] of [[0, 'صفر'], [21, 'واحد وعشرون'], [200, 'مئتان'], [2000, 'ألفان'], [3000, 'ثلاثة آلاف'], [11000, 'أحد عشر ألفاً'], [200000, 'مئتا ألف'], [200500, 'مئتا ألف وخمسمئة'], [2000000, 'مليونان']]) assert.equal(words(n), t); });
const seeds = Number(process.env.SEEDS || 3), from = Number(process.env.FROM || 1);
for (const [cur, second, rate] of [['USD', 'EUR', 1.08], ['SYP', 'USD', 13000], ['JOD', 'USD', .709]]) for (const neg of [false, true]) test(`${cur} ${neg ? 'مع البيع على المكشوف' : 'بلا مكشوف'}`, () => { for (let i = from; i < from + seeds; i++) try { run(i * 7919 + 13, cur, second, rate, neg); } catch (e) { e.message = `بذرة ${i}: ${e.message}`; throw e; } });
