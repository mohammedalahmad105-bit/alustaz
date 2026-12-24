import { all, one, run, insert, update, tx, getSetting, setSetting } from './db.js';
import * as E from './engine.js';
import * as R from './reports.js';
import { hash, CURRENCIES } from './setup.js';
const { fail, milli, dec, DOCS } = E;

export const ROLES = {
  admin: { name: 'مدير', caps: ['*'] },
  accountant: { name: 'محاسب', caps: ['acc', 'receipt', 'sales', 'purchase', 'stock', 'items', 'parties', 'reports', 'cost'] },
  sales: { name: 'مبيعات', caps: ['sales', 'receipt', 'parties'] },
  store: { name: 'أمين مستودع', caps: ['stock', 'items'] },
  viewer: { name: 'مطّلع', caps: ['reports', 'cost'] },
};
export const can = (u, c) => { const k = ROLES[u.role]?.caps ?? []; return k[0] === '*' || c === 'any' || k.includes(c); };
const need = (u, ...c) => { if (!c.some(x => can(u, x))) fail('ليس لديك صلاحية لهذه العملية', 'FORBIDDEN'); };
const str = (v, label, max = 200) => { const s = String(v ?? '').trim(); if (!s) fail(`${label} مطلوب`); if (s.length > max) fail(`${label} طويل جداً`); return s; };
const opt = v => String(v ?? '').trim().slice(0, 1000);
const num = (v, l) => { const n = Number(v ?? 0); if (!Number.isFinite(n) || n < 0) fail(`${l} غير صالح`); return n; };
const exists = (t, id) => one(`SELECT * FROM ${t} WHERE id=?`, id) ?? fail('السجل غير موجود');

const leafCode = parent => { const p = exists('accounts', parent); const n = one('SELECT code FROM accounts WHERE parent_id=? AND length(code)>? ORDER BY length(code) DESC,code DESC LIMIT 1', p.id, p.code.length);
  let c = n ? String(BigInt(n.code) + 1n) : p.code + '001'; while (one('SELECT 1 FROM accounts WHERE code=?', c)) c = String(BigInt(c) + 1n); return c; };

function saveParty(p, user) {
  const row = { kind: p.kind === 'supplier' ? 'supplier' : 'customer', name: str(p.name, 'الاسم'), phone: opt(p.phone), address: opt(p.address), tax_no: opt(p.tax_no), credit_limit: milli(num(p.credit_limit, 'سقف الدين')), price_level: [1, 2, 3].includes(+p.price_level) ? +p.price_level : 3, due_days: Math.round(num(p.due_days, 'أيام الاستحقاق')), notes: opt(p.notes), active: p.active === false || p.active === 0 ? 0 : 1 };
  let id = p.id;
  if (id) { const o = exists('parties', id); delete row.kind; if (!can(user, 'acc')) row.credit_limit = o.credit_limit; update('parties', id, row); update('accounts', o.account_id, { name: row.name, currency: accCurrency(o.account_id, p.currency), active: row.active }); }
  else {
    const g = E.acc(row.kind === 'supplier' ? 'suppliers' : 'customers');
    const a = insert('accounts', { code: leafCode(g), name: row.name, parent_id: g, type: row.kind === 'supplier' ? 'liability' : 'asset', currency: p.currency || null });
    id = insert('parties', { ...row, account_id: a });
  }
  E.audit(user, p.id ? 'edit' : 'create', 'party', id, row.name); return id;
}
function accCurrency(id, c) {
  const a = exists('accounts', id); c = c || null;
  if (a.currency !== c && one('SELECT 1 FROM journal_lines WHERE account_id=?', id)) fail('لا يمكن تغيير عملة حساب عليه حركات'); return c;
}
function saveItem(p, user) {
  const kind = p.kind === 'service' ? 'service' : 'stock', b = E.base();
  const row = { code: opt(p.code) || String(one("SELECT coalesce(max(CAST(code AS INTEGER)),1000)+1 n FROM items WHERE code GLOB '[0-9]*' AND length(code)<9").n), name: str(p.name, 'اسم المادة'), category: opt(p.category), kind, price_currency: p.price_currency || b, tax_rate: num(p.tax_rate, 'الضريبة'), min_qty: milli(num(p.min_qty, 'حد الطلب')), notes: opt(p.notes), active: p.active === false || p.active === 0 ? 0 : 1 };
  if (row.tax_rate > 100) fail('نسبة الضريبة غير صالحة');
  E.curr(row.price_currency);
  const dup = one('SELECT id FROM items WHERE code=?', row.code); if (dup && dup.id !== p.id) fail(`رمز المادة ${row.code} مستخدم سابقاً`);
  let id = p.id;
  if (id) { const o = exists('items', id); if (o.kind !== kind && one('SELECT 1 FROM doc_lines WHERE item_id=?', id)) fail('لا يمكن تغيير نوع مادة عليها حركات'); update('items', id, row); }
  else id = insert('items', row);
  const units = p.units?.length ? p.units : [{ name: 'قطعة', factor: 1 }], seen = new Set();
  if (Number(units[0].factor || 1) !== 1) fail('الوحدة الأولى هي الوحدة الأساسية ومعاملها 1');
  for (const u of units) {
    const n = str(u.name, 'اسم الوحدة'); if (seen.has(n)) fail(`الوحدة ${n} مكررة`); seen.add(n);
    const f = Number(u.factor || 1); if (!(f > 0)) fail('معامل التحويل يجب أن يكون أكبر من الصفر');
    const bc = opt(u.barcode) || null; if (bc) { const x = one('SELECT i.id,i.name,u.name unit FROM item_units u JOIN items i ON i.id=u.item_id WHERE u.barcode=?', bc); if (x && (x.id !== id || x.unit !== n)) fail(`الباركود ${bc} مستخدم للمادة ${x.name}`); }
    const r = { item_id: id, name: n, factor: f, barcode: bc, price1: num(u.price1, 'السعر'), price2: num(u.price2, 'السعر'), price3: num(u.price3, 'السعر') };
    const o = one('SELECT * FROM item_units WHERE item_id=? AND name=?', id, n);
    if (o) { if (o.factor !== f && one('SELECT 1 FROM doc_lines WHERE item_id=? AND unit=?', id, n)) fail(`لا يمكن تغيير معامل الوحدة ${n} لأنها مستخدمة في فواتير`); update('item_units', o.id, r); } else insert('item_units', r);
  }
  for (const o of all('SELECT * FROM item_units WHERE item_id=?', id)) if (!seen.has(o.name)) { if (one('SELECT 1 FROM doc_lines WHERE item_id=? AND unit=?', id, o.name)) fail(`لا يمكن حذف الوحدة ${o.name} لأنها مستخدمة`); run('DELETE FROM item_units WHERE id=?', o.id); }
  if (p.bom) { run('DELETE FROM item_bom WHERE item_id=?', id); for (const c of p.bom) { if (c.component_id === id) fail('المادة لا يمكن أن تكون مكوّناً لنفسها'); const q = milli(num(c.qty, 'الكمية')); if (!q) fail('كمية المكوّن مطلوبة'); insert('item_bom', { item_id: id, component_id: c.component_id, qty: q }); } }
  E.audit(user, p.id ? 'edit' : 'create', 'item', id, row.name); return id;
}
const TYPES = { journal: 'سند قيد', receipt: 'سند قبض', payment: 'سند دفع', opening: 'قيد افتتاحي', closing: 'قيد إقفال', reval: 'تقييم عملات', cheque: 'حركة شيك', depreciation: 'اهتلاك', doc: 'فاتورة' };
const MANUAL = ['journal', 'receipt', 'payment', 'opening'];

function saveJournal(p, user) {
  if (!MANUAL.includes(p.type)) fail('نوع السند غير صالح');
  need(user, ['receipt', 'payment'].includes(p.type) ? 'receipt' : 'acc');
  if (p.type === 'payment') need(user, 'acc');
  E.checkDate(p.date);
  let old = null;
  if (p.id) { old = exists('journals', p.id); if (old.type !== p.type) fail('لا يمكن تغيير نوع السند'); E.checkVersion(old.version, p.version); E.checkDate(old.date); old.lines = all('SELECT * FROM journal_lines WHERE journal_id=?', p.id); }
  const b = E.base(), lines = [];
  const val = (v, cur, rate) => { E.curr(cur); rate = cur === b ? 1 : Number(rate); if (!(rate > 0)) fail('سعر الصرف مطلوب'); const fc = E.roundCur(milli(v, 'المبلغ'), cur); return { currency: cur, rate, fc, base: E.roundCur(fc * rate, b) }; };
  if (['receipt', 'payment'].includes(p.type)) {
    const s = p.type === 'receipt' ? 1 : -1, cur = p.currency || b;
    if (!p.main_account_id) fail('اختر حساب الصندوق أو المصرف');
    let sum = 0, fc = 0, rate = 1;
    p.lines.forEach((l, i) => { if (!l.account_id) fail(`السطر ${i + 1}: اختر الحساب`); if (l.account_id === p.main_account_id) fail('الحساب المقابل هو نفسه حساب الصندوق'); const v = val(l.amount, cur, p.rate); if (v.fc <= 0) fail(`السطر ${i + 1}: المبلغ يجب أن يكون أكبر من الصفر`); sum += v.base; fc += v.fc; rate = v.rate; lines.push({ account_id: l.account_id, ...v, base: -s * v.base, fc: -s * v.fc, cc: l.cost_center_id || null, memo: opt(l.memo) }); });
    lines.unshift({ account_id: p.main_account_id, base: s * sum, fc: s * fc, currency: cur, rate });
  } else p.lines.forEach((l, i) => {
    if (!l.account_id) fail(`السطر ${i + 1}: اختر الحساب`);
    const d = Number(l.debit || 0), c = Number(l.credit || 0); if (d < 0 || c < 0 || (d && c)) fail(`السطر ${i + 1}: أدخل المدين أو الدائن فقط`);
    lines.push({ account_id: l.account_id, ...val(d - c, l.currency || b, l.rate), cc: l.cost_center_id || null, memo: opt(l.memo) });
  });
  if (p.type === 'opening' || p.balance_opening) { const diff = lines.reduce((s, l) => s + l.base, 0); if (diff && p.balance_opening) lines.push({ account_id: E.acc('opening'), base: -diff }); }
  if (!p.id && p.number && one('SELECT 1 FROM journals WHERE type=? AND number=?', p.type, p.number)) fail(`الرقم ${p.number} مستخدم سابقاً`);
  const id = E.postJournal({ id: p.id, number: p.number, type: p.type, date: p.date, description: opt(p.description), main_account_id: p.main_account_id ?? null, currency: p.currency, rate: p.rate, lines, user });
  E.audit(user, old ? 'edit' : 'create', 'journal', id, `${TYPES[p.type]} ${one('SELECT number FROM journals WHERE id=?', id).number}`, old);
  return id;
}
const chequeJ = (c, date, lines, user, desc) => E.postJournal({ type: 'cheque', date: E.checkDate(date), description: `${desc} رقم ${c.number}${c.bank ? ' - ' + c.bank : ''}`, ref_type: 'cheque', ref_id: c.id, currency: c.currency, rate: c.rate, user,
  lines: lines.map(([account_id, s]) => ({ account_id, base: s * E.roundCur(c.amount * c.rate, E.base()), fc: s * c.amount, currency: c.currency, rate: c.rate })) });
const month = d => d.slice(0, 7), endOf = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).toISOString().slice(0, 10);

function docOut(d, u) {
  d = { ...d }; for (const k of ['subtotal', 'discount', 'tax', 'extra', 'total', 'paid', 'landed_cost']) d[k] = dec(d[k]);
  d.type_name = DOCS[d.type].name;
  d.lines = all('SELECT l.*,i.name item_name,i.code item_code,i.kind,(SELECT sum(value) FROM moves m WHERE m.line_id=l.id AND m.mode<>\'transfer\') cost FROM doc_lines l JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.pos', d.id)
    .map(l => ({ ...l, qty: dec(l.qty), base_qty: dec(l.base_qty), net: dec(l.net), tax: dec(l.tax), base_net: dec(l.base_net), cost: can(u, 'cost') ? dec(Math.abs(l.cost ?? 0)) : undefined }));
  d.party = d.party_id ? one('SELECT p.*,(SELECT coalesce(sum(debit-credit),0) FROM journal_lines WHERE account_id=p.account_id) balance FROM parties p WHERE id=?', d.party_id) : null;
  if (d.party) d.party.balance = dec(d.party.balance);
  d.user = one('SELECT name FROM users WHERE id=?', d.created_by)?.name;
  d.warehouse = one('SELECT name FROM warehouses WHERE id=?', d.warehouse_id)?.name; d.to_warehouse = one('SELECT name FROM warehouses WHERE id=?', d.to_warehouse_id)?.name;
  d.journal_id = one("SELECT id FROM journals WHERE ref_type='doc' AND ref_id=?", d.id)?.id;
  return d;
}
const reports = { trial: R.trial, ledger: R.ledger, income: R.income, balance: R.balance, daybook: R.daybook, aging: R.aging, stock: R.stock, itemCard: R.itemCard, sales: R.sales, vat: R.vat, costCenters: R.costCenters, stagnant: R.stagnant };
const REPORT_CAPS = { stock: ['reports', 'stock'], itemCard: ['reports', 'stock'], ledger: ['reports', 'acc'] };

// كل عملية: [الصلاحية, الدالة(p, user)]. عمليات الكتابة تُنفّذ كلها داخل معاملة واحدة.
export const API = {
  'boot': ['any', (p, u) => ({
    user: { id: u.id, name: u.name, username: u.username, role: u.role, role_name: ROLES[u.role].name, caps: ROLES[u.role].caps }, today: E.today(), company: getSetting('company'), base: E.base(), default_tax: getSetting('default_tax', 0), lock_date: getSetting('lock_date'), allow_negative: getSetting('allow_negative'), defaults: getSetting('accounts'),
    currencies: all('SELECT * FROM currencies ORDER BY rate=1 DESC,code').map(c => ({ ...c, rate: E.rateOn(c.code, E.today()) })), accounts: all('SELECT a.*,p.kind party_kind,p.id party_id FROM accounts a LEFT JOIN parties p ON p.account_id=a.id ORDER BY a.code'),
    parties: all('SELECT p.*,a.code,a.currency FROM parties p JOIN accounts a ON a.id=p.account_id ORDER BY p.name').map(x => ({ ...x, credit_limit: dec(x.credit_limit) })), warehouses: all('SELECT * FROM warehouses ORDER BY id'), cost_centers: all('SELECT * FROM cost_centers ORDER BY code'), items: API['items.list'][1](p, u),
    docs: Object.fromEntries(Object.entries(DOCS).map(([k, v]) => [k, { name: v.name, kind: v.kind, cap: v.cap, party: v.party, stock: v.stock }])), types: TYPES,
  })],
  'items.list': ['any', (p, u) => {
    const U = new Map(); for (const x of all('SELECT * FROM item_units ORDER BY factor=1 DESC,id')) { if (!U.has(x.item_id)) U.set(x.item_id, []); U.get(x.item_id).push(x); }
    return all('SELECT * FROM items ORDER BY name').map(i => ({ ...i, qty: dec(i.qty), min_qty: dec(i.min_qty), value: can(u, 'cost') ? dec(i.value) : undefined, last_cost: can(u, 'cost') ? i.last_cost : undefined, units: U.get(i.id) }));
  }],
  'items.get': ['any', p => { const i = exists('items', p.id); return { bom: all('SELECT b.component_id,b.qty,i.name FROM item_bom b JOIN items i ON i.id=b.component_id WHERE b.item_id=?', i.id).map(b => ({ ...b, qty: dec(b.qty) })), wh: all('SELECT w.name,sum(m.qty) qty FROM moves m JOIN warehouses w ON w.id=m.warehouse_id WHERE m.item_id=? GROUP BY w.id', i.id).map(r => ({ ...r, qty: dec(r.qty) })) }; }],
  'items.save': ['items', saveItem],
  'items.delete': ['items', (p, u) => { const i = exists('items', p.id); run('DELETE FROM items WHERE id=?', p.id); E.audit(u, 'delete', 'item', p.id, i.name, i); }],
  'items.import': ['items', (p, u) => {
    const lines = []; let n = 0;
    p.rows.forEach((r, i) => { try {
      const ex = r.code && one('SELECT id FROM items WHERE code=?', String(r.code).trim()); if (ex) fail(`الرمز ${r.code} موجود سابقاً`);
      const id = saveItem({ code: r.code, name: r.name, category: r.category, min_qty: r.min_qty, price_currency: r.currency, tax_rate: getSetting('default_tax', 0), units: [{ name: r.unit || 'قطعة', factor: 1, barcode: r.barcode, price1: r.price1, price2: r.price2, price3: r.price3 }] }, u); n++;
      if (Number(r.qty) > 0) lines.push({ item_id: id, unit: r.unit || 'قطعة', qty: r.qty, price: num(r.cost, 'الكلفة') });
    } catch (e) { if (e.constructor.name === 'UserError') e.message = `السطر ${i + 1}: ${e.message}`; throw e; } });
    if (lines.length) { need(u, 'stock'); E.saveDoc({ type: 'opening_stock', date: p.date || E.today(), warehouse_id: p.warehouse_id, lines, notes: 'استيراد' }, u); }
    return { count: n };
  }],
  'parties.save': ['parties', saveParty],
  'parties.delete': ['parties', (p, u) => { const o = exists('parties', p.id); run('DELETE FROM parties WHERE id=?', p.id); run('DELETE FROM accounts WHERE id=?', o.account_id); E.audit(u, 'delete', 'party', p.id, o.name, o); }],
  'parties.balances': [['parties', 'reports'], p => all('SELECT p.id,coalesce(sum(l.debit-l.credit),0) balance FROM parties p LEFT JOIN journal_lines l ON l.account_id=p.account_id GROUP BY p.id').map(R.D)],
  'parties.import': ['parties', (p, u) => {
    const L = []; let n = 0;
    p.rows.forEach((r, i) => { try { const id = saveParty({ ...r, kind: p.kind }, u); n++; const v = Number(r.balance || 0); if (!Number.isFinite(v)) fail('الرصيد غير صالح'); if (v) { const s = (p.kind === 'supplier' ? -1 : 1) * v; L.push({ account_id: one('SELECT account_id FROM parties WHERE id=?', id).account_id, debit: Math.max(s, 0), credit: Math.max(-s, 0) }); } } catch (e) { if (e.constructor.name === 'UserError') e.message = `السطر ${i + 1}: ${e.message}`; throw e; } });
    if (L.length) saveJournal({ type: 'opening', date: p.date || E.today(), description: 'أرصدة افتتاحية مستوردة', lines: L, balance_opening: true }, u);
    return { count: n };
  }],
  'accounts.save': ['acc', (p, u) => {
    const row = { name: str(p.name, 'اسم الحساب'), code: str(p.code, 'رمز الحساب', 20), is_cash: p.is_cash ? 1 : 0, active: p.active === false || p.active === 0 ? 0 : 1 };
    if (!/^\d+$/.test(row.code)) fail('رمز الحساب أرقام فقط');
    const dup = one('SELECT id FROM accounts WHERE code=?', row.code); if (dup && dup.id !== p.id) fail(`الرمز ${row.code} مستخدم سابقاً`);
    let id = p.id;
    if (id) { const o = exists('accounts', id); row.currency = accCurrency(id, p.currency); update('accounts', id, row); if (o.name !== row.name) run('UPDATE parties SET name=? WHERE account_id=?', row.name, id); }
    else { const g = exists('accounts', p.parent_id); if (!g.is_group) { if (one('SELECT 1 FROM journal_lines WHERE account_id=?', g.id)) fail('الحساب الأب عليه حركات ولا يمكن تحويله إلى رئيسي'); fail('اختر حساباً رئيسياً كأب'); } id = insert('accounts', { ...row, parent_id: g.id, type: g.type, is_group: p.is_group ? 1 : 0, currency: p.currency || null }); }
    E.audit(u, p.id ? 'edit' : 'create', 'account', id, row.name); return id;
  }],
  'accounts.nextCode': ['acc', p => leafCode(p.parent_id)],
  'accounts.delete': ['acc', (p, u) => { const a = exists('accounts', p.id); if (Object.values(getSetting('accounts')).includes(a.id)) fail('هذا حساب افتراضي للنظام. غيّره من الإعدادات أولاً'); run('DELETE FROM accounts WHERE id=?', p.id); E.audit(u, 'delete', 'account', p.id, a.name, a); }],
  'cost_centers.save': ['acc', p => { const r = { code: str(p.code, 'الرمز', 20), name: str(p.name, 'الاسم') }; return p.id ? (update('cost_centers', p.id, r), p.id) : insert('cost_centers', r); }],
  'cost_centers.delete': ['acc', p => { run('DELETE FROM cost_centers WHERE id=?', p.id); }],
  'warehouses.save': [['stock', 'acc'], p => { const r = { name: str(p.name, 'الاسم') }; return p.id ? (update('warehouses', p.id, r), p.id) : insert('warehouses', r); }],
  'warehouses.delete': [['stock', 'acc'], p => { run('DELETE FROM warehouses WHERE id=?', p.id); }],
  'currencies.save': ['acc', (p, u) => {
    const code = str(p.code, 'رمز العملة', 5).toUpperCase(); if (!/^[A-Z]{2,5}$/.test(code)) fail('رمز العملة أحرف إنكليزية، مثل USD');
    const rate = Number(p.rate), b = E.base(); if (code !== b && !(rate > 0)) fail('سعر الصرف يجب أن يكون أكبر من الصفر');
    const o = one('SELECT * FROM currencies WHERE code=?', code), c = CURRENCIES[code];
    if (!o) insert('currencies', { code, name: opt(p.name) || c?.[0] || code, fraction: opt(p.fraction) || c?.[1] || '', decimals: c?.[2] ?? 2, rate }); else if (code !== b) update2(code, { name: opt(p.name) || o.name, rate });
    if (code !== b) run('INSERT INTO rates VALUES(?,?,?) ON CONFLICT(code,date) DO UPDATE SET rate=excluded.rate', code, p.date || E.today(), rate);
    E.audit(u, 'edit', 'currency', null, `${code} = ${rate}`);
  }],
  'currencies.history': ['any', p => all('SELECT * FROM rates WHERE code=? ORDER BY date DESC LIMIT 60', p.code)],

  'docs.save': ['any', (p, u) => { need(u, (DOCS[p.type] ?? fail('نوع المستند غير معروف')).cap); if (p.force) need(u, 'acc'); return E.saveDoc(p, u); }],
  'docs.get': ['any', (p, u) => { const d = p.id ? exists('docs', p.id) : one('SELECT * FROM docs WHERE type=? AND number=?', p.type, p.number) ?? fail('لا يوجد مستند بهذا الرقم'); need(u, DOCS[d.type].cap, 'reports'); return docOut(d, u); }],
  'docs.delete': ['any', (p, u) => { const d = exists('docs', p.id); need(u, DOCS[d.type].cap); E.deleteDoc(p.id, u, p.version); }],
  'docs.list': ['any', (p, u) => {
    const types = (p.types ?? []).filter(t => DOCS[t] && (can(u, DOCS[t].cap) || can(u, 'reports'))); if (!types.length) fail('ليس لديك صلاحية لهذه العملية', 'FORBIDDEN');
    const q = `%${opt(p.q)}%`;
    return all(`SELECT d.id,d.type,d.number,d.date,d.due_date,d.currency,d.total,d.paid,d.notes,p.name party,w.name warehouse,u.name user FROM docs d LEFT JOIN parties p ON p.id=d.party_id LEFT JOIN warehouses w ON w.id=d.warehouse_id LEFT JOIN users u ON u.id=d.created_by
      WHERE d.type IN(${types.map(() => '?')}) AND d.date BETWEEN ? AND ? AND (coalesce(p.name,'') LIKE ? OR d.number LIKE ? OR d.notes LIKE ?) ORDER BY d.date DESC,d.id DESC LIMIT 500`, ...types, p.from || '0', p.to || '9999', q, q, q).map(R.D);
  }],
  'docs.neighbor': ['any', (p, u) => { need(u, DOCS[p.type]?.cap, 'reports'); return one(`SELECT id FROM docs WHERE type=? AND number${p.dir < 0 ? '<' : '>'}? ORDER BY number ${p.dir < 0 ? 'DESC' : 'ASC'} LIMIT 1`, p.type, p.number ?? 9e15)?.id ?? null; }],
  'docs.lastPrice': ['any', (p, u) => { const T = DOCS[p.type]; need(u, T.cap); return one(`SELECT l.price,l.unit,d.currency,d.date FROM doc_lines l JOIN docs d ON d.id=l.doc_id WHERE l.item_id=? AND d.type=? AND (?=0 OR d.party_id=?) ORDER BY d.date DESC,d.id DESC LIMIT 1`, p.item_id, p.type.startsWith('purchase') ? 'purchase' : 'sale', p.party_id || 0, p.party_id || 0) ?? null; }],
  'stock.count': ['stock', (p, u) => { // الجرد: يقارن الفعلي بالدفتري ويولّد مستندي التسوية
    const inn = [], out = [];
    for (const l of p.lines) { const it = exists('items', l.item_id), book = one('SELECT coalesce(sum(qty),0) q FROM moves WHERE item_id=? AND warehouse_id=? AND date<=?', it.id, p.warehouse_id, p.date).q, d = milli(l.actual, 'الكمية') - book; if (milli(l.actual) < 0) fail('الكمية الفعلية لا يمكن أن تكون سالبة'); if (!d) continue;
      const un = one('SELECT name FROM item_units WHERE item_id=? AND factor=1', it.id).name; (d > 0 ? inn : out).push({ item_id: it.id, unit: un, qty: Math.abs(d) / 1000, price: d > 0 ? it.last_cost : 0 }); }
    const mk = (type, lines) => lines.length ? E.saveDoc({ type, date: p.date, warehouse_id: p.warehouse_id, lines, notes: 'تسوية جرد' }, u) : null;
    return { in: mk('stock_in', inn), out: mk('stock_out', out) };
  }],

  'journals.save': ['any', saveJournal],
  'journals.get': [['acc', 'receipt', 'reports'], (p, u) => { const j = exists('journals', p.id); if (!can(u, 'acc') && !can(u, 'reports') && j.type !== 'receipt') fail('ليس لديك صلاحية لهذه العملية', 'FORBIDDEN');
    return { ...j, type_name: TYPES[j.type], user: one('SELECT name FROM users WHERE id=?', j.created_by)?.name, lines: all('SELECT l.*,a.name account,a.code FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.journal_id=? ORDER BY l.id', j.id).map(R.D) }; }],
  'journals.list': [['acc', 'receipt', 'reports'], (p, u) => { const only = !can(u, 'acc') && !can(u, 'reports'), q = `%${opt(p.q)}%`, t = only ? 'receipt' : p.type || '';
    return all(`SELECT j.id,j.type,j.number,j.date,j.description,j.ref_type,j.ref_id,j.currency,(SELECT sum(debit) FROM journal_lines WHERE journal_id=j.id) amount,(SELECT group_concat(DISTINCT a.name) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.journal_id=j.id AND l.account_id IS NOT j.main_account_id) accounts,u.name user FROM journals j LEFT JOIN users u ON u.id=j.created_by
      WHERE (?='' OR j.type=?) AND j.date BETWEEN ? AND ? AND (j.description LIKE ? OR j.number LIKE ? OR EXISTS(SELECT 1 FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.journal_id=j.id AND a.name LIKE ?)) ORDER BY j.date DESC,j.id DESC LIMIT 500`, t, t, p.from || '0', p.to || '9999', q, q, q).map(R.D); }],
  'journals.delete': ['acc', (p, u) => {
    const j = exists('journals', p.id); E.checkVersion(j.version, p.version);
    if (j.type === 'doc') fail('هذا القيد مولّد من فاتورة. احذف الفاتورة نفسها'); if (j.type === 'cheque') fail('هذا القيد مولّد من شيك. استخدم التراجع من صفحة الشيكات');
    if (j.type === 'closing') { need(u, 'admin'); if (getSetting('lock_date') !== j.date) fail('الفترة مقفلة بتاريخ أحدث. غيّر تاريخ القفل أولاً'); setSetting('lock_date', getSetting('prev_lock')); } else E.checkDate(j.date);
    j.lines = all('SELECT * FROM journal_lines WHERE journal_id=?', p.id); run('DELETE FROM journals WHERE id=?', p.id); E.audit(u, 'delete', 'journal', p.id, `${TYPES[j.type]} ${j.number}`, j);
  }],

  'cheques.list': [['acc', 'reports'], () => all('SELECT c.*,a.name account FROM cheques c JOIN accounts a ON a.id=c.account_id ORDER BY c.due_date DESC,c.id DESC').map(R.D)],
  'cheques.save': ['acc', (p, u) => {
    const cur = p.currency || E.base(), rate = cur === E.base() ? 1 : Number(p.rate); if (!(rate > 0)) fail('سعر الصرف مطلوب'); const amount = E.roundCur(milli(p.amount, 'المبلغ'), cur); if (amount <= 0) fail('المبلغ يجب أن يكون أكبر من الصفر');
    if (!p.account_id) fail('اختر الزبون أو المورد'); if (!/^\d{4}-\d\d-\d\d$/.test(p.due_date ?? '')) fail('تاريخ الاستحقاق مطلوب');
    const c = { dir: p.dir === 'out' ? 'out' : 'in', number: str(p.number, 'رقم الشيك', 50), bank: opt(p.bank), account_id: p.account_id, amount, currency: cur, rate, date: p.date, due_date: p.due_date, notes: opt(p.notes) };
    c.id = insert('cheques', c); chequeJ(c, c.date, c.dir === 'in' ? [[E.acc('cheques_in'), 1], [c.account_id, -1]] : [[c.account_id, 1], [E.acc('cheques_out'), -1]], u, c.dir === 'in' ? 'استلام شيك' : 'إصدار شيك');
    E.audit(u, 'create', 'cheque', c.id, `شيك ${c.number}`); return c.id;
  }],
  'cheques.act': ['acc', (p, u) => {
    const c = exists('cheques', p.id), inn = c.dir === 'in', hold = E.acc(inn ? 'cheques_in' : 'cheques_out');
    if (p.action === 'undo') {
      const js = all("SELECT * FROM journals WHERE ref_type='cheque' AND ref_id=? ORDER BY id DESC", c.id); E.checkDate(js[0].date); run('DELETE FROM journals WHERE id=?', js[0].id);
      if (js.length === 1) run('DELETE FROM cheques WHERE id=?', c.id); else update('cheques', c.id, { status: 'pending' });
      E.audit(u, 'delete', 'cheque', c.id, `تراجع عن حركة شيك ${c.number}`, c); return;
    }
    if (c.status !== 'pending') fail('هذا الشيك ليس قيد الانتظار'); if (p.date < c.date) fail('التاريخ قبل تاريخ الشيك');
    if (p.action === 'collect') { if (!p.account_id) fail('اختر حساب المصرف أو الصندوق'); chequeJ(c, p.date, inn ? [[p.account_id, 1], [hold, -1]] : [[hold, 1], [p.account_id, -1]], u, inn ? 'تحصيل شيك' : 'صرف شيك'); update('cheques', c.id, { status: 'collected' }); }
    else if (p.action === 'return') { chequeJ(c, p.date, inn ? [[c.account_id, 1], [hold, -1]] : [[hold, 1], [c.account_id, -1]], u, 'إرجاع شيك'); update('cheques', c.id, { status: 'returned' }); }
    else if (p.action === 'endorse' && inn) { if (!p.account_id) fail('اختر الحساب المجيّر له'); chequeJ(c, p.date, [[p.account_id, 1], [hold, -1]], u, 'تجيير شيك'); update('cheques', c.id, { status: 'endorsed' }); }
    else fail('عملية غير معروفة'); E.audit(u, 'edit', 'cheque', c.id, `${p.action} شيك ${c.number}`);
  }],

  'assets.list': [['acc', 'reports'], () => all('SELECT s.*,a.name account,coalesce((SELECT sum(amount) FROM asset_dep WHERE asset_id=s.id),0) dep,(SELECT max(month) FROM asset_dep WHERE asset_id=s.id) last FROM assets s JOIN accounts a ON a.id=s.account_id ORDER BY s.id').map(a => ({ ...a, cost: dec(a.cost), salvage: dec(a.salvage), dep: dec(a.dep), book: dec(a.cost - a.dep) }))],
  'assets.save': ['acc', (p, u) => { const r = { name: str(p.name, 'اسم الأصل'), account_id: p.account_id || fail('اختر حساب الأصل'), start_date: /^\d{4}-\d\d-\d\d$/.test(p.start_date) ? p.start_date : fail('تاريخ بدء الاستخدام مطلوب'), cost: milli(num(p.cost, 'الكلفة')), salvage: milli(num(p.salvage, 'القيمة المتبقية')), months: Math.round(num(p.months, 'العمر')) };
    if (!r.cost) fail('الكلفة مطلوبة'); if (!r.months) fail('العمر الإنتاجي بالأشهر مطلوب'); if (r.salvage >= r.cost) fail('القيمة المتبقية يجب أن تكون أقل من الكلفة');
    if (p.id && one('SELECT 1 FROM asset_dep WHERE asset_id=?', p.id)) fail('بدأ اهتلاك هذا الأصل ولا يمكن تعديله. احذف قيود الاهتلاك أولاً'); const id = p.id ? (update('assets', p.id, r), p.id) : insert('assets', r); E.audit(u, p.id ? 'edit' : 'create', 'asset', id, r.name); return id; }],
  'assets.delete': ['acc', p => { run('DELETE FROM assets WHERE id=?', p.id); }],
  'assets.run': ['acc', (p, u) => { // قيد لكل شهر حتى الشهر المطلوب
    const to = String(p.month); if (!/^\d{4}-\d\d$/.test(to)) fail('اختر الشهر'); const b = E.base(); let made = 0; const by = new Map();
    for (const a of all('SELECT * FROM assets')) { const y0 = +a.start_date.slice(0, 4), m0 = +a.start_date.slice(5, 7) - 1; let prev = 0;
      for (let i = 1; i <= a.months; i++) { const m = new Date(Date.UTC(y0, m0 + i - 1, 1)).toISOString().slice(0, 7); if (m > to) break; const cum = i === a.months ? a.cost - a.salvage : E.roundCur((a.cost - a.salvage) * i / a.months, b), amt = cum - prev; prev = cum;
        if (!amt || one('SELECT 1 FROM asset_dep WHERE asset_id=? AND month=?', a.id, m)) continue; if (!by.has(m)) by.set(m, []); by.get(m).push([a, amt]); } }
    for (const [m, L] of [...by].sort((x, y) => x[0] < y[0] ? -1 : 1)) { const s = L.reduce((x, y) => x + y[1], 0); const j = E.postJournal({ type: 'depreciation', date: E.checkDate(endOf(m)), description: `اهتلاك شهر ${m}`, user: u, lines: [{ account_id: E.acc('dep_expense'), base: s }, ...L.map(([a, v]) => ({ account_id: E.acc('acc_dep'), base: -v, memo: a.name }))] }); for (const [a, v] of L) insert('asset_dep', { asset_id: a.id, month: m, amount: v, journal_id: j }); made++; }
    return { made };
  }],

  'fx.preview': ['acc', p => fxLines(p.date).map(x => ({ ...x, fc: dec(x.fc), book: dec(x.book), market: dec(x.market), diff: dec(x.diff) }))],
  'fx.run': ['acc', (p, u) => { const L = fxLines(E.checkDate(p.date)); if (!L.length) fail('لا توجد فروق أسعار لتسجيلها'); const lines = L.map(x => ({ account_id: x.account_id, base: x.diff, currency: x.currency, rate: x.rate, fc: 0, memo: 'فرق سعر صرف' }));
    lines.push({ account_id: E.acc('fx'), base: -L.reduce((s, x) => s + x.diff, 0) }); return E.postJournal({ type: 'reval', date: p.date, description: `تقييم أرصدة العملات بتاريخ ${p.date}`, lines, user: u }); }],
  'year.close': ['admin', (p, u) => { E.checkDate(p.date); if (p.date > E.today()) fail('لا يمكن إقفال فترة لم تنته بعد');
    const L = all("SELECT l.account_id,sum(l.debit-l.credit) v FROM journal_lines l JOIN journals j ON j.id=l.journal_id JOIN accounts a ON a.id=l.account_id WHERE a.type IN('income','expense') AND j.date<=? GROUP BY 1 HAVING v<>0", p.date).map(r => ({ account_id: r.account_id, base: -r.v }));
    let id = null; if (L.length) { L.push({ account_id: E.acc('retained'), base: -L.reduce((s, l) => s + l.base, 0) }); 
      id = E.postJournal({ type: 'closing', date: p.date, description: `إقفال الفترة المنتهية في ${p.date}`, lines: L.map(l => ({ ...l, ...forceBase(l) })), user: u }); }
    setSetting('prev_lock', getSetting('lock_date')); setSetting('lock_date', p.date); E.audit(u, 'close', 'year', id, `إقفال حتى ${p.date}`); return id; }],

  'dashboard': ['any', (p, u) => R.dashboard(u, c => can(u, c))],
  'check': ['admin', () => R.check()],
  'audit': ['admin', p => all('SELECT id,at,user_name,action,entity,entity_id,summary,before FROM audit WHERE (summary LIKE ? OR user_name LIKE ?) ORDER BY id DESC LIMIT 400', `%${opt(p.q)}%`, `%${opt(p.q)}%`)],
  'settings.save': ['admin', (p, u) => {
    if (p.company) { str(p.company.name, 'اسم الشركة'); setSetting('company', Object.fromEntries(['name', 'phone', 'address', 'tax_no', 'footer'].map(k => [k, opt(p.company[k])]))); }
    if ('default_tax' in p) { const t = num(p.default_tax, 'الضريبة'); if (t > 100) fail('الضريبة غير صالحة'); const was = getSetting('default_tax', 0); if (t !== was) run('UPDATE items SET tax_rate=? WHERE tax_rate=?', t, was); setSetting('default_tax', t); } // المواد ذات النسبة السابقة تتبع النسبة الجديدة
    if ('allow_negative' in p) { if (!p.allow_negative && one('SELECT 1 FROM (SELECT sum(qty) q FROM moves GROUP BY item_id,warehouse_id) WHERE q<0')) fail('توجد مواد برصيد سالب حالياً. سوّها قبل منع البيع على المكشوف'); setSetting('allow_negative', !!p.allow_negative); }
    if ('lock_date' in p) { if (p.lock_date && !/^\d{4}-\d\d-\d\d$/.test(p.lock_date)) fail('التاريخ غير صالح'); setSetting('lock_date', p.lock_date || null); }
    if (p.accounts) { const cur = getSetting('accounts'); for (const k in p.accounts) if (k in cur) { const a = exists('accounts', p.accounts[k]); if (!!a.is_group !== ['customers', 'suppliers'].includes(k)) fail(`«${a.name}» لا يصلح لهذا الاستخدام`); if (k === 'inventory' && cur[k] !== a.id && one('SELECT 1 FROM moves')) fail('لا يمكن تغيير حساب المخزون بعد تسجيل حركات'); cur[k] = a.id; } setSetting('accounts', cur); }
    E.audit(u, 'edit', 'settings', null, 'تعديل الإعدادات');
  }],
  'users.list': ['admin', () => all('SELECT id,username,name,role,active FROM users ORDER BY id').map(x => ({ ...x, role_name: ROLES[x.role].name }))],
  'users.save': ['admin', (p, u) => {
    if (!ROLES[p.role]) fail('اختر الصلاحية'); const r = { username: str(p.username, 'اسم المستخدم', 40), name: str(p.name, 'الاسم'), role: p.role, active: p.active === false || p.active === 0 ? 0 : 1 };
    if (p.password || !p.id) { if (String(p.password ?? '').length < 6) fail('كلمة المرور 6 أحرف على الأقل'); r.pass = hash(String(p.password)); }
    const dup = one('SELECT id FROM users WHERE username=?', r.username); if (dup && dup.id !== p.id) fail('اسم المستخدم موجود سابقاً');
    const id = p.id ? (update('users', p.id, r), p.id) : insert('users', r); if (!one("SELECT 1 FROM users WHERE role='admin' AND active=1")) fail('يجب أن يبقى مدير واحد فعّال على الأقل');
    if (p.id && p.id !== u.id && (r.pass || !r.active)) run('DELETE FROM sessions WHERE user_id=?', p.id); E.audit(u, p.id ? 'edit' : 'create', 'user', id, r.name); return id;
  }],
};
const update2 = (code, o) => run('UPDATE currencies SET name=?,rate=? WHERE code=?', o.name, o.rate, code);
const forceBase = l => { const a = one('SELECT currency FROM accounts WHERE id=?', l.account_id); return a.currency && a.currency !== E.base() ? { currency: a.currency, rate: 1, fc: 0 } : {}; };
function fxLines(date) {
  const b = E.base(), inv = E.acc('inventory');
  return all(`SELECT l.account_id,a.name,l.currency,sum(l.fc) fc,sum(l.debit-l.credit) book FROM journal_lines l JOIN journals j ON j.id=l.journal_id JOIN accounts a ON a.id=l.account_id WHERE a.type IN('asset','liability') AND l.currency<>? AND l.account_id<>? AND j.date<=? GROUP BY 1,3`, b, inv, date)
    .map(r => { const rate = E.rateOn(r.currency, date), market = E.roundCur(r.fc * rate, b); return { ...r, rate, market, diff: market - r.book }; }).filter(r => r.diff);
}
for (const [k, f] of Object.entries(reports)) API['report.' + k] = [REPORT_CAPS[k] ?? 'reports', (p, u) => { const r = f(p); if (['stock', 'itemCard'].includes(k) && !can(u, 'cost')) for (const x of r.rows ?? r) { delete x.cost; delete x.value; if (x.doc_type?.startsWith('purchase') || ['stock_in', 'opening_stock'].includes(x.doc_type)) delete x.price; } return r; }];
const WRITE = /\.(save|delete|import|act|run|close|count)$/;
export function call(name, p, user) {
  const e = Object.hasOwn(API, name) ? API[name] : fail('عملية غير معروفة');
  if (e[0] !== 'any') need(user, ...[e[0]].flat());
  const go = () => e[1](p ?? {}, user);
  try { return (WRITE.test(name) ? tx(go) : go()) ?? null; }
  catch (x) {
    if (/FOREIGN KEY/.test(x.message)) fail('لا يمكن الحذف لأن السجل مستخدم في حركات أو سجلات أخرى');
    if (/UNIQUE/.test(x.message)) fail('توجد قيمة مكررة (الاسم أو الرمز أو الباركود)');
    throw x;
  }
}
