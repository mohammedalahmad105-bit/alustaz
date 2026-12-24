// يثبت أن البيانات تبقى بعد التحديث: node desktop/keep.mjs <الملف التنفيذي> create|check
import { _electron } from 'playwright';
import assert from 'node:assert/strict';
const [exe, step] = process.argv.slice(2), app = await _electron.launch({ executablePath: exe, args: process.platform === 'linux' ? ['--no-sandbox'] : [] }), w = await app.firstWindow();
await w.waitForSelector('nav, form');
const post = (u, b = {}) => w.evaluate(async ([u, b]) => (await fetch(u, { method: 'POST', headers: { 'X-Alustaz': '1' }, body: JSON.stringify(b) })).json(), [u, b]);
if (step === 'create') assert.ok((await post('/api/setup', { company: 'شركة التحديث', name: 'م', username: 'admin', password: 'secret1', currency: 'USD', demo: true })).ok);
else assert.ok((await post('/api/login', { username: 'admin', password: 'secret1' })).ok);
const b = (await post('/api/boot')).data; assert.equal(b.company.name, 'شركة التحديث'); assert.ok(b.items.length > 5); assert.ok((await post('/api/check')).data.every(x => x.ok));
console.log(step, await app.evaluate(({ app }) => app.getVersion()), 'ok'); await app.close();
