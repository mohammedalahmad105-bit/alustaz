// التحديث: فحص دوري وتنزيل بالخلفية من صفحة الإصدارات، والتركيب عند إغلاق البرنامج أو حين يطلب المستخدم
import updater from 'electron-updater';
import { app } from 'electron';
const { autoUpdater: U } = updater, HOURS = 6;
export const state = { ready: null, supported: app.isPackaged && process.platform === 'win32' };
let timer, first;
export function init({ enabled, log, onReady }) {
  if (!state.supported) return;
  const w = k => m => log(`${new Date().toISOString()} update ${k} ${m?.stack ?? m}\n`);
  U.logger = { info: w('info'), warn: w('warn'), error: w('error') };
  U.autoDownload = true; U.autoInstallOnAppQuit = true; U.allowDowngrade = false;
  U.on('error', () => {}); // يُسجَّل في الملف؛ انقطاع الإنترنت ليس عطلاً
  U.on('update-downloaded', i => { state.ready = i.version; onReady(i.version); });
  schedule(enabled);
}
export function schedule(on) {
  clearInterval(timer); clearTimeout(first); if (!on || !state.supported) return;
  const go = () => { if (!state.ready) U.checkForUpdates().then(r => r?.downloadPromise).catch(() => {}); };
  first = setTimeout(go, 15000); timer = setInterval(go, HOURS * 36e5);
}
// يعيد {ready} أو {downloading} أو {latest}، ويرمي خطأ مفهوماً عند تعذر الاتصال
export async function check() {
  if (!state.supported) throw new Error('التحديث من داخل البرنامج متاح في نسخة ويندوز المثبتة فقط');
  if (state.ready) return { ready: state.ready };
  let r; try { r = await U.checkForUpdates(); } catch { throw new Error('تعذر الوصول إلى صفحة التحديثات. تأكد من الإنترنت ثم حاول بعد دقائق'); }
  if (!r?.isUpdateAvailable) return { latest: app.getVersion() };
  r.downloadPromise?.catch(() => {}); return { downloading: r.updateInfo.version };
}
export const cancelOnQuit = () => { U.autoInstallOnAppQuit = false; };
export const install = () => U.quitAndInstall(true, true);
