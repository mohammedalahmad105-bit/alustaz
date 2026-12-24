// بيانات تجريبية واقعية تمر عبر نفس محرك الترحيل
import { call } from './api.js';
import { one, getSetting } from './db.js';
import { base, rateOn } from './engine.js';
export function demo(u) {
  const b = base(), c = (n, p) => call(n, p, u), k = { SYP: 13000, LBP: 89500, IQD: 1310, EGP: 48, TRY: 40, JOD: 0.71, KWD: 0.31 }[b] ?? (b === 'USD' ? 1 : 3.7);
  const A = getSetting('accounts'), W1 = one('SELECT id FROM warehouses').id, W2 = c('warehouses.save', { name: 'صالة العرض' });
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)];
  const P = x => { const v = x * k; const m = v > 1000 ? 100 : v > 100 ? 1 : 0.05; return Math.max(m, Math.round(v / m) * m); };
  const I = [['زيت زيتون بكر 1 ل', 'مواد غذائية', 'عبوة', 6.5, 8, 12], ['أرز مصري 5 كغ', 'مواد غذائية', 'كيس', 5.2, 6.4, 6], ['سكر أبيض 1 كغ', 'مواد غذائية', 'كيس', 0.8, 1.05, 20], ['قهوة عربية 500 غ', 'مشروبات', 'علبة', 4.1, 5.6, 24], ['شاي سيلاني 450 غ', 'مشروبات', 'علبة', 3.2, 4.3, 24], ['صابون غار', 'منظفات', 'قطعة', 0.7, 1.2, 48], ['مسحوق غسيل 3 كغ', 'منظفات', 'كيس', 4.8, 6.2, 6], ['زعتر حلبي 1 كغ', 'مواد غذائية', 'كيس', 3.6, 5.1, 10], ['معكرونة 400 غ', 'مواد غذائية', 'كيس', 0.45, 0.65, 30], ['طحينة 800 غ', 'مواد غذائية', 'علبة', 2.6, 3.5, 12]]
    .map(([name, category, un, cost, pr, f], i) => ({ id: c('items.save', { name, category, min_qty: 40, units: [{ name: un, factor: 1, barcode: '62100000' + String(1000 + i), price1: P(pr * .9), price2: P(pr * .95), price3: P(pr) }, { name: 'كرتونة', factor: f, price1: P(pr * .9) * f, price2: P(pr * .95) * f, price3: P(pr) * f }] }), un, cost, pr, f }));
  const box = c('items.save', { name: 'سلة هدايا رمضانية', category: 'سلال', min_qty: 5, units: [{ name: 'سلة', factor: 1, price1: P(24), price2: P(26), price3: P(28) }], bom: [{ component_id: I[0].id, qty: 1 }, { component_id: I[3].id, qty: 1 }, { component_id: I[7].id, qty: 1 }, { component_id: I[5].id, qty: 3 }] });
  c('items.save', { name: 'أجور توصيل', kind: 'service', units: [{ name: 'خدمة', factor: 1, price1: P(2), price2: P(2), price3: P(2) }] });
  const C = ['سوبرماركت الياسمين', 'بقالية أبو خليل', 'مطعم باب توما', 'مؤسسة النور التجارية', 'متجر الشام', 'مقهى النوفرة'].map((name, i) => c('parties.save', { kind: 'customer', name, phone: '09' + (31000000 + i * 1357), price_level: i % 2 ? 2 : 1, due_days: 30 }));
  const S = ['شركة الغوطة للأغذية', 'معامل حلب للصابون', 'الشركة الدولية للاستيراد'].map(name => c('parties.save', { kind: 'supplier', name }));
  const now = new Date(), day = n => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - n)).toISOString().slice(0, 10), acct = id => one('SELECT account_id a FROM parties WHERE id=?', id).a;
  const code = x => one('SELECT id FROM accounts WHERE code=?', x).id;
  c('journals.save', { type: 'opening', date: day(180), description: 'رأس المال الابتدائي', lines: [{ account_id: A.cash, debit: P(9000) }, { account_id: A.bank, debit: P(22000) }, { account_id: code('1103'), debit: P(2400) }, { account_id: code('31'), credit: P(9000) + P(22000) + P(2400) }] });
  c('assets.save', { name: 'أجهزة نقاط البيع', account_id: code('1103'), start_date: day(180), cost: P(2400), salvage: 0, months: 36 });
  c('cost_centers.save', { code: '1', name: 'فرع الجملة' }); c('cost_centers.save', { code: '2', name: 'فرع المفرق' });
  c('docs.save', { type: 'opening_stock', date: day(180), warehouse_id: W1, lines: I.map(i => ({ item_id: i.id, unit: i.un, qty: 260, price: P(i.cost) })) });
  for (let d = 176; d >= 0; d--) {
    if (d % 14 === 8) c('docs.save', { type: 'purchase', date: day(d), due_date: day(d - 30), party_id: S[d % 3], warehouse_id: W1, landed_cost: P(15), landed_account_id: A.cash, lines: I.map(i => ({ item_id: i.id, unit: 'كرتونة', qty: Math.ceil(46 / i.f), price: P(i.cost * (1 + (176 - d) / 1800)) * i.f })) });
    if (d % 2 === 0) { const L = [...I].sort(() => rnd() - .5).slice(0, 2 + Math.floor(rnd() * 3)), cash = rnd() < .35;
      c('docs.save', { type: 'sale', date: day(d), warehouse_id: W1, party_id: cash ? null : pick(C), due_date: cash ? null : day(d - 30), cash_account_id: A.cash, paid: 0, cost_center_id: cash ? 2 : 1, lines: L.map(i => ({ item_id: i.id, unit: i.un, qty: 4 + Math.floor(rnd() * 26), price: P(i.pr) })) }); }
    if (d % 12 === 5) c('journals.save', { type: 'receipt', date: day(d), main_account_id: A.cash, description: 'دفعة على الحساب', lines: C.slice(0, 4).map(x => ({ account_id: acct(x), amount: P(40 + rnd() * 60) })) });
    if (d % 28 === 3) c('journals.save', { type: 'payment', date: day(d), main_account_id: A.bank, description: 'تسديد مورد', lines: S.map(x => ({ account_id: acct(x), amount: P(900) })) });
    if (d % 30 === 2) c('journals.save', { type: 'payment', date: day(d), main_account_id: A.cash, description: 'مصاريف الشهر', lines: [['5301', 260], ['5302', 120], ['5303', 35]].map(([x, v]) => ({ account_id: code(x), amount: P(v) })) });
  }
  c('docs.save', { type: 'transfer', date: day(4), warehouse_id: W1, to_warehouse_id: W2, lines: I.slice(0, 5).map(i => ({ item_id: i.id, unit: i.un, qty: 20 })) });
  c('docs.save', { type: 'production', date: day(3), warehouse_id: W1, lines: [{ item_id: box, unit: 'سلة', qty: 10, role: 'product' }, ...[[0, 10], [3, 10], [7, 10], [5, 30]].map(([i, q]) => ({ item_id: I[i].id, unit: I[i].un, qty: q }))] });
  c('docs.save', { type: 'quote', date: day(1), party_id: C[3], lines: [{ item_id: box, unit: 'سلة', qty: 5, price: P(26) }] });
  c('cheques.save', { dir: 'in', number: '004512', bank: 'بنك بيمو', account_id: acct(C[0]), amount: P(180), date: day(6), due_date: day(-5) });
}
