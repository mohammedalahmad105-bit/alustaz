import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { all, insert, setSetting, one } from './db.js';

export const hash = p => { const s = randomBytes(16); return s.toString('hex') + ':' + scryptSync(p, s, 32).toString('hex'); };
export const verify = (p, h) => { const [s, k] = h.split(':'); return timingSafeEqual(scryptSync(p, Buffer.from(s, 'hex'), 32), Buffer.from(k, 'hex')); };

export const CURRENCIES = {
  SYP: ['ليرة سورية', 'قرش', 0], USD: ['دولار أمريكي', 'سنت', 2], EUR: ['يورو', 'سنت', 2], TRY: ['ليرة تركية', 'قرش', 2], SAR: ['ريال سعودي', 'هللة', 2], AED: ['درهم إماراتي', 'فلس', 2],
  JOD: ['دينار أردني', 'فلس', 3], IQD: ['دينار عراقي', 'فلس', 0], LBP: ['ليرة لبنانية', 'قرش', 0], KWD: ['دينار كويتي', 'فلس', 3], QAR: ['ريال قطري', 'درهم', 2], EGP: ['جنيه مصري', 'قرش', 2],
};
// رمز، اسم، نوع، رئيسي؟، مفتاح
const CHART = [
  ['1', 'الموجودات', 'asset', 1], ['11', 'الموجودات الثابتة', 'asset', 1], ['1101', 'الأثاث والمفروشات', 'asset'], ['1102', 'السيارات', 'asset'], ['1103', 'الأجهزة والحواسيب', 'asset'], ['1109', 'مجمع الاهتلاك', 'asset', 0, 'acc_dep'],
  ['12', 'الموجودات المتداولة', 'asset', 1], ['121', 'النقدية', 'asset', 1], ['1211', 'الصندوق', 'asset', 0, 'cash'], ['1212', 'المصرف', 'asset', 0, 'bank'],
  ['122', 'الزبائن', 'asset', 1, 'customers'], ['123', 'أوراق القبض', 'asset', 0, 'cheques_in'], ['124', 'المخزون', 'asset', 0, 'inventory'], ['125', 'ضريبة المشتريات', 'asset', 0, 'vat_in'],
  ['2', 'المطاليب', 'liability', 1], ['21', 'الموردون', 'liability', 1, 'suppliers'], ['22', 'أوراق الدفع', 'liability', 0, 'cheques_out'], ['23', 'ضريبة المبيعات', 'liability', 0, 'vat_out'], ['24', 'مصاريف مستحقة', 'liability'], ['25', 'القروض', 'liability'],
  ['3', 'حقوق الملكية', 'equity', 1], ['31', 'رأس المال', 'equity'], ['32', 'المسحوبات الشخصية', 'equity'], ['33', 'الأرباح المدورة', 'equity', 0, 'retained'], ['34', 'الأرصدة الافتتاحية', 'equity', 0, 'opening'],
  ['4', 'الإيرادات', 'income', 1], ['41', 'المبيعات', 'income', 0, 'sales'], ['42', 'مردودات المبيعات', 'income', 0, 'sales_return'], ['43', 'الحسم الممنوح', 'income', 0, 'sales_discount'], ['44', 'إيرادات أخرى', 'income', 0, 'other_income'],
  ['5', 'المصاريف', 'expense', 1], ['51', 'تكلفة المبيعات', 'expense', 0, 'cogs'], ['52', 'تسويات المخزون', 'expense', 0, 'stock_adjust'], ['53', 'مصاريف إدارية وعمومية', 'expense', 1],
  ['5301', 'الرواتب والأجور', 'expense'], ['5302', 'الإيجار', 'expense'], ['5303', 'الكهرباء والماء والاتصالات', 'expense'], ['5304', 'النقل والمحروقات', 'expense'], ['5305', 'مصاريف متنوعة', 'expense'], ['5306', 'الاهتلاك', 'expense', 0, 'dep_expense'], ['5307', 'خدمات مشتراة', 'expense', 0, 'services'],
  ['54', 'فروق أسعار العملات', 'expense', 0, 'fx'],
];
export function setupCompany({ company, currency, second_currency, second_rate, name, username, password }) {
  const add = (c, r) => { const [n, f, d] = CURRENCIES[c]; insert('currencies', { code: c, name: n, fraction: f, decimals: d, rate: r }); };
  add(currency, 1);
  if (second_currency && second_currency !== currency) add(second_currency, second_rate);
  setSetting('base_currency', currency);
  setSetting('company', { name: company, phone: '', address: '', tax_no: '', footer: 'شكراً لتعاملكم معنا' });
  const keys = {}, ids = {};
  for (const [code, nm, type, g, key] of CHART) {
    let p = code.slice(0, -1); while (p && !ids[p]) p = p.slice(0, -1);
    const id = ids[code] = insert('accounts', { code, name: nm, type, is_group: g ? 1 : 0, parent_id: ids[p] ?? null, is_cash: ['cash', 'bank'].includes(key) ? 1 : 0 });
    if (key) keys[key] = id;
  }
  setSetting('accounts', keys); setSetting('allow_negative', false); setSetting('default_tax', 0); setSetting('lock_date', null);
  insert('warehouses', { name: 'المستودع الرئيسي' });
  return insert('users', { username, name, role: 'admin', pass: hash(password) });
}
export const isSetup = () => !!one('SELECT 1 FROM users LIMIT 1');
