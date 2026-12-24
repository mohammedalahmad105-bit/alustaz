import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import * as DB from './db.js';
import { call, can } from './api.js';
import { setupCompany, isSetup, verify, hash, CURRENCIES } from './setup.js';
import { audit } from './engine.js';
import { demo } from './demo.js';

const ROOT = path.resolve(import.meta.dirname, '..'), PUB = path.join(ROOT, 'public');
const DATA = path.resolve(process.env.ALUSTAZ_DATA || path.join(ROOT, 'data')), BK = path.join(DATA, 'backups');
const PORT = Number(process.env.PORT || 4400), HOST = process.env.HOST || '127.0.0.1';
DB.open(path.join(DATA, 'alustaz.db'));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const sha = s => createHash('sha256').update(s).digest('hex');
const DUMMY = hash('x');
const tries = new Map();
let lastBackup = '';
function autoBackup() { // نسخة يومية تلقائية، نحتفظ بآخر 30
  const d = new Date().toISOString().slice(0, 10); if (d === lastBackup || !isSetup()) return; lastBackup = d;
  try { fs.mkdirSync(BK, { recursive: true }); if (!fs.readdirSync(BK).some(f => f.startsWith('alustaz-' + d))) DB.backup(BK);
    const L = fs.readdirSync(BK).filter(f => /^alustaz-.*\.db$/.test(f)).sort(); for (const f of L.slice(0, -30)) fs.rmSync(path.join(BK, f)); } catch (e) { console.error('تعذر النسخ الاحتياطي', e); }
}
const send = (res, code, body, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const read = (req, max) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', x => { n += x.length; if (n > max) { no(new DB.UserError('حجم الطلب كبير جداً')); req.destroy(); } else c.push(x); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });
const cookie = req => /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
function user(req) { const t = cookie(req); return t ? DB.one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1', sha(t), Date.now()) : null; }
function login(id) { const t = randomBytes(32).toString('hex'); DB.run('DELETE FROM sessions WHERE expires<?', Date.now()); DB.insert('sessions', { token: sha(t), user_id: id, expires: Date.now() + 14 * 36e5 }); return { 'Set-Cookie': `sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${14 * 3600}` }; }

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/backup') {
      const u = user(req); if (!u || !can(u, 'admin')) return send(res, 403, { error: 'للمدير فقط' });
      const f = DB.backup(BK), b = fs.readFileSync(f); return send(res, 200, b, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${path.basename(f)}"` });
    }
    if (req.method === 'GET') {
      let f; try { f = path.join(PUB, path.normalize(decodeURIComponent(url.pathname))); } catch { return send(res, 400, ''); }
      if (f !== PUB + path.sep && f !== PUB && !f.startsWith(PUB + path.sep)) return send(res, 404, '');
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
      return send(res, 200, fs.readFileSync(f), { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream', 'Cache-Control': f.endsWith('.woff2') ? 'max-age=31536000' : 'no-cache' });
    }
    if (req.method !== 'POST') return send(res, 405, '');
    // حماية من الطلبات القادمة من مواقع أخرى
    if (req.headers['x-alustaz'] !== '1') return send(res, 403, { error: 'طلب مرفوض' });
    if (url.pathname === '/restore') {
      const u = user(req); if (!u || !can(u, 'admin')) return send(res, 403, { error: 'للمدير فقط' });
      DB.restore(await read(req, 2e9), BK); return send(res, 200, { ok: true });
    }
    const p = JSON.parse((await read(req, 2e7)).toString() || '{}');
    if (url.pathname === '/api/state') return send(res, 200, { setup: isSetup(), user: !!user(req), currencies: isSetup() ? null : CURRENCIES });
    if (url.pathname === '/api/setup') {
      if (isSetup()) throw new DB.UserError('تم إعداد البرنامج سابقاً');
      if (!String(p.company ?? '').trim() || !String(p.name ?? '').trim() || !String(p.username ?? '').trim()) throw new DB.UserError('أكمل كل الحقول');
      if (String(p.password ?? '').length < 6) throw new DB.UserError('كلمة المرور 6 أحرف على الأقل');
      if (!CURRENCIES[p.currency] || (p.second_currency && !CURRENCIES[p.second_currency])) throw new DB.UserError('اختر العملة');
      if (p.second_currency && p.second_currency !== p.currency && !(Number(p.second_rate) > 0)) throw new DB.UserError('أدخل سعر صرف العملة الثانية');
      const id = DB.tx(() => { const id = setupCompany({ ...p, second_rate: Number(p.second_rate) }); if (p.demo) demo({ id, name: p.name, role: 'admin' }); return id; });
      return send(res, 200, { ok: true }, login(id));
    }
    if (url.pathname === '/api/login') {
      const ip = req.socket.remoteAddress, t = tries.get(ip) ?? { n: 0, at: 0 }; if (Date.now() - t.at > 6e4) t.n = 0;
      if (t.n >= 8) throw new DB.UserError('محاولات كثيرة. انتظر دقيقة ثم حاول مجدداً');
      const u = DB.one('SELECT * FROM users WHERE username=? AND active=1', String(p.username ?? '').trim());
      if (!verify(String(p.password ?? ''), u?.pass ?? DUMMY) || !u) { tries.set(ip, { n: t.n + 1, at: Date.now() }); throw new DB.UserError('اسم المستخدم أو كلمة المرور غير صحيحة'); }
      tries.delete(ip); audit(u, 'login', 'user', u.id, 'تسجيل دخول'); autoBackup(); return send(res, 200, { ok: true }, login(u.id));
    }
    if (url.pathname === '/api/logout') { const t = cookie(req); if (t) DB.run('DELETE FROM sessions WHERE token=?', sha(t)); return send(res, 200, {}, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0' }); }
    const u = user(req); if (!u) return send(res, 401, { error: 'انتهت الجلسة. سجّل الدخول من جديد', code: 'AUTH' });
    autoBackup();
    return send(res, 200, { data: call(url.pathname.slice(5), p, u) });
  } catch (e) {
    if (e instanceof DB.UserError) return send(res, 400, { error: e.message, code: e.code });
    if (e instanceof SyntaxError) return send(res, 400, { error: 'طلب غير صالح' });
    console.error(new Date().toISOString(), url.pathname, e); if (!res.headersSent) send(res, 500, { error: 'حدث خطأ داخلي ولم يُحفظ أي تغيير. التفاصيل في نافذة الخادم' });
  }
});
const openBrowser = () => { if (process.env.ALUSTAZ_OPEN) exec(`${process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open'} http://localhost:${PORT}`, () => {}); };
server.on('error', e => { if (e.code === 'EADDRINUSE') process.parentPort?.postMessage({ busy: true }); if (e.code === 'EADDRINUSE') openBrowser(); console.error(e.code === 'EADDRINUSE' ? `المنفذ ${PORT} مستخدم. قد يكون البرنامج يعمل أصلاً: http://localhost:${PORT}` : e); setTimeout(() => process.exit(1), 1500); });
server.listen(PORT, HOST, () => {
  autoBackup(); openBrowser(); process.parentPort?.postMessage({ ready: true }); console.log(`\n  Al-Ustaz / الأستاذ\n  http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') for (const L of Object.values(os.networkInterfaces())) for (const i of L) if (i.family === 'IPv4' && !i.internal) console.log(`  http://${i.address}:${PORT}  (LAN)`);
  console.log(`\n  Data: ${DATA}\n`);
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { DB.close(); process.exit(0); });
process.parentPort?.on('message', e => { if (e.data === 'backup-stop' && isSetup()) try { DB.backup(BK); } catch (x) { console.error('تعذر النسخ قبل التحديث', x); } DB.close(); process.exit(0); }); // إغلاق من نافذة سطح المكتب
