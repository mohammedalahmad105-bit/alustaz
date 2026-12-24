import { all, one, getSetting } from './db.js';
import { dec, fail, DOCS, base, rateOn, roundCur, today } from './engine.js';

const J = 'journal_lines l JOIN journals j ON j.id=l.journal_id';
const d8 = (d, def) => { if (!d) return def; if (!/^\d{4}-\d\d-\d\d$/.test(d)) fail('التاريخ غير صالح'); return d; };
const range = p => [d8(p.from, '0000-01-01'), d8(p.to, '9999-12-31')];
const ids = id => all('WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT a.id FROM accounts a JOIN t ON a.parent_id=t.id) SELECT id FROM t', id).map(r => r.id);
const D = o => { for (const k in o) if (typeof o[k] === 'number' && MONEY.has(k)) o[k] = dec(o[k]); return o; };
const MONEY = new Set(['debit', 'credit', 'opening', 'closing', 'balance', 'amount', 'fc', 'qty', 'value', 'sales', 'cost', 'profit', 'net', 'tax', 'total', 'paid', 'running', 'min_qty', 'd0', 'd30', 'd60', 'd90', 'in_qty', 'out_qty', 'purchases', 'limit']);

function tree(vals, types) { // vals: Map(id -> object أرقام) ؛ يجمع نحو الأعلى
  const A = all('SELECT id,code,name,parent_id,type,is_group FROM accounts ORDER BY code').filter(a => !types || types.includes(a.type));
  const by = new Map(A.map(a => [a.id, { ...a }])), kids = new Map();
  for (const a of by.values()) { if (!kids.has(a.parent_id)) kids.set(a.parent_id, []); kids.get(a.parent_id).push(a); }
  const out = [];
  const walk = (a, depth) => {
    const at = out.length; out.push(a); a.depth = depth; a.v = { ...(vals.get(a.id) ?? {}) };
    for (const k of kids.get(a.id) ?? []) { walk(k, depth + 1); for (const x in k.v) a.v[x] = (a.v[x] ?? 0) + k.v[x]; }
    if (!Object.values(a.v).some(Boolean) ) out.splice(at);
  };
  for (const r of by.values()) if (!by.has(r.parent_id)) walk(r, 0);
  return out;
}

export function trial(p) {
  const [f, t] = range(p);
  const rows = all(`SELECT l.account_id id, sum(CASE WHEN j.date<? THEN l.debit-l.credit ELSE 0 END) o, sum(CASE WHEN j.date>=? THEN l.debit ELSE 0 END) d, sum(CASE WHEN j.date>=? THEN l.credit ELSE 0 END) c
    FROM ${J} WHERE j.date<=? GROUP BY 1`, f, f, f, t);
  const R = tree(new Map(rows.map(r => [r.id, { o: r.o, d: r.d, c: r.c }])));
  const sum = k => dec(rows.reduce((s, r) => s + r[k], 0));
  const cl = rows.map(r => r.o + r.d - r.c);
  return { rows: R.map(a => ({ id: a.id, code: a.code, name: a.name, depth: a.depth, is_group: a.is_group, opening: dec(a.v.o ?? 0), debit: dec(a.v.d ?? 0), credit: dec(a.v.c ?? 0), closing: dec((a.v.o ?? 0) + (a.v.d ?? 0) - (a.v.c ?? 0)) })),
    totals: { opening: sum('o'), debit: sum('d'), credit: sum('c'), close_debit: dec(cl.filter(x => x > 0).reduce((a, b) => a + b, 0)), close_credit: dec(-cl.filter(x => x < 0).reduce((a, b) => a + b, 0)) } };
}

export function ledger(p) {
  const a = one('SELECT * FROM accounts WHERE id=?', p.account_id) ?? fail('اختر الحساب');
  const [f, t] = range(p), list = ids(a.id).join(), cur = p.currency || null;
  const amt = cur ? 'l.fc' : '(l.debit-l.credit)', w = cur ? 'AND l.currency=?' : '', x = cur ? [cur] : [];
  let run = one(`SELECT coalesce(sum(${amt}),0) b FROM ${J} WHERE l.account_id IN (${list}) AND j.date<? ${w}`, f, ...x).b;
  const opening = run; let td = 0, tc = 0;
  const rows = all(`SELECT j.id journal_id,j.date,j.type,j.number,j.description,j.ref_type,j.ref_id,d.type doc_type,d.number doc_number,l.memo,l.currency,l.fc,l.rate,${amt} amt,a.name account,c.name cost_center,
      (SELECT group_concat(DISTINCT a2.name) FROM journal_lines l2 JOIN accounts a2 ON a2.id=l2.account_id WHERE l2.journal_id=j.id AND l2.account_id<>l.account_id) contra
    FROM ${J} JOIN accounts a ON a.id=l.account_id LEFT JOIN docs d ON j.ref_type='doc' AND d.id=j.ref_id LEFT JOIN cost_centers c ON c.id=l.cost_center_id
    WHERE l.account_id IN (${list}) AND j.date BETWEEN ? AND ? ${w} ORDER BY j.date,j.id,l.id`, f, t, ...x)
    .map(r => { run += r.amt; if (r.amt > 0) td += r.amt; else tc -= r.amt; const { amt, ...o } = r; return { ...o, fc: dec(r.fc), debit: dec(Math.max(amt, 0)), credit: dec(Math.max(-amt, 0)), running: dec(run) }; });
  const by_currency = all(`SELECT l.currency,sum(l.fc) balance,sum(l.debit-l.credit) amount FROM ${J} WHERE l.account_id IN (${list}) AND j.date<=? GROUP BY 1`, t).map(D);
  return { account: { id: a.id, code: a.code, name: a.name }, currency: cur ?? base(), opening: dec(opening), rows, debit: dec(td), credit: dec(tc), closing: dec(run), by_currency, party: one('SELECT id,name,phone FROM parties WHERE account_id=?', a.id) };
}

const nets = (f, t, types, noClosing) => new Map(all(`SELECT l.account_id id,sum(l.debit-l.credit) v FROM ${J} JOIN accounts a ON a.id=l.account_id WHERE j.date BETWEEN ? AND ? AND a.type IN (${types.map(x => `'${x}'`)}) ${noClosing ? "AND j.type<>'closing'" : ''} GROUP BY 1`, f, t).map(r => [r.id, { v: r.v }]));
const sect = (vals, type, sign) => { const r = tree(vals, [type]); return { rows: r.map(a => ({ id: a.id, code: a.code, name: a.name, depth: a.depth, is_group: a.is_group, amount: dec(sign * (a.v.v ?? 0)) })), total: dec(sign * r.filter(a => a.depth === 0).reduce((s, a) => s + (a.v.v ?? 0), 0)) }; };
export function income(p) {
  const [f, t] = range(p), v = nets(f, t, ['income', 'expense'], true);
  const inc = sect(v, 'income', -1), exp = sect(v, 'expense', 1), A = getSetting('accounts');
  const g = k => v.get(A[k])?.v ?? 0;
  const net_sales = -(g('sales') + g('sales_return') + g('sales_discount'));
  return { income: inc, expense: exp, net_sales: dec(net_sales), gross: dec(net_sales - g('cogs')), net: dec(Math.round((inc.total - exp.total) * 1000)) };
}
export function balance(p) {
  const t = d8(p.to, today()), v = nets('0000-01-01', t, ['asset', 'liability', 'equity']);
  const pl = [...nets('0000-01-01', t, ['income', 'expense']).values()].reduce((s, r) => s - r.v, 0);
  const a = sect(v, 'asset', 1), l = sect(v, 'liability', -1), e = sect(v, 'equity', -1);
  return { to: t, asset: a, liability: l, equity: e, current: dec(pl), total_right: dec(Math.round((l.total + e.total) * 1000) + pl) };
}
export function daybook(p) {
  const [f, t] = range(p);
  const js = all(`SELECT j.*,u.name user,d.type doc_type,d.number doc_number FROM journals j LEFT JOIN users u ON u.id=j.created_by LEFT JOIN docs d ON j.ref_type='doc' AND d.id=j.ref_id WHERE j.date BETWEEN ? AND ? ORDER BY j.date,j.id LIMIT 3000`, f, t);
  const q = 'SELECT l.debit,l.credit,l.currency,l.fc,l.memo,a.code,a.name FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.journal_id=? ORDER BY l.id';
  return js.map(j => ({ ...j, lines: all(q, j.id).map(D) }));
}
// أعمار الديون: التسديدات تُطفئ الأقدم استحقاقاً أولاً
export function aging(p) {
  const kind = p.kind === 'supplier' ? 'supplier' : 'customer', t = d8(p.to, today()), s = kind === 'customer' ? 1 : -1;
  const out = [];
  for (const y of all('SELECT * FROM parties WHERE kind=? ORDER BY name', kind)) {
    const L = all(`SELECT coalesce(d.due_date,j.date) due,l.debit-l.credit v FROM ${J} LEFT JOIN docs d ON j.ref_type='doc' AND d.id=j.ref_id WHERE l.account_id=? AND j.date<=?`, y.account_id, t);
    let bal = 0, pay = 0; const inv = [];
    for (const r of L) { const v = r.v * s; bal += v; if (v > 0) inv.push([r.due, v]); else pay -= v; }
    if (!bal) continue;
    const r = { id: y.id, account_id: y.account_id, name: y.name, phone: y.phone, balance: bal, d0: 0, d30: 0, d60: 0, d90: 0, not_due: 0 };
    inv.sort((a, b) => a[0] < b[0] ? -1 : 1);
    for (let [due, v] of inv) {
      const k = Math.min(pay, v); pay -= k; v -= k; if (!v) continue;
      const days = Math.round((Date.parse(t) - Date.parse(due)) / 864e5);
      if (days <= 0) r.not_due += v; else if (days <= 30) r.d0 += v; else if (days <= 60) r.d30 += v; else if (days <= 90) r.d60 += v; else r.d90 += v;
    }
    r.not_due = dec(r.not_due - pay); out.push(D(r));
  }
  return out;
}
export function stock(p) {
  const t = d8(p.to, '9999-12-31'), wh = Number(p.warehouse_id) || 0;
  return all(`SELECT i.id,i.code,i.name,i.category,i.min_qty,u.name unit,coalesce(sum(m.qty),0) all_qty,coalesce(sum(m.value-m.variance),0) val,coalesce(sum(CASE WHEN ?=0 OR m.warehouse_id=? THEN m.qty ELSE 0 END),0) qty
    FROM items i JOIN item_units u ON u.id=(SELECT id FROM item_units WHERE item_id=i.id ORDER BY factor=1 DESC,id LIMIT 1) LEFT JOIN moves m ON m.item_id=i.id AND m.date<=? WHERE i.kind='stock' GROUP BY i.id ORDER BY i.name`, wh, wh, t)
    .map(r => { const c = r.all_qty ? r.val / r.all_qty : 0; return { id: r.id, code: r.code, name: r.name, category: r.category, unit: r.unit, min_qty: dec(r.min_qty), qty: dec(r.qty), cost: c, value: r.qty === r.all_qty ? dec(r.val) : roundCur(r.qty * c, base()) / 1000, low: r.min_qty > 0 && r.qty <= r.min_qty }; })
    .filter(r => p.low ? r.low : p.all || r.qty);
}
export function itemCard(p) {
  const it = one('SELECT * FROM items WHERE id=?', p.item_id) ?? fail('اختر المادة'), [f, t] = range(p), wh = Number(p.warehouse_id) || 0;
  let q = one('SELECT coalesce(sum(qty),0) q FROM moves WHERE item_id=? AND date<? AND (?=0 OR warehouse_id=?)', it.id, f, wh, wh).q; const opening = dec(q);
  const rows = all(`SELECT m.date,m.qty,m.value,w.name warehouse,d.id doc_id,d.type doc_type,d.number doc_number,p.name party,l.price,d.currency,l.unit FROM moves m JOIN docs d ON d.id=m.doc_id JOIN doc_lines l ON l.id=m.line_id JOIN warehouses w ON w.id=m.warehouse_id LEFT JOIN parties p ON p.id=d.party_id
    WHERE m.item_id=? AND m.date BETWEEN ? AND ? AND (?=0 OR m.warehouse_id=?) ORDER BY m.date,m.prio,m.doc_id,m.id`, it.id, f, t, wh, wh)
    .map(r => { q += r.qty; return { ...r, qty: undefined, in_qty: dec(Math.max(r.qty, 0)), out_qty: dec(Math.max(-r.qty, 0)), cost: r.value ? Math.abs(r.value / r.qty) : null, value: dec(r.value), running: dec(q) }; });
  return { item: { id: it.id, name: it.name, code: it.code }, opening, rows, closing: dec(q) };
}
const GROUPS = {
  item: ['i.id', "i.name"], category: ['i.category', "CASE WHEN i.category='' THEN 'بدون تصنيف' ELSE i.category END"], party: ['coalesce(d.party_id,0)', "coalesce(p.name,'مبيعات نقدية')"],
  month: ["substr(d.date,1,7)", "substr(d.date,1,7)"], day: ['d.date', 'd.date'], user: ['d.created_by', "coalesce(us.name,'-')"], warehouse: ['d.warehouse_id', 'w.name'], doc: ['d.id', "'فاتورة '||d.number||' - '||coalesce(p.name,'نقدي')"],
};
export function sales(p) {
  const [f, t] = range(p), g = GROUPS[p.group] ?? GROUPS.item;
  return all(`SELECT ${g[0]} id,${g[1]} label,sum(CASE WHEN d.type='sale' THEN l.base_qty ELSE -l.base_qty END) qty,sum(CASE WHEN d.type='sale' THEN l.base_net ELSE -l.base_net END) sales,
      sum(-coalesce((SELECT sum(m.value) FROM moves m WHERE m.line_id=l.id),0)) cost
    FROM doc_lines l JOIN docs d ON d.id=l.doc_id JOIN items i ON i.id=l.item_id LEFT JOIN parties p ON p.id=d.party_id LEFT JOIN users us ON us.id=d.created_by LEFT JOIN warehouses w ON w.id=d.warehouse_id
    WHERE d.type IN('sale','sale_return') AND d.date BETWEEN ? AND ? GROUP BY ${g[0]} ORDER BY ${['month', 'day'].includes(p.group) ? '1' : '4 DESC'}`, f, t)
    .map(r => { r.profit = r.sales - r.cost; r.margin = r.sales ? r.profit / r.sales * 100 : 0; return D(r); });
}
export function vat(p) {
  const [f, t] = range(p);
  const rows = all(`SELECT d.type,l.tax_rate,sum(l.base_net) net,sum(l.tax*d.rate) tax FROM doc_lines l JOIN docs d ON d.id=l.doc_id WHERE d.type IN('sale','sale_return','purchase','purchase_return') AND d.date BETWEEN ? AND ? GROUP BY 1,2 ORDER BY 1,2`, f, t)
    .map(r => ({ ...D(r), name: DOCS[r.type].name }));
  const A = getSetting('accounts'), m = id => dec(one(`SELECT coalesce(sum(l.credit-l.debit),0) v FROM ${J} WHERE l.account_id=? AND j.date BETWEEN ? AND ?`, id, f, t).v);
  return { rows, output: m(A.vat_out), input: -m(A.vat_in) };
}
export function costCenters(p) {
  const [f, t] = range(p);
  return all(`SELECT coalesce(c.id,0) id,coalesce(c.name,'بدون مركز كلفة') label,sum(CASE WHEN a.type='income' THEN l.credit-l.debit ELSE 0 END) sales,sum(CASE WHEN a.type='expense' THEN l.debit-l.credit ELSE 0 END) cost
    FROM ${J} JOIN accounts a ON a.id=l.account_id LEFT JOIN cost_centers c ON c.id=l.cost_center_id WHERE a.type IN('income','expense') AND j.type<>'closing' AND j.date BETWEEN ? AND ? GROUP BY 1 ORDER BY 2`, f, t).map(r => D({ ...r, profit: r.sales - r.cost }));
}
export function stagnant(p) {
  const days = Math.max(Number(p.days) || 60, 1);
  return all(`SELECT i.id,i.code,i.name,i.qty,i.value,(SELECT max(d.date) FROM doc_lines l JOIN docs d ON d.id=l.doc_id WHERE l.item_id=i.id AND d.type='sale') last_sale FROM items i WHERE i.kind='stock' AND i.qty>0 ORDER BY i.value DESC`)
    .map(r => ({ ...D(r), days: r.last_sale ? Math.round((Date.parse(today()) - Date.parse(r.last_sale)) / 864e5) : null })).filter(r => r.days == null || r.days >= days);
}
export function check() {
  const A = getSetting('accounts');
  const gl = one('SELECT coalesce(sum(debit-credit),0) v FROM journal_lines WHERE account_id=?', A.inventory).v, st = one('SELECT coalesce(sum(value),0) v FROM items').v;
  const manual = one("SELECT coalesce(sum(l.debit-l.credit),0) v FROM journal_lines l JOIN journals j ON j.id=l.journal_id WHERE l.account_id=? AND j.type<>'doc'", A.inventory).v;
  const bad = all('SELECT j.id FROM journals j JOIN journal_lines l ON l.journal_id=j.id GROUP BY j.id HAVING sum(l.debit)<>sum(l.credit)').length;
  const t = one('SELECT coalesce(sum(debit),0) d,coalesce(sum(credit),0) c FROM journal_lines');
  const drift = one('SELECT count(*) n FROM items i WHERE i.qty<>(SELECT coalesce(sum(qty),0) FROM moves m WHERE m.item_id=i.id)').n;
  const neg = one('SELECT count(*) n FROM items WHERE qty<0').n;
  const bal = balance({ to: '9999-12-31' });
  return [
    { name: 'كل القيود متوازنة', ok: !bad, detail: bad ? `${bad} قيد غير متوازن` : `مدين ${dec(t.d).toLocaleString('en')} = دائن ${dec(t.c).toLocaleString('en')}` },
    { name: 'الميزانية العمومية متوازنة', ok: Math.abs(bal.asset.total - bal.total_right) < 0.001, detail: `الموجودات ${bal.asset.total.toLocaleString('en')}` },
    { name: 'حساب المخزون يطابق قيمة المواد', ok: gl === st, detail: `الدفتر ${dec(gl).toLocaleString('en')}، المواد ${dec(st).toLocaleString('en')}${manual ? `، منها قيود يدوية ${dec(manual).toLocaleString('en')}` : ''}` },
    { name: 'كميات المواد تطابق الحركات', ok: !drift, detail: drift ? `${drift} مادة مختلفة` : 'مطابقة' },
    { name: 'لا توجد كميات سالبة', ok: !neg, detail: neg ? `${neg} مادة برصيد سالب` : 'لا يوجد' },
    { name: 'سلامة ملف قاعدة البيانات', ok: one('PRAGMA integrity_check').integrity_check === 'ok', detail: 'فحص SQLite' },
  ];
}
export function dashboard(user, can) {
  const t = today(), m = t.slice(0, 7), A = getSetting('accounts');
  const o = { today: t };
  if (can('sales') || can('reports')) {
    const s = (f, x) => one("SELECT coalesce(sum(CASE WHEN d.type='sale' THEN l.base_net ELSE -l.base_net END),0) v FROM doc_lines l JOIN docs d ON d.id=l.doc_id WHERE d.type IN('sale','sale_return') AND d.date BETWEEN ? AND ?", f, x).v;
    o.sales_today = dec(s(t, t)); o.sales_month = dec(s(m + '-01', t));
    o.count_today = one("SELECT count(*) n FROM docs WHERE type='sale' AND date=?", t).n;
  }
  o.low = stock({ low: 1 }).slice(0, 8).map(({ id, name, qty, min_qty, unit }) => ({ id, name, qty, min_qty, unit }));
  if (can('reports')) {
    o.net_month = income({ from: m + '-01', to: t }).net;
    o.cash = all(`SELECT a.id,a.name,a.currency,coalesce(sum(l.debit-l.credit),0) balance,coalesce(sum(l.fc),0) fc FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id WHERE a.is_cash=1 AND a.active=1 GROUP BY a.id ORDER BY a.code`).map(D);
    const cg = k => dec(one(`SELECT coalesce(sum(debit-credit),0) v FROM journal_lines WHERE account_id IN (${ids(A[k]).join()})`).v);
    o.receivable = cg('customers'); o.payable = -cg('suppliers');
    o.months = [];
    for (let i = 11; i >= 0; i--) { const x = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7);
      o.months.push(D({ month: x, ...one(`SELECT coalesce(sum(CASE d.type WHEN 'sale' THEN l.base_net WHEN 'sale_return' THEN -l.base_net END),0) sales,coalesce(sum(CASE d.type WHEN 'purchase' THEN l.base_net WHEN 'purchase_return' THEN -l.base_net END),0) purchases FROM doc_lines l JOIN docs d ON d.id=l.doc_id WHERE d.date>=? AND d.date<=?`, x + '-01', x + '-31') })); }
    o.top = sales({ from: m + '-01', to: t, group: 'item' }).slice(0, 6).map(r => ({ label: r.label, sales: r.sales }));
    o.overdue = aging({ kind: 'customer' }).map(r => ({ ...r, late: r.d0 + r.d30 + r.d60 + r.d90 })).filter(r => r.late > 0).sort((a, b) => b.late - a.late).slice(0, 6);
    o.cheques = all("SELECT c.id,c.dir,c.number,c.due_date,c.amount,c.currency,a.name account FROM cheques c JOIN accounts a ON a.id=c.account_id WHERE c.status='pending' AND c.due_date<=date(?, '+7 day') ORDER BY c.due_date LIMIT 8", t).map(D);
  }
  return o;
}
export { ids, D };
