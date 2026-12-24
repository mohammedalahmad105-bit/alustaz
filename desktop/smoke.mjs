// فحص البرنامج المبني: node desktop/smoke.mjs <مسار الملف التنفيذي>
import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [exe, shot = 'smoke.png'] = process.argv.slice(2), home = fs.mkdtempSync(path.join(os.tmpdir(), 'alustaz-'));
const run = async () => { const a = await _electron.launch({ executablePath: exe, args: process.platform === 'linux' ? ['--no-sandbox'] : [], env: { ...process.env, ALUSTAZ_HOME: home } }); return [a, await a.firstWindow()]; };
const post = (w, u, b) => w.evaluate(async ([u, b]) => (await fetch(u, { method: 'POST', headers: { 'X-Alustaz': '1' }, body: JSON.stringify(b) })).json(), [u, b]);

let [app, w] = await run();
const errors = []; w.on('pageerror', e => errors.push(e.message));
await w.waitForSelector('input');
assert.deepEqual(await post(w, '/api/setup', { company: 'شركة الفحص', name: 'المدير', username: 'admin', password: 'test-123', currency: 'USD', demo: true }), { ok: true });
await w.reload(); await w.waitForSelector('nav'); await w.waitForTimeout(1500);
await w.screenshot({ path: shot });
await w.evaluate(() => { document.querySelector('#print').textContent = 'فاتورة تجريبية '.repeat(50); });
assert.ok((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.printToPDF({}).then(b => b.length))) > 5000, 'الطباعة');
await app.close();
assert.ok(fs.existsSync(path.join(home, 'data', 'alustaz.db')));

[app, w] = await run(); // البيانات والجلسة تبقى بعد الإغلاق
await w.waitForSelector('nav');
const s = await post(w, '/api/state', {}); assert.equal(s.setup, true); assert.equal(s.user, true);
await app.close();
assert.deepEqual(errors, []);
console.log('ok');
