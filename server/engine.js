// محرك الترحيل: القيود، الفواتير، حركة المخزون والمتوسط المرجح مع إعادة احتساب تلقائية للمستندات ذات التاريخ السابق.
import { all, one, run, insert, update, getSetting, UserError } from './db.js';

export const fail = (m, c) => { throw new UserError(m, c); };
const MAX = 9e12;
export const rnd = x => Math.sign(x) * Math.round(Math.abs(x) + 1e-6);
export const milli = (v, label = 'القيمة') => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || Math.abs(n) > MAX) fail(`${label} غير صالحة`);
  return rnd(n * 1000);
};
export const dec = v => v / 1000;
const today = () => new Date().toLocaleDateString('en-CA');
export const base = () => getSetting('base_currency');
export function curr(code) { return one('SELECT * FROM currencies WHERE code=?', code) ?? fail(`العملة ${code} غير معرّفة`); }
export function roundCur(v, code) { const step = 10 ** (3 - curr(code).decimals); return rnd(v / step) * step; }
export function rateOn(code, date) {
  if (code === base()) return 1;
  return one('SELECT rate FROM rates WHERE code=? AND date<=? ORDER BY date DESC LIMIT 1', code, date)?.rate ?? curr(code).rate;
}
export const acc = key => getSetting('accounts')?.[key] ?? fail(`الحساب الافتراضي «${key}» غير محدد في الإعدادات`);
export function checkDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d) fail('التاريخ غير صالح');
  const lock = getSetting('lock_date');
  if (lock && d <= lock) fail(`الفترة مقفلة حتى ${lock}. لا يمكن الإضافة أو التعديل قبل هذا التاريخ`);
  return d;
}
export const nextNumber = (table, type) => one(`SELECT coalesce(max(number),0)+1 n FROM ${table} WHERE type=?`, type).n;
export function checkVersion(cur, sent) { if (sent != null && cur !== sent) fail('عدّل مستخدم آخر هذا السند بعد أن فتحته. أعد فتحه ثم كرر التعديل', 'STALE'); }
export function audit(user, action, entity, id, summary = '', before = null) {
  insert('audit', { user_id: user?.id, user_name: user?.name, action, entity, entity_id: id, summary, before: before && JSON.stringify(before) });
}
// يوزع مبلغاً على أوزان بحيث يساوي المجموع المبلغ تماماً
export function allocate(total, weights, step = 1) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length) return [];
  let used = 0, cum = 0;
  return weights.map((w, i) => {
    cum += w;
    const upto = i === weights.length - 1 ? total : rnd((sum ? total * cum / sum : total * (i + 1) / weights.length) / step) * step;
    const part = upto - used; used = upto; return part;
  });
}

/* ---------- القيود ---------- */
// السطر: {account_id, base (موجب مدين / سالب دائن), currency, rate, fc, cc, memo}
export function postJournal(j) {
  const b = base();
  const lines = j.lines.filter(l => l.base || l.fc).map(l => {
    const a = one('SELECT * FROM accounts WHERE id=?', l.account_id) ?? fail('حساب غير موجود في القيد');
    if (a.is_group) fail(`الحساب «${a.name}» رئيسي ولا يقبل الحركة. اختر حساباً فرعياً`);
    let { currency = b, rate = 1, fc = l.base } = l;
    if (a.currency && a.currency !== currency) {
      currency = a.currency; rate = rateOn(currency, j.date);
      fc = currency === b ? l.base : roundCur(l.base / rate, currency);
    }
    return { account_id: a.id, base: l.base, currency, rate, fc, cost_center_id: l.cc, memo: l.memo ?? '' };
  });
  const diff = lines.reduce((s, l) => s + l.base, 0);
  if (diff) fail(`القيد غير متوازن. الفرق ${dec(diff).toLocaleString('en')}`);
  if (lines.length < 2) fail('القيد يحتاج سطرين على الأقل');
  const head = { type: j.type, date: j.date, description: j.description ?? '', ref_type: j.ref_type, ref_id: j.ref_id, main_account_id: j.main_account_id, currency: j.currency ?? b, rate: j.rate ?? 1 };
  let id = j.id;
  if (id) {
    update('journals', id, head);
    run('UPDATE journals SET version=version+1 WHERE id=?', id);
    run('DELETE FROM journal_lines WHERE journal_id=?', id);
  } else id = insert('journals', { ...head, number: j.number || nextNumber('journals', j.type), created_by: j.user?.id });
  for (const l of lines) insert('journal_lines', { journal_id: id, account_id: l.account_id, debit: Math.max(l.base, 0), credit: Math.max(-l.base, 0), currency: l.currency, rate: l.rate, fc: l.fc, cost_center_id: l.cost_center_id, memo: l.memo });
  return id;
}
export const accountBalance = (id, date = '9999-12-31') =>
  one('SELECT coalesce(sum(l.debit-l.credit),0) b FROM journal_lines l JOIN journals j ON j.id=l.journal_id WHERE l.account_id=? AND j.date<=?', id, date).b;

/* ---------- المستندات ---------- */
export const DOCS = {
  sale: { name: 'فاتورة مبيع', stock: -1, party: 1, kind: 'customer', cap: 'sales' },
  sale_return: { name: 'مرتجع مبيع', stock: 1, party: -1, kind: 'customer', cap: 'sales' },
  purchase: { name: 'فاتورة شراء', stock: 1, party: -1, kind: 'supplier', cap: 'purchase' },
  purchase_return: { name: 'مرتجع شراء', stock: -1, party: 1, kind: 'supplier', cap: 'purchase' },
  quote: { name: 'عرض سعر', stock: 0, party: 0, kind: 'customer', cap: 'sales' },
  purchase_order: { name: 'طلب شراء', stock: 0, party: 0, kind: 'supplier', cap: 'purchase' },
  opening_stock: { name: 'بضاعة أول المدة', stock: 1, party: 0, cap: 'stock' },
  stock_in: { name: 'إدخال مخزون', stock: 1, party: 0, cap: 'stock' },
  stock_out: { name: 'إخراج مخزون', stock: -1, party: 0, cap: 'stock' },
  transfer: { name: 'مناقلة', stock: 0, party: 0, cap: 'stock' },
  production: { name: 'أمر تصنيع', stock: 0, party: 0, cap: 'stock' },
};

export function saveDoc(d, user) {
  const T = DOCS[d.type] ?? fail('نوع المستند غير معروف');
  const b = base();
  checkDate(d.date);
  let old = null; const affected = new Set();
  if (d.id) {
    old = one('SELECT * FROM docs WHERE id=?', d.id) ?? fail('المستند غير موجود');
    if (old.type !== d.type) fail('لا يمكن تغيير نوع المستند');
    checkVersion(old.version, d.version); checkDate(old.date);
    old.lines = all('SELECT * FROM doc_lines WHERE doc_id=? ORDER BY pos', d.id);
    all('SELECT DISTINCT item_id FROM moves WHERE doc_id=?', d.id).forEach(r => affected.add(r.item_id));
  }
  if (d.due_date) { if (!/^\d{4}-\d\d-\d\d$/.test(d.due_date)) fail('تاريخ الاستحقاق غير صالح'); if (d.due_date < d.date) fail('تاريخ الاستحقاق قبل تاريخ المستند'); }
  const invoice = !!T.kind;
  const currency = d.currency || b, rate = currency === b ? 1 : Number(d.rate);
  curr(currency);
  if (!(rate > 0) || !Number.isFinite(rate)) fail('سعر الصرف يجب أن يكون أكبر من الصفر');
  const party = d.party_id ? one('SELECT * FROM parties WHERE id=?', d.party_id) ?? fail('الطرف غير موجود') : null;
  if (!d.warehouse_id && !['quote', 'purchase_order'].includes(d.type)) fail('اختر المستودع');
  if (d.type === 'transfer' && (!d.to_warehouse_id || d.to_warehouse_id === d.warehouse_id)) fail('اختر مستودعاً آخر للاستلام');
  if (!d.lines?.length) fail('أضف مادة واحدة على الأقل');

  const step = 10 ** (3 - curr(currency).decimals);
  const lines = d.lines.map((l, i) => {
    const n = i + 1, it = one('SELECT * FROM items WHERE id=?', l.item_id) ?? fail(`السطر ${n}: اختر المادة`);
    const u = one('SELECT * FROM item_units WHERE item_id=? AND name=?', it.id, l.unit) ?? fail(`السطر ${n}: الوحدة «${l.unit ?? ''}» غير معرّفة للمادة ${it.name}`);
    const qty = milli(l.qty, 'الكمية'), price = Number(l.price ?? 0), disc = Number(l.discount ?? 0), tr = Number(l.tax_rate ?? 0);
    if (qty <= 0) fail(`السطر ${n}: الكمية يجب أن تكون أكبر من الصفر`);
    if (!(price >= 0) || price > MAX) fail(`السطر ${n}: السعر غير صالح`);
    if (!(disc >= 0 && disc <= 100)) fail(`السطر ${n}: الحسم يجب أن يكون بين 0 و100٪`);
    if (!(tr >= 0 && tr <= 100)) fail(`السطر ${n}: نسبة الضريبة غير صالحة`);
    const base_qty = rnd(qty * u.factor);
    if (base_qty <= 0) fail(`السطر ${n}: الكمية صغيرة جداً`);
    const gross = rnd(qty * price / step) * step;
    if (gross > MAX) fail(`السطر ${n}: المبلغ كبير جداً`);
    return { id: l.id, item: it, role: d.type === 'production' ? (l.role === 'product' ? 'product' : 'component') : 'item', unit: u.name, factor: u.factor, qty, base_qty, price, discount: disc,
      net: gross - rnd(gross * disc / 100 / step) * step, tax_rate: invoice ? tr : 0, ref_line_id: l.ref_line_id ?? null, notes: l.notes ?? '' };
  });
  if (d.type === 'production' && (lines.filter(l => l.role === 'product').length !== 1 || lines.length < 2)) fail('أمر التصنيع يحتاج منتجاً واحداً ومادة أولية واحدة على الأقل');
  if (d.type === 'production') { const p = lines.find(l => l.role === 'product'); if (lines.some(l => l !== p && l.item.id === p.item.id)) fail('المنتج لا يمكن أن يكون من مواده الأولية'); }
  if (!invoice && lines.some(l => l.item.kind !== 'stock')) fail('الخدمات لا تدخل في حركات المخزون');

  // الإجماليات بعملة المستند
  const subtotal = lines.reduce((s, l) => s + l.net, 0);
  const discount = invoice ? roundCur(milli(d.discount, 'الحسم'), currency) : 0, extra = invoice ? roundCur(milli(d.extra, 'الإضافات'), currency) : 0;
  if (discount < 0 || discount > subtotal) fail('الحسم أكبر من مجموع الفاتورة');
  if (extra < 0) fail('الإضافات لا يمكن أن تكون سالبة');
  const hd = allocate(discount, lines.map(l => l.net), step);
  lines.forEach((l, i) => { l.taxable = l.net - hd[i]; l.tax = rnd(l.taxable * l.tax_rate / 100 / step) * step; });
  const tax = lines.reduce((s, l) => s + l.tax, 0), total = subtotal - discount + tax + extra;
  let paid = 0;
  if (T.party) {
    paid = party ? roundCur(milli(d.paid, 'المدفوع'), currency) : total;
    if (paid < 0 || paid > total) fail('المبلغ المدفوع أكبر من قيمة الفاتورة');
    if (!party && !d.cash_account_id) fail('اختر الزبون أو المورد، أو حساب الصندوق للفاتورة النقدية');
    if (paid && !d.cash_account_id) fail('اختر حساب الصندوق للمبلغ المدفوع');
  }
  const landed = ['purchase', 'production'].includes(d.type) ? roundCur(milli(d.landed_cost, 'المصاريف'), b) : 0;
  if (landed < 0) fail('المصاريف لا يمكن أن تكون سالبة');
  if (landed && !d.landed_account_id) fail('اختر الحساب الذي دُفعت منه المصاريف');

  // القيمة بالعملة الأساسية لكل سطر، مجموعها يطابق المستند تماماً
  const toBase = v => roundCur(v * rate, b), bstep = 10 ** (3 - curr(b).decimals);
  const pool = invoice ? toBase(total) - toBase(tax) - (d.type.startsWith('purchase') ? 0 : toBase(extra)) : toBase(subtotal);
  const bn = allocate(pool, lines.map(l => l.taxable), bstep);
  lines.forEach((l, i) => l.base_net = bn[i]);

  const head = { type: d.type, date: d.date, due_date: invoice ? d.due_date || null : null, party_id: party?.id, cash_account_id: paid ? d.cash_account_id : null,
    contra_account_id: !invoice ? d.contra_account_id || null : null, warehouse_id: d.warehouse_id, to_warehouse_id: d.type === 'transfer' ? d.to_warehouse_id : null, cost_center_id: d.cost_center_id || null,
    currency, rate, price_level: d.price_level ?? 3, subtotal, discount, tax, extra, total, paid, landed_cost: landed, landed_account_id: landed ? d.landed_account_id : null, ref_doc_id: d.ref_doc_id || null, notes: d.notes ?? '' };
  let id = d.id;
  if (id) { update('docs', id, head); run('UPDATE docs SET version=version+1 WHERE id=?', id); run('DELETE FROM moves WHERE doc_id=?', id); }
  else {
    const number = d.number ? Number(d.number) : nextNumber('docs', d.type);
    if (!Number.isInteger(number) || number < 1) fail('رقم المستند غير صالح');
    if (one('SELECT 1 FROM docs WHERE type=? AND number=?', d.type, number)) fail(`الرقم ${number} مستخدم سابقاً`);
    id = insert('docs', { ...head, number, created_by: user?.id });
  }
  const keep = new Set(old?.lines.map(l => l.id)), used = new Set();
  lines.forEach((l, i) => {
    const row = { doc_id: id, pos: i, role: l.role, item_id: l.item.id, unit: l.unit, factor: l.factor, qty: l.qty, base_qty: l.base_qty, price: l.price, discount: l.discount, net: l.net, tax_rate: l.tax_rate, tax: l.tax, base_net: l.base_net, ref_line_id: l.ref_line_id, notes: l.notes };
    if (l.id && keep.has(l.id) && !used.has(l.id)) { update('doc_lines', l.id, row); used.add(l.id); } else { l.id = insert('doc_lines', row); used.add(l.id); }
  });
  for (const lid of keep) if (!used.has(lid)) {
    if (one('SELECT 1 FROM doc_lines WHERE ref_line_id=?', lid)) fail('لا يمكن حذف سطر عليه مرتجع مرتبط');
    run('DELETE FROM doc_lines WHERE id=?', lid);
  }
  checkReturns(id, d.type, lines);

  // حركات المخزون
  const prio = d.type === 'opening_stock' ? 0 : ['purchase', 'stock_in'].includes(d.type) ? 1 : 2;
  const mv = (l, wh, qty, mode, fixed = 0) => { insert('moves', { doc_id: id, line_id: l.id, item_id: l.item.id, warehouse_id: wh, date: d.date, prio, qty, mode, fixed }); affected.add(l.item.id); };
  const stockLines = lines.filter(l => l.item.kind === 'stock');
  if (T.stock > 0) {
    const cost = d.type !== 'sale_return', share = allocate(landed, stockLines.map(l => l.base_net), bstep);
    stockLines.forEach((l, i) => mv(l, d.warehouse_id, l.base_qty, cost ? 'fixed' : 'avg', cost ? l.base_net + share[i] : 0));
  } else if (T.stock < 0) stockLines.forEach(l => mv(l, d.warehouse_id, -l.base_qty, 'avg'));
  else if (d.type === 'transfer') lines.forEach(l => { mv(l, d.warehouse_id, -l.base_qty, 'transfer'); mv(l, d.to_warehouse_id, l.base_qty, 'transfer'); });
  else if (d.type === 'production') {
    lines.filter(l => l.role === 'component').forEach(l => mv(l, d.warehouse_id, -l.base_qty, 'avg'));
    lines.filter(l => l.role === 'product').forEach(l => mv(l, d.warehouse_id, l.base_qty, 'made', landed));
  }
  if (landed && d.type === 'purchase' && !stockLines.length) fail('مصاريف الشراء تحتاج مادة مخزنية واحدة على الأقل لتحميلها عليها');
  const touched = replay(affected); touched.add(id);
  for (const t of touched) postDoc(t, user);

  if (d.type === 'sale' && party?.credit_limit && !d.force) {
    const bal = accountBalance(party.account_id);
    if (bal > party.credit_limit && total > paid) fail(`رصيد ${party.name} سيصبح ${dec(bal).toLocaleString('en')} وهو أعلى من سقف الدين ${dec(party.credit_limit).toLocaleString('en')}`, 'CREDIT');
  }
  audit(user, old ? 'edit' : 'create', 'doc', id, `${T.name} ${one('SELECT number FROM docs WHERE id=?', id).number}`, old);
  return id;
}

function checkReturns(id, type, lines) {
  const want = { sale_return: 'sale', purchase_return: 'purchase' }[type];
  const ids = new Set(lines.map(l => l.id)); // المستند قد يكون هو الأصل
  for (const l of lines) if (l.ref_line_id) {
    if (!want) { run('UPDATE doc_lines SET ref_line_id=NULL WHERE id=?', l.id); continue; }
    const o = one('SELECT l.*,d.type FROM doc_lines l JOIN docs d ON d.id=l.doc_id WHERE l.id=?', l.ref_line_id);
    if (!o || o.type !== want || o.item_id !== l.item.id) fail('سطر المرتجع لا يطابق الفاتورة الأصلية');
    ids.add(l.ref_line_id);
  }
  for (const x of ids) {
    const r = one('SELECT coalesce(sum(base_qty),0) q, max(item_id) i FROM doc_lines WHERE ref_line_id=?', x);
    if (!r.q) continue;
    const o = one('SELECT l.base_qty,l.item_id,i.name FROM doc_lines l JOIN items i ON i.id=l.item_id WHERE l.id=?', x);
    if (r.i !== o.item_id) fail('لا يمكن تغيير مادة عليها مرتجع مرتبط');
    if (one('SELECT 1 FROM doc_lines r JOIN docs rd ON rd.id=r.doc_id JOIN doc_lines o ON o.id=r.ref_line_id JOIN docs od ON od.id=o.doc_id WHERE o.id=? AND rd.date<od.date', x)) fail('تاريخ المرتجع لا يمكن أن يسبق تاريخ الفاتورة الأصلية');
    if (r.q > o.base_qty) fail(`الكمية المرتجعة من «${o.name}» أكبر من كمية الفاتورة الأصلية`);
  }
}

export function deleteDoc(id, user, version) {
  const d = one('SELECT * FROM docs WHERE id=?', id) ?? fail('المستند غير موجود');
  checkVersion(d.version, version); checkDate(d.date);
  if (one('SELECT 1 FROM doc_lines WHERE ref_line_id IN (SELECT id FROM doc_lines WHERE doc_id=?)', id)) fail('على هذا المستند مرتجع مرتبط. احذف المرتجع أولاً');
  d.lines = all('SELECT * FROM doc_lines WHERE doc_id=?', id);
  const items = new Set(all('SELECT DISTINCT item_id FROM moves WHERE doc_id=?', id).map(r => r.item_id));
  run('UPDATE docs SET ref_doc_id=NULL WHERE ref_doc_id=?', id);
  run("DELETE FROM journals WHERE ref_type='doc' AND ref_id=?", id);
  run('DELETE FROM docs WHERE id=?', id);
  for (const t of replay(items)) postDoc(t, user);
  audit(user, 'delete', 'doc', id, `${DOCS[d.type].name} ${d.number}`, d);
}

/* ---------- إعادة احتساب التكلفة ---------- */
// يعيد تشغيل حركات المواد المتأثرة بالتسلسل الزمني، ويعيد مجموعة المستندات التي تغيرت تكلفتها
export function replay(itemIds) {
  const set = new Set(itemIds), changedDocs = new Set();
  if (!set.size) return changedDocs;
  for (const i of set) // المنتجات المصنّعة من مواد متأثرة
    for (const r of all("SELECT DISTINCT p.item_id FROM moves c JOIN moves p ON p.doc_id=c.doc_id AND p.mode='made' WHERE c.item_id=? AND c.mode='avg'", i)) set.add(r.item_id);
  const allowNeg = !!getSetting('allow_negative'), b = base();
  const moves = [];
  for (const i of set) for (const m of all('SELECT m.*,l.ref_line_id FROM moves m JOIN doc_lines l ON l.id=m.line_id WHERE m.item_id=?', i)) moves.push(m);
  moves.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.prio - y.prio || x.doc_id - y.doc_id || x.id - y.id);
  const S = new Map([...set].map(i => [i, { qty: 0, value: 0, cost: 0, wh: new Map() }]));
  const byLine = new Map(), docOut = new Map();
  for (const m of moves) {
    const s = S.get(m.item_id), q = Math.abs(m.qty);
    let value = 0, variance = 0;
    const w = (s.wh.get(m.warehouse_id) ?? 0) + m.qty;
    s.wh.set(m.warehouse_id, w);
    if (w < 0 && m.qty < 0 && !allowNeg) {
      const it = one('SELECT name FROM items WHERE id=?', m.item_id), wh = one('SELECT name FROM warehouses WHERE id=?', m.warehouse_id), dc = one('SELECT type,number FROM docs WHERE id=?', m.doc_id);
      fail(`الكمية غير كافية من «${it.name}» في ${wh.name} بتاريخ ${m.date}: ينقص ${dec(-w)} (${DOCS[dc.type].name} ${dc.number})`, 'STOCK');
    }
    if (m.mode !== 'transfer') {
      if (m.qty < 0) {
        const have = Math.max(s.qty, 0);
        let out;
        if (q <= have) out = q === have ? s.value : roundCur(s.value * q / have, b);
        else out = (have ? s.value : 0) + roundCur((q - have) * s.cost, b);
        value = -out; s.qty -= q; s.value -= out;
        docOut.set(m.doc_id, (docOut.get(m.doc_id) ?? 0) + out);
      } else {
        if (m.mode === 'fixed') value = m.fixed;
        else if (m.mode === 'made') {
          const other = one(`SELECT coalesce(sum(-value),0) v FROM moves WHERE doc_id=? AND qty<0 AND item_id NOT IN (${[...set].join()})`, m.doc_id).v;
          value = m.fixed + other + (docOut.get(m.doc_id) ?? 0);
        } else {
          const o = m.ref_line_id && (byLine.get(m.ref_line_id) ?? one('SELECT value,qty FROM moves WHERE line_id=?', m.ref_line_id));
          value = roundCur(o ? o.value / o.qty * q : q * s.cost, b);
        }
        const before = s.value, neg = Math.max(-s.qty, 0);
        s.qty += q;
        if (neg) { // استلام بعد بيع على المكشوف: فرق التكلفة يذهب إلى تكلفة المبيعات
          const unit = value / q;
          s.value = roundCur(s.qty * unit, b);
          variance = before + value - s.value;
        } else s.value += value;
      }
      // الإخراج لا يغير متوسط الوحدة؛ إعادة اشتقاقه من قيمة مقرّبة تضخّم الخطأ حين يبقى كسر صغير
      if (m.qty > 0) s.cost = s.qty > 0 && s.qty >= q ? s.value / s.qty : value / q;
      byLine.set(m.line_id, { value, qty: m.qty });
    }
    if (value !== m.value || variance !== m.variance) { run('UPDATE moves SET value=?,variance=? WHERE id=?', value, variance, m.id); changedDocs.add(m.doc_id); }
  }
  for (const [i, s] of S) run('UPDATE items SET qty=?,value=?,last_cost=? WHERE id=?', s.qty, s.value, s.cost, i);
  return changedDocs;
}

/* ---------- قيد المستند ---------- */
export function postDoc(id, user) {
  const d = one('SELECT * FROM docs WHERE id=?', id), T = DOCS[d.type], b = base();
  const jid = one("SELECT id FROM journals WHERE ref_type='doc' AND ref_id=?", id)?.id;
  const L = [], B = v => roundCur(v * d.rate, b), cc = d.cost_center_id;
  const add = (account_id, base, o = {}) => { if (base || o.fc) L.push({ account_id, base, ...o }); };
  const fcLine = (account_id, fc, base, memo) => add(account_id, base, { currency: d.currency, rate: d.rate, fc, memo });
  const inv = one('SELECT coalesce(sum(value),0) v, coalesce(sum(variance),0) x FROM moves WHERE doc_id=?', id);
  const services = one("SELECT coalesce(sum(l.base_net),0) v FROM doc_lines l JOIN items i ON i.id=l.item_id WHERE l.doc_id=? AND i.kind<>'stock'", id).v;
  const s = T.party; // +1: الطرف مدين
  if (s) {
    const tb = B(d.total), pb = d.paid === d.total ? tb : B(d.paid);
    const party = d.party_id && one('SELECT account_id FROM parties WHERE id=?', d.party_id).account_id;
    if (party) { fcLine(party, s * d.total, s * tb); if (d.paid) fcLine(party, -s * d.paid, -s * pb, 'دفعة مع الفاتورة'); }
    if (d.paid) fcLine(d.cash_account_id, s * d.paid, s * pb);
    const tx = B(d.tax);
    if (d.type.startsWith('sale')) {
      const ex = B(d.extra), di = B(d.discount);
      add(acc(d.type === 'sale' ? 'sales' : 'sales_return'), -s * (tb - tx - ex + di), { cc });
      add(acc('sales_discount'), s * di, { cc }); add(acc('vat_out'), -s * tx); add(acc('other_income'), -s * ex, { cc });
      add(acc('cogs'), -inv.v, { cc }); add(acc('inventory'), inv.v);
    } else {
      add(acc('vat_in'), -s * tx); add(acc('services'), -s * services, { cc });
      if (d.type === 'purchase') { add(acc('inventory'), inv.v); add(d.landed_account_id, -d.landed_cost, { memo: 'مصاريف شراء' }); }
      else { add(acc('inventory'), inv.v); add(acc('cogs'), -(tb - tx - services) - inv.v, { cc, memo: 'فرق سعر مرتجع الشراء عن التكلفة' }); }
    }
  } else if (T.stock) {
    add(acc('inventory'), inv.v);
    add(d.contra_account_id ?? acc(d.type === 'opening_stock' ? 'opening' : 'stock_adjust'), -inv.v, { cc });
  } else if (d.type === 'production' && d.landed_cost) { add(acc('inventory'), d.landed_cost); add(d.landed_account_id, -d.landed_cost); }
  if (inv.x) { add(acc('cogs'), inv.x, { cc, memo: 'تسوية تكلفة بيع على المكشوف' }); add(acc('inventory'), -inv.x); }
  if (!L.length) { if (jid) run('DELETE FROM journals WHERE id=?', jid); return; }
  postJournal({ id: jid, type: 'doc', date: d.date, description: `${T.name} رقم ${d.number}${d.notes ? ' - ' + d.notes : ''}`, ref_type: 'doc', ref_id: id, currency: d.currency, rate: d.rate, lines: L, user });
}
export { today };
