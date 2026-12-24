import test from 'node:test';
import assert from 'node:assert/strict';
import * as DB from '../server/db.js';
import { setupCompany } from '../server/setup.js';
import { call } from '../server/api.js';
import * as R from '../server/reports.js';
import { demo } from '../server/demo.js';

let u, A, W;
const c = (n, p, who = u) => call(n, p, who);
const fresh = (currency = 'USD', extra = {}) => { DB.open(':memory:'); DB.tx(() => setupCompany({ company: 'اختبار', currency, name: 'مدير', username: 'a', password: 'secret1', ...extra })); u = { id: 1, name: 'مدير', role: 'admin' }; A = DB.getSetting('accounts'); W = 1; };
const item = (name, o = {}) => c('items.save', { name, units: [{ name: 'قطعة', factor: 1, price3: 10 }, { name: 'علبة', factor: 12, price3: 110 }], ...o });
const doc = (type, date, lines, o = {}) => c('docs.save', { type, date, warehouse_id: W, cash_account_id: A.cash, lines: lines.map(([item_id, qty, price, x]) => ({ item_id, qty, price, unit: 'قطعة', ...x })), ...o });
const bal = id => DB.one('SELECT coalesce(sum(debit-credit),0)/1000.0 b FROM journal_lines WHERE account_id=?', id).b;
const sane = () => { for (const x of c('check', {})) assert.ok(x.ok, x.name + ': ' + x.detail); };
const it = id => DB.one('SELECT qty/1000.0 q,value/1000.0 v FROM items WHERE id=?', id);

test('المتوسط المرجح وقيد المبيع', () => {
  fresh(); const i = item('أ');
  doc('purchase', '2025-01-01', [[i, 10, 5]]); doc('purchase', '2025-01-02', [[i, 10, 7]]);
  doc('sale', '2025-01-03', [[i, 5, 10]]);
  assert.equal(bal(A.cogs), 30); assert.equal(bal(A.sales), -50); assert.deepEqual({ ...it(i) }, { q: 15, v: 90 }); sane();
});
test('فاتورة شراء بتاريخ سابق تعيد احتساب تكلفة المبيعات اللاحقة', () => {
  fresh(); const i = item('أ');
  doc('purchase', '2025-01-01', [[i, 10, 5]]); doc('sale', '2025-01-10', [[i, 10, 9]]); assert.equal(bal(A.cogs), 50);
  const p = doc('purchase', '2025-01-05', [[i, 10, 7]]); assert.equal(bal(A.cogs), 60); sane();
  c('docs.delete', { id: p }); assert.equal(bal(A.cogs), 50); sane();
});
test('منع البيع على المكشوف، بما فيه حذف شراء استُهلك', () => {
  fresh(); const i = item('أ'); const p = doc('purchase', '2025-01-01', [[i, 5, 5]]);
  assert.throws(() => doc('sale', '2025-01-02', [[i, 6, 9]]), /غير كافية/); assert.equal(DB.one('SELECT count(*) n FROM docs').n, 1);
  doc('sale', '2025-01-02', [[i, 5, 9]]); assert.throws(() => c('docs.delete', { id: p }), /غير كافية/); assert.throws(() => doc('sale', '2024-12-31', [[i, 1, 9]]), /غير كافية/); sane();
});
test('البيع على المكشوف عند السماح يبقي المخزون مطابقاً للدفتر', () => {
  fresh(); c('settings.save', { allow_negative: true }); const i = item('أ');
  doc('purchase', '2025-01-01', [[i, 2, 5]]); doc('sale', '2025-01-02', [[i, 5, 9]]); doc('purchase', '2025-01-03', [[i, 10, 8]]);
  assert.deepEqual({ ...it(i) }, { q: 7, v: 56 }); assert.equal(bal(A.cogs), 34); assert.equal(bal(A.inventory), 56);
});
test('الحسم والضريبة والإضافات والدفعة الجزئية', () => {
  fresh(); const i = item('أ'); doc('purchase', '2025-01-01', [[i, 10, 5]]);
  const p = c('parties.save', { kind: 'customer', name: 'زبون' }), acc = DB.one('SELECT account_id a FROM parties').a;
  const id = doc('sale', '2025-01-02', [[i, 3, 33.33, { tax_rate: 11, discount: 5 }], [i, 2, 7.77, { tax_rate: 0 }]], { party_id: p, discount: 3.33, extra: 2, paid: 50 });
  const d = c('docs.get', { id }); assert.equal(d.subtotal, 110.53); assert.ok(Math.abs(d.total - (d.subtotal - 3.33 + d.tax + 2)) < 1e-9); assert.ok(Math.abs(bal(acc) - (d.total - 50)) < 1e-9); sane();
});
test('مصاريف الشراء تُحمّل على كلفة المواد، والوحدات المتعددة', () => {
  fresh(); const a = item('أ'), b = item('ب');
  doc('purchase', '2025-01-01', [[a, 1, 60, { unit: 'علبة' }], [b, 10, 4]], { landed_cost: 10, landed_account_id: A.cash });
  assert.deepEqual({ ...it(a) }, { q: 12, v: 66 }); assert.deepEqual({ ...it(b) }, { q: 10, v: 44 }); sane();
});
test('عملات: فاتورة بالدولار وأساس بالليرة، ثم تقييم فروق الصرف', () => {
  fresh('SYP', { second_currency: 'USD', second_rate: 10000 }); const i = item('أ');
  const p = c('parties.save', { kind: 'customer', name: 'زبون', currency: 'USD' }), acc = DB.one('SELECT account_id a FROM parties').a;
  doc('purchase', '2025-01-01', [[i, 10, 50000]]); doc('sale', '2025-01-02', [[i, 2, 12.5]], { party_id: p, currency: 'USD', rate: 11000, paid: 0 });
  assert.equal(bal(acc), 275000); c('currencies.save', { code: 'USD', rate: 13000, date: '2025-01-31' });
  c('journals.save', { type: 'receipt', date: '2025-01-31', main_account_id: A.cash, currency: 'SYP', lines: [{ account_id: acc, amount: 130000 }] });
  assert.equal(R.ledger({ account_id: acc, currency: 'USD' }).closing, 15);
  c('fx.run', { date: '2025-01-31' }); assert.equal(bal(acc), 195000); assert.equal(bal(A.fx), -50000); assert.equal(c('fx.preview', { date: '2025-01-31' }).length, 0); sane();
});
test('مرتجع المبيع يعود بكلفته الأصلية ولا يتجاوز الكمية', () => {
  fresh(); const i = item('أ'); doc('purchase', '2025-01-01', [[i, 10, 5]]); const s = doc('sale', '2025-01-02', [[i, 4, 9]]); doc('purchase', '2025-01-03', [[i, 6, 20]]);
  const l = c('docs.get', { id: s }).lines[0].id; doc('sale_return', '2025-01-04', [[i, 2, 9, { ref_line_id: l }]]); assert.equal(bal(A.cogs), 10); sane();
  assert.throws(() => doc('sale_return', '2025-01-05', [[i, 3, 9, { ref_line_id: l }]]), /أكبر/); assert.throws(() => c('docs.delete', { id: s }), /مرتجع/);
});
test('مرتجع شراء بسعر مختلف عن المتوسط', () => {
  fresh(); const i = item('أ'); doc('purchase', '2025-01-01', [[i, 10, 5]]); doc('purchase', '2025-01-02', [[i, 10, 7]]); doc('purchase_return', '2025-01-03', [[i, 5, 7]]);
  assert.equal(it(i).v, 90); assert.equal(bal(A.cogs), -5); sane();
});
test('التصنيع يجمع كلفة المكونات ويتبع تغيرها بأثر رجعي', () => {
  fresh(); const a = item('خام'), p = item('منتج'); doc('purchase', '2025-01-01', [[a, 10, 5]]);
  doc('production', '2025-01-05', [[p, 2, 0, { role: 'product' }], [a, 4, 0]], { landed_cost: 4, landed_account_id: A.cash }); assert.equal(it(p).v, 24);
  doc('sale', '2025-01-06', [[p, 1, 50]]); assert.equal(bal(A.cogs), 12);
  doc('purchase', '2025-01-02', [[a, 10, 9]]); assert.equal(bal(A.cogs), 16); sane();
});
test('المناقلة والجرد', () => {
  fresh(); const i = item('أ'), w2 = c('warehouses.save', { name: 'ب' }); doc('purchase', '2025-01-01', [[i, 10, 5]]); doc('transfer', '2025-01-02', [[i, 4]], { to_warehouse_id: w2 });
  assert.equal(R.stock({ warehouse_id: w2 })[0].qty, 4); assert.throws(() => doc('stock_out', '2025-01-03', [[i, 7]]), /غير كافية/);
  c('stock.count', { date: '2025-01-04', warehouse_id: w2, lines: [{ item_id: i, actual: 3 }] }); assert.equal(it(i).v, 45); assert.equal(bal(A.stock_adjust), 5); sane();
});
test('الشيكات: استلام، تحصيل، تراجع، إرجاع', () => {
  fresh(); c('parties.save', { kind: 'customer', name: 'ز' }); const acc = DB.one('SELECT account_id a FROM parties').a;
  const q = c('cheques.save', { dir: 'in', number: '1', account_id: acc, amount: 100, date: '2025-01-01', due_date: '2025-02-01' }); assert.equal(bal(A.cheques_in), 100);
  c('cheques.act', { id: q, action: 'collect', account_id: A.bank, date: '2025-02-01' }); assert.equal(bal(A.bank), 100); c('cheques.act', { id: q, action: 'undo' }); c('cheques.act', { id: q, action: 'return', date: '2025-02-02' }); assert.equal(bal(acc), 0); assert.equal(bal(A.cheques_in), 0); sane();
});
test('إقفال السنة يصفّر النتائج ويقفل الفترة ويمكن التراجع عنه', () => {
  fresh(); const i = item('أ'); doc('purchase', '2024-01-01', [[i, 10, 5]]); doc('sale', '2024-06-01', [[i, 5, 9]]);
  const j = c('year.close', { date: '2024-12-31' }); assert.equal(bal(A.retained), -20); assert.equal(bal(A.sales), 0); assert.equal(R.income({ from: '2024-01-01', to: '2024-12-31' }).net, 20);
  assert.throws(() => doc('sale', '2024-12-01', [[i, 1, 9]]), /مقفلة/); doc('sale', '2025-01-01', [[i, 1, 9]]); sane(); c('journals.delete', { id: j }); assert.equal(DB.getSetting('lock_date'), null); sane();
});
test('الاهتلاك يتوقف عند القيمة المتبقية ولا يتكرر', () => {
  fresh(); c('assets.save', { name: 'سيارة', account_id: DB.one("SELECT id FROM accounts WHERE code='1102'").id, start_date: '2025-01-15', cost: 1000, salvage: 100, months: 7 });
  assert.equal(c('assets.run', { month: '2025-03' }).made, 3); assert.equal(c('assets.run', { month: '2026-03' }).made, 4); assert.equal(bal(A.acc_dep), -900); assert.equal(c('assets.run', { month: '2026-03' }).made, 0);
});
test('الصلاحيات وإخفاء الكلفة وسقف الدين وتعارض التعديل', () => {
  fresh(); const i = item('أ'); doc('purchase', '2025-01-01', [[i, 100, 5]]); const s = { id: 1, name: 'بائع', role: 'sales' };
  assert.throws(() => c('report.income', {}, s), /صلاحية/); assert.throws(() => c('docs.save', { type: 'purchase' }, s), /صلاحية/); assert.equal(c('items.list', {}, s)[0].last_cost, undefined);
  const p = c('parties.save', { kind: 'customer', name: 'ز', credit_limit: 50 }); assert.throws(() => doc('sale', '2025-01-02', [[i, 10, 9]], { party_id: p, paid: 0 }), /سقف/);
  const id = doc('sale', '2025-01-02', [[i, 5, 9]], { party_id: p, paid: 0 }); doc('sale', '2025-01-02', [[i, 4, 9]], { id, version: 1, party_id: p, paid: 0 }); assert.throws(() => doc('sale', '2025-01-02', [[i, 3, 9]], { id, version: 1, party_id: p, paid: 0 }), /مستخدم آخر/); sane();
});
test('أعمار الديون تساوي الرصيد', () => {
  fresh(); const i = item('أ'); doc('purchase', '2025-01-01', [[i, 100, 5]]); const p = c('parties.save', { kind: 'customer', name: 'ز' });
  doc('sale', '2025-01-01', [[i, 10, 10]], { party_id: p, paid: 30 }); doc('sale', '2025-03-01', [[i, 10, 10]], { party_id: p, paid: 0 });
  const [r] = R.aging({ to: '2025-03-11' }); assert.equal(r.balance, 170); assert.equal(r.d60, 70); assert.equal(r.d0, 100);
});
test('استيراد الأرصدة', () => {
  fresh(); c('items.import', { date: '2025-01-01', warehouse_id: W, rows: [{ name: 'س', unit: 'كغ', qty: 5, cost: 2, price3: 3 }] }); c('parties.import', { kind: 'supplier', date: '2025-01-01', rows: [{ name: 'م', balance: 40 }] });
  assert.equal(bal(A.opening), 30); sane();
});
test('عشوائي: 400 عملية بتواريخ مختلطة تبقي الدفاتر متطابقة', () => {
  fresh('USD'); let s = 42; const r = n => (s = (s * 48271) % 2147483647) % n; const I = [item('أ'), item('ب'), item('ج')], ids = [];
  const p = c('parties.save', { kind: 'customer', name: 'ز' }); let ok = 0;
  for (let k = 0; k < 400; k++) { const d = `2025-0${1 + r(6)}-${String(1 + r(28)).padStart(2, '0')}`, i = I[r(3)], q = 1 + r(20) / 3, pr = 1 + r(900) / 70, t = ['purchase', 'purchase', 'sale', 'sale', 'sale_return', 'stock_out', 'purchase_return', 'production', 'delete', 'edit'][r(10)];
    try { if (t === 'delete') { if (ids.length) c('docs.delete', { id: ids.splice(r(ids.length), 1)[0] }); } else if (t === 'edit') { const id = ids[r(ids.length)]; const o = c('docs.get', { id }); o.lines[0].qty = q; o.date = d; c('docs.save', o); }
      else if (t === 'production') ids.push(doc(t, d, [[I[2], q, 0, { role: 'product' }], [I[r(2)], q, 0]])); else ids.push(doc(t, d, [[i, q, pr, { tax_rate: r(2) * 10 }]], { party_id: t.startsWith('sale') ? p : null, paid: 0 })); ok++; } catch (e) { if (e.constructor.name !== 'UserError') throw e; }
    if (k % 40 === 0) sane(); }
  sane(); assert.ok(ok > 150, 'نجح ' + ok);
});
test('البيانات التجريبية بكل العملات', () => { for (const x of ['USD', 'SYP', 'JOD', 'SAR']) { fresh(x); DB.tx(() => demo(u)); sane(); assert.ok(R.income({}).gross > 0); c('dashboard', {}); c('boot', {}); for (const k of ['trial', 'balance', 'daybook', 'aging', 'stock', 'vat', 'costCenters', 'stagnant']) c('report.' + k, {}); for (const group of ['item', 'party', 'month', 'day', 'user', 'warehouse', 'category', 'doc']) c('report.sales', { group }); } });
