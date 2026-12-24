// نافذة سطح المكتب: تشغّل الخادم في عملية منفصلة وتعرض الواجهة دون متصفح
import { app, BrowserWindow, ipcMain, Menu, dialog, session, shell, utilityProcess } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as update from './update.js';

const HOME = process.env.ALUSTAZ_HOME || path.join(app.getPath('appData'), 'Alustaz');
fs.mkdirSync(HOME, { recursive: true });
app.setPath('userData', HOME);
const DATA = path.join(HOME, 'data'), CONF = path.join(HOME, 'desktop.json'), LOG = path.join(HOME, 'server.log');
const ROOT = path.resolve(import.meta.dirname, '..');
let conf = {}; try { conf = JSON.parse(fs.readFileSync(CONF, 'utf8')); } catch { /* أول تشغيل */ }
let win, server, port, quitting = false, restart = false;

const save = () => fs.writeFileSync(CONF, JSON.stringify(conf));
const origin = () => `http://127.0.0.1:${port}`;
const ask = o => dialog.showMessageBox(win, { title: 'الأستاذ', noLink: true, ...o });
const log = d => { try { fs.appendFileSync(LOG, d); } catch { /* السجل ليس ضرورياً للعمل */ } };

function launch(p) {
  return new Promise((ok, no) => {
    const c = utilityProcess.fork(path.join(ROOT, 'server/index.js'), [], { stdio: 'pipe', serviceName: 'Alustaz server', env: { ...process.env, PORT: String(p), HOST: conf.lan ? '0.0.0.0' : '127.0.0.1', ALUSTAZ_DATA: DATA, ALUSTAZ_OPEN: '' } });
    let ready = false, err = '';
    c.stdout.on('data', log); c.stderr.on('data', d => { err = (err + d).slice(-1500); log(d); });
    c.on('message', m => { if (m.ready) { ready = true; server = c; port = p; ok(); } else if (m.busy) no(Object.assign(new Error('busy'), { busy: true })); });
    c.on('exit', () => {
      if (!ready) return no(new Error(err || 'توقف الخادم قبل أن يبدأ'));
      if (c !== server) return;
      server = null; if (quitting) return;
      dialog.showErrorBox('الأستاذ', `توقف البرنامج بشكل غير متوقع وسيُغلق. ما حُفظ من بياناتك باقٍ. شغّله من جديد.\n\nالتفاصيل في الملف:\n${LOG}`); app.exit(1);
    });
  });
}
async function start() { // إن كان المنفذ مشغولاً نجرّب التالي
  for (let p = 4400; p < 4420; p++) try { return await launch(p); } catch (e) { if (!e.busy) throw e; }
  throw new Error('المنافذ من 4400 إلى 4419 كلها مشغولة. أعد تشغيل الجهاز ثم حاول من جديد');
}
const stop = () => new Promise(ok => { const c = server; if (!c) return ok(); server = null; const t = setTimeout(() => { c.kill(); ok(); }, 15000); c.once('exit', () => { clearTimeout(t); ok(); }); c.postMessage(update.state.ready && quitting ? 'backup-stop' : 'stop'); }); // نسخة احتياطية قبل كل تحديث

const addresses = () => Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${port}`);
async function toggleLan() {
  try {
    if (!conf.lan) {
      const s = await (await fetch(origin() + '/api/state', { method: 'POST', headers: { 'X-Alustaz': '1' }, body: '{}' })).json();
      if (!s.setup) return await ask({ type: 'info', message: 'أنشئ الشركة أولاً، ثم شغّل المشاركة على الشبكة.' });
    }
    const { response } = await ask({ type: 'question', buttons: [conf.lan ? 'إيقاف المشاركة' : 'تشغيل المشاركة', 'إلغاء'], cancelId: 1, message: conf.lan ? 'إيقاف المشاركة على الشبكة؟' : 'السماح لأجهزة الشبكة المحلية بفتح البرنامج؟', detail: 'ستُعاد تهيئة الشاشة الحالية، فاحفظ عملك أولاً.' + (conf.lan ? '' : ' إذا سألك ويندوز عن جدار الحماية فاختر السماح للشبكات الخاصة فقط.') });
    if (response) return;
    await stop(); conf.lan = !conf.lan; save(); await start(); await win.loadURL(origin());
    if (conf.lan) await showLan();
  } catch (e) { fail(e); } finally { menu(); }
}
const showLan = () => { const a = addresses(); return ask({ type: 'info', message: a.length ? 'افتح أحد هذه العناوين من متصفح الأجهزة الأخرى:' : 'هذا الجهاز غير متصل بشبكة.', detail: a.length ? a.join('\n') + '\n\nيجب أن يبقى البرنامج مفتوحاً على هذا الجهاز.' : '' }); };
const fail = e => { log(`${e.stack}\n`); dialog.showErrorBox('الأستاذ', `تعذر تشغيل البرنامج.\n\n${e.message}\n\nالتفاصيل في الملف:\n${LOG}`); app.exit(1); };

// يمر بإغلاق النافذة العادي كي يُسأل المستخدم عن العمل غير المحفوظ قبل إعادة التشغيل
const restartNow = () => { if (update.state.ready && win) { restart = true; win.close(); } };
async function checkUpdates() {
  try {
    const r = await update.check();
    if (r.ready) { const { response } = await ask({ type: 'info', buttons: ['إعادة التشغيل والتحديث', 'لاحقاً عند الإغلاق'], defaultId: 1, cancelId: 1, message: `النسخة ${r.ready} جاهزة للتركيب.`, detail: 'بياناتك لا تتأثر، وتُحفظ نسخة احتياطية قبل التحديث.' }); if (!response) restartNow(); }
    else if (r.downloading) await ask({ type: 'info', message: `وُجدت النسخة ${r.downloading} ويجري تنزيلها الآن.`, detail: 'تابع عملك. سيظهر شريط أعلى الشاشة عندما تجهز.' });
    else await ask({ type: 'info', message: `لديك آخر نسخة (${r.latest}).` });
  } catch (e) { await ask({ type: 'warning', message: e.message }); }
}
const auto = () => conf.autoUpdate !== false;
for (const [k, f] of Object.entries({ status: () => ({ version: app.getVersion(), ready: update.state.ready }), check: checkUpdates, restart: restartNow }))
  ipcMain.handle('update:' + k, e => { if (new URL(e.senderFrame.url).origin === origin()) return f(); });

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'البرنامج', submenu: [
      { label: 'المشاركة على الشبكة المحلية', type: 'checkbox', checked: !!conf.lan, click: toggleLan },
      { label: 'عناوين الأجهزة الأخرى', enabled: !!conf.lan, click: showLan },
      { type: 'separator' },
      { label: 'التحقق من التحديثات', click: checkUpdates },
      { label: 'تنزيل التحديثات تلقائياً', type: 'checkbox', checked: auto(), click: () => { conf.autoUpdate = !auto(); save(); update.schedule(auto()); menu(); } },
      { label: `النسخة ${app.getVersion()}`, enabled: false },
      { type: 'separator' },
      { label: 'فتح مجلد البيانات', click: () => shell.openPath(DATA) },
      { type: 'separator' },
      { label: 'إغلاق البرنامج', role: 'quit' }] },
    { label: 'تحرير', submenu: [{ label: 'تراجع', role: 'undo' }, { label: 'قص', role: 'cut' }, { label: 'نسخ', role: 'copy' }, { label: 'لصق', role: 'paste' }, { label: 'تحديد الكل', role: 'selectAll' }] },
    { label: 'عرض', submenu: [{ label: 'تحديث الشاشة', role: 'reload' }, { label: 'تكبير', role: 'zoomIn', accelerator: 'CmdOrCtrl+=' }, { label: 'تصغير', role: 'zoomOut' }, { label: 'الحجم الأصلي', role: 'resetZoom' }, { label: 'ملء الشاشة', role: 'togglefullscreen' }] },
  ]));
}
function open() {
  session.defaultSession.setSpellCheckerEnabled(false); session.defaultSession.setSpellCheckerLanguages([]); // لا تنزيل قواميس من الإنترنت
  win = new BrowserWindow({ width: 1280, height: 800, minWidth: 400, minHeight: 500, show: false, title: 'الأستاذ', icon: path.join(ROOT, 'desktop/icon.png'), webPreferences: { preload: path.join(ROOT, 'desktop/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  const w = win.webContents;
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  w.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.on('will-navigate', (e, u) => { if (new URL(u).origin !== origin()) e.preventDefault(); });
  w.session.setPermissionRequestHandler((_, p, ok) => ok(p === 'clipboard-sanitized-write'));
  w.on('will-prevent-unload', e => { // منع الإغلاق الصامت عند وجود عمل غير محفوظ
    if (dialog.showMessageBoxSync(win, { type: 'warning', title: 'الأستاذ', noLink: true, buttons: ['البقاء', 'الخروج دون حفظ'], defaultId: 0, cancelId: 0, message: 'لديك تغييرات غير محفوظة.' }) === 1) e.preventDefault(); else restart = false;
  });
  win.on('query-session-end', update.cancelOnQuit); // إطفاء ويندوز قد يقطع التركيب في منتصفه
  w.on('context-menu', (_, p) => { if (p.isEditable || p.selectionText) Menu.buildFromTemplate([...(p.isEditable ? [{ label: 'قص', role: 'cut' }] : []), { label: 'نسخ', role: 'copy' }, ...(p.isEditable ? [{ label: 'لصق', role: 'paste' }] : [])]).popup(); });
  return win.loadURL(origin());
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (!win) return; if (win.isMinimized()) win.restore(); win.focus(); });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', e => { if (!server) return; e.preventDefault(); quitting = true; stop().then(() => restart ? update.install() : app.quit()); });
  app.whenReady().then(async () => { try { if (fs.statSync(LOG).size > 5e6) fs.rmSync(LOG); } catch { /* لا سجل بعد */ } menu(); await start(); await open(); update.init({ enabled: auto(), log, onReady: v => win?.webContents.send('update:ready', v) }); }).catch(fail);
}
