// طبقة قاعدة البيانات: SQLite مدمجة مع Node. كل المبالغ والكميات أعداد صحيحة بأجزاء الألف.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL, pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE currencies(code TEXT PRIMARY KEY, name TEXT NOT NULL, fraction TEXT NOT NULL DEFAULT '', decimals INTEGER NOT NULL DEFAULT 2, rate REAL NOT NULL DEFAULT 1);
CREATE TABLE rates(code TEXT NOT NULL REFERENCES currencies(code) ON DELETE CASCADE, date TEXT NOT NULL, rate REAL NOT NULL, PRIMARY KEY(code,date));
CREATE TABLE accounts(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, parent_id INTEGER REFERENCES accounts(id),
  type TEXT NOT NULL CHECK(type IN('asset','liability','equity','income','expense')), is_group INTEGER NOT NULL DEFAULT 0,
  currency TEXT REFERENCES currencies(code), is_cash INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE cost_centers(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE warehouses(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE parties(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('customer','supplier')), name TEXT NOT NULL,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id), phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', tax_no TEXT NOT NULL DEFAULT '',
  credit_limit INTEGER NOT NULL DEFAULT 0, price_level INTEGER NOT NULL DEFAULT 3, due_days INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE items(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'stock',
  price_currency TEXT NOT NULL REFERENCES currencies(code), tax_rate REAL NOT NULL DEFAULT 0, min_qty INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 0, value INTEGER NOT NULL DEFAULT 0, last_cost REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE item_units(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, name TEXT NOT NULL, factor REAL NOT NULL DEFAULT 1,
  barcode TEXT UNIQUE, price1 REAL NOT NULL DEFAULT 0, price2 REAL NOT NULL DEFAULT 0, price3 REAL NOT NULL DEFAULT 0, UNIQUE(item_id,name));
CREATE TABLE item_bom(item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, component_id INTEGER NOT NULL REFERENCES items(id), qty INTEGER NOT NULL, PRIMARY KEY(item_id,component_id));
CREATE TABLE journals(id INTEGER PRIMARY KEY, type TEXT NOT NULL, number INTEGER NOT NULL, date TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  ref_type TEXT, ref_id INTEGER, main_account_id INTEGER REFERENCES accounts(id), currency TEXT, rate REAL, version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(type,number));
CREATE TABLE journal_lines(id INTEGER PRIMARY KEY, journal_id INTEGER NOT NULL REFERENCES journals(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id),
  debit INTEGER NOT NULL DEFAULT 0, credit INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL REFERENCES currencies(code), rate REAL NOT NULL, fc INTEGER NOT NULL,
  cost_center_id INTEGER REFERENCES cost_centers(id), memo TEXT NOT NULL DEFAULT '', CHECK(debit>=0 AND credit>=0 AND (debit=0 OR credit=0)));
CREATE INDEX jl_acc ON journal_lines(account_id, journal_id);
CREATE INDEX jl_j ON journal_lines(journal_id);
CREATE INDEX j_date ON journals(date);
CREATE INDEX j_ref ON journals(ref_type, ref_id);
CREATE TABLE docs(id INTEGER PRIMARY KEY, type TEXT NOT NULL, number INTEGER NOT NULL, date TEXT NOT NULL, due_date TEXT, party_id INTEGER REFERENCES parties(id),
  cash_account_id INTEGER REFERENCES accounts(id), contra_account_id INTEGER REFERENCES accounts(id), warehouse_id INTEGER REFERENCES warehouses(id), to_warehouse_id INTEGER REFERENCES warehouses(id),
  cost_center_id INTEGER REFERENCES cost_centers(id), currency TEXT NOT NULL REFERENCES currencies(code), rate REAL NOT NULL, price_level INTEGER NOT NULL DEFAULT 3,
  subtotal INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, tax INTEGER NOT NULL DEFAULT 0, extra INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0,
  landed_cost INTEGER NOT NULL DEFAULT 0, landed_account_id INTEGER REFERENCES accounts(id), ref_doc_id INTEGER REFERENCES docs(id), notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(type,number));
CREATE INDEX d_date ON docs(date);
CREATE INDEX d_party ON docs(party_id);
CREATE TABLE doc_lines(id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, pos INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'item', item_id INTEGER NOT NULL REFERENCES items(id),
  unit TEXT NOT NULL, factor REAL NOT NULL, qty INTEGER NOT NULL, base_qty INTEGER NOT NULL, price REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0, tax INTEGER NOT NULL DEFAULT 0, base_net INTEGER NOT NULL DEFAULT 0, ref_line_id INTEGER REFERENCES doc_lines(id), notes TEXT NOT NULL DEFAULT '');
CREATE INDEX dl_doc ON doc_lines(doc_id);
CREATE INDEX dl_item ON doc_lines(item_id);
CREATE INDEX dl_ref ON doc_lines(ref_line_id);
CREATE TABLE moves(id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, line_id INTEGER NOT NULL REFERENCES doc_lines(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id), warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), date TEXT NOT NULL, prio INTEGER NOT NULL, qty INTEGER NOT NULL,
  mode TEXT NOT NULL, fixed INTEGER NOT NULL DEFAULT 0, value INTEGER NOT NULL DEFAULT 0, variance INTEGER NOT NULL DEFAULT 0);
CREATE INDEX m_item ON moves(item_id, date, prio, doc_id, id);
CREATE INDEX m_doc ON moves(doc_id);
CREATE INDEX m_line ON moves(line_id);
CREATE TABLE cheques(id INTEGER PRIMARY KEY, dir TEXT NOT NULL CHECK(dir IN('in','out')), number TEXT NOT NULL, bank TEXT NOT NULL DEFAULT '', account_id INTEGER NOT NULL REFERENCES accounts(id),
  amount INTEGER NOT NULL, currency TEXT NOT NULL REFERENCES currencies(code), rate REAL NOT NULL, date TEXT NOT NULL, due_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', notes TEXT NOT NULL DEFAULT '');
CREATE TABLE assets(id INTEGER PRIMARY KEY, name TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id), start_date TEXT NOT NULL, cost INTEGER NOT NULL, salvage INTEGER NOT NULL DEFAULT 0, months INTEGER NOT NULL);
CREATE TABLE asset_dep(asset_id INTEGER NOT NULL REFERENCES assets(id), month TEXT NOT NULL, amount INTEGER NOT NULL, journal_id INTEGER NOT NULL REFERENCES journals(id) ON DELETE CASCADE, PRIMARY KEY(asset_id,month));
CREATE TABLE audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')), user_id INTEGER, user_name TEXT, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER, summary TEXT NOT NULL DEFAULT '', before TEXT);
PRAGMA user_version=1;
`;

let handle, file, cache = new Map(), depth = 0;

export function open(f) {
  file = f;
  if (f !== ':memory:') fs.mkdirSync(path.dirname(f), { recursive: true });
  handle = new DatabaseSync(f);
  cache = new Map();
  handle.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  if (handle.prepare('PRAGMA user_version').get().user_version === 0) tx(() => handle.exec(SCHEMA));
}
export function close() { cache.clear(); handle?.close(); handle = null; }
export const dbFile = () => file;
const st = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = handle.prepare(sql)); return s; };
export const all = (sql, ...p) => st(sql).all(...p);
export const one = (sql, ...p) => st(sql).get(...p);
export const run = (sql, ...p) => st(sql).run(...p);
export const exec = sql => handle.exec(sql);
export function insert(table, o) {
  const k = Object.keys(o);
  return Number(run(`INSERT INTO ${table}(${k}) VALUES(${k.map(() => '?')})`, ...k.map(x => o[x] ?? null)).lastInsertRowid);
}
export function update(table, id, o) {
  const k = Object.keys(o);
  return run(`UPDATE ${table} SET ${k.map(x => x + '=?')} WHERE id=?`, ...k.map(x => o[x] ?? null), id).changes;
}
export function tx(fn) {
  if (depth) return fn();
  handle.exec('BEGIN IMMEDIATE'); depth = 1;
  try { const r = fn(); handle.exec('COMMIT'); return r; }
  catch (e) { handle.exec('ROLLBACK'); throw e; }
  finally { depth = 0; }
}
export const getSetting = (k, d = null) => { const r = one('SELECT value FROM settings WHERE key=?', k); return r ? JSON.parse(r.value) : d; };
export const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));

export function backup(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `alustaz-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  handle.exec(`VACUUM INTO '${f.replaceAll("'", "''")}'`);
  return f;
}
// يتحقق من النسخة بالكامل قبل أن يمس القاعدة الحالية، ويحفظ نسخة أمان أولاً
export function restore(buf, dir) {
  const tmp = file + '.incoming';
  fs.writeFileSync(tmp, buf);
  try {
    const t = new DatabaseSync(tmp, { readOnly: true });
    try {
      if (t.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw 0;
      if (t.prepare('PRAGMA user_version').get().user_version !== 1) throw 0;
      t.prepare('SELECT count(*) FROM journal_lines').get(); t.prepare('SELECT count(*) FROM users').get();
    } finally { t.close(); }
  } catch { fs.rmSync(tmp, { force: true }); throw new UserError('الملف ليس نسخة احتياطية سليمة من برنامج الأستاذ'); }
  backup(dir);
  close();
  for (const s of ['-wal', '-shm']) fs.rmSync(file + s, { force: true });
  fs.renameSync(tmp, file);
  open(file);
}
export class UserError extends Error { constructor(m, code) { super(m); this.code = code; } }
