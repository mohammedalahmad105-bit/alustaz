// يثبت دورة التحديث كاملة على البرنامج المثبت: node desktop/updatetest.mjs <exe> <مجلد النسخة الأحدث> <رقمها>
import { _electron } from 'playwright';
import assert from 'node:assert/strict'; import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import { execSync } from 'node:child_process';
const [exe, dir, next] = process.argv.slice(2), sleep = ms => new Promise(r => setTimeout(r, ms)), yml = path.join(path.dirname(exe), 'resources/app-update.yml'), BK = path.join(process.env.APPDATA, 'Alustaz/data/backups');
const srv = http.createServer((q, s) => { const f = path.join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname)); console.log('GET', q.url); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(s); }).listen(8099);
fs.writeFileSync(yml, 'provider: generic\nurl: http://127.0.0.1:8099\nupdaterCacheDirName: alustaz-updater\n');
const app = await _electron.launch({ executablePath: exe }), w = await app.firstWindow(); w.on('dialog', () => {}); await w.waitForSelector('nav, form');
const post = (u, b = {}) => w.evaluate(async ([u, b]) => (await fetch(u, { method: 'POST', headers: { 'X-Alustaz': '1' }, body: JSON.stringify(b) })).json(), [u, b]);
assert.ok((await post('/api/login', { username: 'admin', password: 'secret1' })).ok); await w.evaluate(() => location.hash = '#/'); await w.reload(); await w.waitForSelector('nav');
const before = fs.readdirSync(BK).length;
await w.waitForSelector(`#upd:has-text("${next}")`, { timeout: 90000 }); console.log('ok   نزل التحديث وحده وظهر الشريط');
// عمل غير محفوظ: البقاء يلغي إعادة التشغيل
await w.evaluate(async () => { (await import('/js/ui.js')).S.dirty = true; }); await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0; }); await w.click('#upd button'); await sleep(1500);
assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1); console.log('ok   لا يعيد التشغيل فوق عمل غير محفوظ');
await w.evaluate(async () => { (await import('/js/ui.js')).S.dirty = false; }); await w.click('#upd button').catch(() => {});
const ver = () => { try { return execSync(`powershell -NoProfile -Command "(Get-Item '${exe}').VersionInfo.ProductVersion"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } }, alive = () => execSync('tasklist /FI "IMAGENAME eq Alustaz.exe"').toString().includes('Alustaz.exe');
let ok = false; for (let i = 0; i < 60 && !ok; i++) { await sleep(1500); ok = ver().startsWith(next) && alive(); } assert.ok(ok, 'لم تُركّب النسخة أو لم يُعد التشغيل: ' + ver()); console.log('ok   رُكّبت النسخة وأُعيد التشغيل', ver());
assert.ok(fs.readdirSync(BK).length > before, 'لا نسخة احتياطية قبل التحديث'); console.log('ok   نسخة احتياطية قبل التحديث');
await sleep(4000); execSync('taskkill /F /IM Alustaz.exe'); srv.close(); process.exit(0);
