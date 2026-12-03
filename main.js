// Electron のメインプロセス。ローカルファイルを扱うため、レンダラーで Node.js（fs / path / shell）を使えるようにしてある。
const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const util = require('util');
const zlib = require('zlib');
const ccf = require('./ccfolia/main/ccf_main.js');   // ココフォリア特化ツールのメインプロセス側（_TRPG_Data・zipview://・PDFポップアウトIPC・開くダイアログ）

const gzipAsync = util.promisify(zlib.gzip);
const gunzipAsync = util.promisify(zlib.gunzip);

// レンダラーで Node.js を直接使うための設定（旧仕様のまま維持：preload を介さず require('fs') などを使う）
const WEB_PREFERENCES = {
  nodeIntegration: true,      // レンダラーから require('fs') などを使う
  contextIsolation: false     // 同上（preload を介さず、直接 Node.js のAPIを使う）
};

// データ保存用ルートフォルダ。起動時に（無ければ）自動作成する。レンダラー側（app_test49_00_electron.js）も同じ場所を参照する。
const DATA_ROOT = path.join(__dirname, '_TRPG_Data');
ccf.ensureDataDirs(DATA_ROOT);

// 独自プロトコル zipview:// の権限登録は、app の ready より前に行う必要がある
ccf.registerSchemes();

// レンダラープロセスのV8ヒープ上限を4GBに引き上げ（クラウド同期時のメモリ枯渇防止）
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=4096');

let mainWindow = null, ccfMain = null;
let allowWindowClose = false;
let closeAckReceived = false;
let closeFallbackTimer = null;

function createWindow() {
  allowWindowClose = false;
  closeAckReceived = false;
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#f4f5f7',
    title: '卓工房 - TAKU-KOBO | TRPG GM総合支援ツール',
    webPreferences: WEB_PREFERENCES
  });
  mainWindow = win;
  win.setMenuBarVisibility(false);
  const showWindowNow = () => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  };
  win.once('ready-to-show', showWindowNow);
  win.webContents.once('dom-ready', showWindowNow);
  win.webContents.on('render-process-gone', (_e, details) => {
    const reason = (details && details.reason) || 'unknown';
    const exitCode = (details && details.exitCode !== undefined) ? details.exitCode : 'unknown';
    console.error(`[main] render-process-gone: reason=${reason}, exitCode=${exitCode}`, details);
    if (reason === 'clean-exit') return;
    if (win.isDestroyed()) return;
    dialog.showMessageBox(win, {
      type: 'error',
      title: '卓工房 - 画面プロセス異常終了',
      message: '表示プロセスが予期せず終了しました。',
      detail: `原因: ${reason} (exitCode: ${exitCode})\n「再読み込み」を押すと復帰を試みます。`,
      buttons: ['再読み込み', '閉じる'],
      defaultId: 0,
      cancelId: 1
    }).then(({ response }) => {
      if (win.isDestroyed()) return;
      if (response === 0) {
        win.loadFile(path.join(__dirname, 'index.html'));
      } else {
        allowWindowClose = true;
        win.close();
      }
    }).catch((err) => {
      console.error('[main] render-process-gone dialog error:', err);
    });
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('close', (e) => {
    if (allowWindowClose) return;
    if (!win.webContents || win.webContents.isDestroyed()) return;
    e.preventDefault();
    closeAckReceived = false;
    clearTimeout(closeFallbackTimer);
    try {
      win.webContents.send('app:request-close-sync');
    } catch (_) {
      allowWindowClose = true;
      win.close();
      return;
    }
    // レンダラーが応答しない（クラッシュ等）場合のみ安全に閉じる
    closeFallbackTimer = setTimeout(() => {
      if (!closeAckReceived && !win.isDestroyed()) {
        allowWindowClose = true;
        win.close();
      }
    }, 2000);
  });
  win.on('closed', () => {
    clearTimeout(closeFallbackTimer);
    if (mainWindow === win) mainWindow = null;
    if (ccfMain) ccfMain.closePopout();
  });   // メインを閉じたら、切り離したPDFウィンドウも閉じる
}

ipcMain.on('app:close-ack', () => {
  closeAckReceived = true;
  clearTimeout(closeFallbackTimer);
});

ipcMain.on('app:confirm-close', () => {
  clearTimeout(closeFallbackTimer);
  allowWindowClose = true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.close();
  }
});

app.whenReady().then(() => {
  if (typeof ccf.registerTakuFsIpc === 'function') ccf.registerTakuFsIpc();
  if (typeof ccf.registerTakuCodecZipIpc === 'function') ccf.registerTakuCodecZipIpc();
  ccfMain = ccf.setup({ appDir: __dirname, dataRoot: DATA_ROOT, getMainWindow: () => mainWindow, webPreferences: WEB_PREFERENCES });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

function buildGoogleAuthHtml(firebaseConfig, authOptions) {
  const safeCfg = JSON.stringify(firebaseConfig).replace(/</g, '\\u003c');
  const o = authOptions || {};
  const safeOpts = JSON.stringify({
    silent: !!o.silent,
    loginHint: o.loginHint ? String(o.loginHint) : '',
    prompt: o.prompt ? String(o.prompt) : ''
  }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>Googleアカウントでログイン</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f4f5f7; color: #222; }
    .card { background: #fff; border-radius: 12px; padding: 28px 24px; box-shadow: 0 4px 20px rgba(0,0,0,.08); text-align: center; max-width: 340px; width: 90%; }
    h1 { font-size: 16px; margin: 0 0 10px; }
    p { font-size: 13px; color: #555; margin: 0 0 16px; line-height: 1.5; }
    button { display: none; padding: 10px 18px; font-size: 14px; font-weight: 600; border: 0; border-radius: 8px; background: #1a73e8; color: #fff; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Googleアカウントでログイン</h1>
    <p id="msg">Googleの認証画面を開いています…</p>
    <button id="retryBtn" type="button">Googleログイン画面を開く</button>
  </div>
  <script>
    (function () {
      let sent = false;
      function sendAuthError(msg) {
        if (sent) return;
        sent = true;
        try {
          fetch('/callback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ok: false, code: 'auth/internal-error', message: String(msg || '認証エラーが発生しました') })
          }).catch(function () {});
        } catch (_) {}
      }
      window.__sendAuthCallbackError = sendAuthError;
      window.addEventListener('error', function (ev) {
        const msg = (ev && (ev.message || (ev.error && ev.error.message))) || 'スクリプトの読み込みに失敗しました。';
        sendAuthError(msg);
      });
      window.addEventListener('unhandledrejection', function (ev) {
        const r = ev && ev.reason;
        const msg = (r && r.message) ? r.message : String(r || '非同期認証エラーが発生しました。');
        sendAuthError(msg);
      });
    })();
  </script>
  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
    import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

    const cfg = ${safeCfg};
    const authOpts = ${safeOpts};
    const msgEl = document.getElementById('msg');
    const retryBtn = document.getElementById('retryBtn');
    const app = initializeApp(cfg);
    const auth = getAuth(app);

    let callbackSent = false;
    async function sendResult(payload) {
      if (callbackSent) return;
      callbackSent = true;
      try {
        await fetch('/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (_) {}
    }

    async function runAuth() {
      retryBtn.style.display = 'none';
      msgEl.textContent = 'Googleの認証画面を開いています…';
      try {
        const provider = new GoogleAuthProvider();
        provider.addScope('https://www.googleapis.com/auth/drive.file');
        const customParams = {
          prompt: authOpts.prompt || (authOpts.silent ? 'none' : 'select_account')
        };
        if (authOpts.loginHint) {
          customParams.login_hint = authOpts.loginHint;
        }
        provider.setCustomParameters(customParams);
        const result = await signInWithPopup(auth, provider);
        const cred = GoogleAuthProvider.credentialFromResult(result);
        const idToken = cred && cred.idToken ? cred.idToken : null;
        const accessToken = cred && cred.accessToken ? cred.accessToken : null;
        const email = (result && result.user && result.user.email) ? String(result.user.email) : '';
        const expiresIn = (result && result._tokenResponse && Number(result._tokenResponse.expiresIn)) || 3600;
        if (!idToken && !accessToken) {
          throw new Error('Google認証トークンを取得できませんでした。');
        }
        msgEl.textContent = '認証が完了しました。ウィンドウを閉じています…';
        await sendResult({ ok: true, idToken, accessToken, email, expiresIn, obtainedAt: Date.now() });
      } catch (err) {
        const code = err && err.code ? String(err.code) : '';
        if (code === 'auth/popup-blocked' && !authOpts.silent) {
          msgEl.textContent = 'ポップアップがブロックされました。下のボタンからログインを続行してください。';
          retryBtn.style.display = 'inline-block';
          try { await fetch('/show-host', { method: 'POST' }); } catch (_) {}
          return;
        }
        await sendResult({ ok: false, code, message: (err && err.message) ? err.message : String(err) });
      }
    }

    retryBtn.addEventListener('click', runAuth);
    void runAuth();
  </script>
</body>
</html>`;
}

ipcMain.handle('auth:google-login', async (event, arg) => {
  const reqObj = (arg && arg.firebaseConfig) ? arg : { firebaseConfig: arg };
  const firebaseConfig = reqObj.firebaseConfig;
  const silent = !!reqObj.silent;
  const loginHint = reqObj.loginHint ? String(reqObj.loginHint) : '';
  const prompt = reqObj.prompt ? String(reqObj.prompt) : '';

  if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    return { ok: false, code: 'auth/invalid-config', message: 'Firebase設定が不正です。' };
  }

  return new Promise((resolve) => {
    let settled = false;
    let authWin = null;
    let childWin = null;
    let silentTimer = null;
    const html = buildGoogleAuthHtml(firebaseConfig, { silent, loginHint, prompt });

    const server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/show-host') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        if (!silent && authWin && !authWin.isDestroyed()) {
          try { authWin.show(); authWin.focus(); } catch (_) {}
        }
        return;
      }

      if (req.method === 'POST' && req.url === '/callback') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
          if (body.length > 1024 * 1024) req.destroy();
        });
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}', () => {
            try {
              const parsed = JSON.parse(body || '{}');
              finish(parsed);
            } catch (e) {
              finish({ ok: false, code: 'auth/internal-error', message: '認証結果の解析に失敗しました。' });
            }
          });
        });
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    });

    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(silentTimer);
      if (childWin && !childWin.isDestroyed()) {
        try { childWin.close(); } catch (_) {}
      }
      childWin = null;
      if (authWin && !authWin.isDestroyed()) {
        try { authWin.close(); } catch (_) {}
      }
      authWin = null;
      try { server.closeAllConnections?.(); } catch (_) {}
      try { server.close(); } catch (_) {}
      resolve(result);
    }

    server.on('error', (err) => {
      finish({ ok: false, code: 'auth/internal-error', message: err && err.message ? err.message : String(err) });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      if (!port) {
        finish({ ok: false, code: 'auth/internal-error', message: 'ローカル認証サーバーの起動に失敗しました。' });
        return;
      }

      const parentWin = BrowserWindow.fromWebContents(event.sender) || mainWindow || undefined;
      authWin = new BrowserWindow({
        width: 500,
        height: 660,
        parent: parentWin,
        modal: false,
        show: false,
        autoHideMenuBar: true,
        title: 'Googleアカウントでログイン',
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          session: session.defaultSession
        }
      });

      authWin.setMenuBarVisibility(false);
      authWin.webContents.setWindowOpenHandler(() => ({
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 500,
          height: 660,
          parent: silent ? authWin : parentWin,
          modal: false,
          show: !silent,
          autoHideMenuBar: true,
          title: 'Googleアカウントでログイン',
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            session: session.defaultSession
          }
        }
      }));
      authWin.webContents.on('did-create-window', (win) => {
        childWin = win;
        win.setMenuBarVisibility(false);
        if (!silent) {
          win.once('ready-to-show', () => {
            if (!win.isDestroyed()) { win.show(); win.focus(); }
          });
        }
        win.on('closed', () => {
          if (childWin === win) childWin = null;
        });
      });

      authWin.webContents.on('did-fail-load', (_e, code, desc) => finish({
        ok: false,
        code: 'auth/network-request-failed',
        message: '認証ページの読み込みに失敗しました: ' + desc + ' (' + code + ')'
      }));
      authWin.webContents.on('render-process-gone', (_e, d) => finish({
        ok: false,
        code: 'auth/internal-error',
        message: '認証ウィンドウが異常終了しました: ' + (d && d.reason || '')
      }));

      authWin.on('closed', () => {
        authWin = null;
        finish({ ok: false, code: 'auth/popup-closed-by-user', message: 'ログイン画面が閉じられました。' });
      });

      if (silent) {
        silentTimer = setTimeout(() => {
          finish({ ok: false, code: 'auth/silent-timeout', message: 'サイレント認証がタイムアウトしました。' });
        }, 12000);
      } else {
        silentTimer = setTimeout(() => {
          finish({ ok: false, code: 'auth/timeout', message: 'Googleログインがタイムアウトしました。' });
        }, 180000);
      }

      authWin.loadURL(`http://localhost:${port}/`).catch((err) => {
        finish({ ok: false, code: 'auth/internal-error', message: err && err.message ? err.message : String(err) });
      });
    });
  });
});

ipcMain.handle('cloud:pick-sync-folder', async (event) => {
  const parentWin = BrowserWindow.fromWebContents(event.sender) || mainWindow || undefined;
  const res = await dialog.showOpenDialog(parentWin, {
    title: '保存先・クラウド同期フォルダを選択（OneDrive / Dropbox / Google Drive等）',
    properties: ['openDirectory', 'createDirectory']
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) {
    return { ok: false, canceled: true };
  }
  const chosen = path.resolve(res.filePaths[0]);
  const appDir = path.resolve(__dirname);
  const dataDir = path.resolve(DATA_ROOT);
  const norm = p => process.platform === 'win32' ? p.toLowerCase() : p;
  const cNorm = norm(chosen), aNorm = norm(appDir), dNorm = norm(dataDir);
  if (
    cNorm === aNorm ||
    cNorm === dNorm ||
    cNorm.startsWith(dNorm + path.sep) ||
    cNorm.includes(path.sep + 'node_modules')
  ) {
    return {
      ok: false,
      message: 'アプリ本体フォルダ・_TRPG_Data・node_modules は同期先として指定できません。別のクラウド同期フォルダを選択してください。'
    };
  }
  return { ok: true, path: chosen };
});

// ===== ローカル _TRPG_Data 非同期GZIP・容量診断・一括スリム化IPC =====
ipcMain.handle('taku:disk-gzip-compress', async (_event, input) => {
  const buf = Buffer.isBuffer(input)
    ? input
    : (typeof input === 'string'
      ? Buffer.from(input, 'utf8')
      : Buffer.from(input && input.buffer ? input.buffer : (input || []), input && input.byteOffset ? input.byteOffset : 0, input && input.byteLength != null ? input.byteLength : undefined));
  return await gzipAsync(buf, { level: 6 });
});

ipcMain.handle('taku:disk-gzip-decompress', async (_event, input) => {
  const buf = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input && input.buffer ? input.buffer : (input || []), input && input.byteOffset ? input.byteOffset : 0, input && input.byteLength != null ? input.byteLength : undefined);
  if (buf.length < 2 || buf[0] !== 0x1f || buf[1] !== 0x8b) return buf;
  return await gunzipAsync(buf);
});

async function statSafe(p) {
  try { return await fs.promises.stat(p); } catch (_) { return null; }
}

async function writeBufferAtomic(filePath, buf) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const tmpFile = filePath + '.tmp.' + Date.now() + '.' + Math.random().toString(36).slice(2, 6);
  try {
    await fs.promises.writeFile(tmpFile, buf);
    try {
      await fs.promises.rename(tmpFile, filePath);
    } catch (_renErr) {
      await fs.promises.writeFile(filePath, buf);
      try { await fs.promises.unlink(tmpFile); } catch (_) {}
    }
  } catch (e) {
    try { await fs.promises.unlink(tmpFile); } catch (_) {}
    throw e;
  }
}

async function walkDirBytes(dirPath, skipChildNames) {
  let bytes = 0;
  let count = 0;
  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch (_) {
    return { bytes: 0, count: 0 };
  }
  const skipSet = skipChildNames instanceof Set ? skipChildNames : null;
  for (const ent of entries) {
    if (!ent || !ent.name) continue;
    if (skipSet && skipSet.has(ent.name)) continue;
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      const sub = await walkDirBytes(full, null);
      bytes += sub.bytes;
      count += sub.count;
    } else if (ent.isFile()) {
      const st = await statSafe(full);
      if (st && st.isFile()) {
        bytes += st.size;
        count++;
      }
    }
  }
  return { bytes, count };
}

function buildKeepProjectKeySet(opts) {
  const raw = Array.isArray(opts && opts.keepProjectKeys) ? opts.keepProjectKeys : [];
  const live = Array.isArray(opts && opts.liveScenarioIds) ? opts.liveScenarioIds : [];
  const set = new Set();
  const add = v => {
    const s = String(v || '').trim();
    if (!s) return;
    set.add(s);
    set.add(s.replace(/[^A-Za-z0-9._-]/g, '_'));
  };
  raw.forEach(add);
  live.forEach(add);
  if (set.size > 0) {
    ['_default', 'default', 'index', 'library', 'cutins', 'common'].forEach(k => set.add(k));
  }
  return set;
}

async function computeLocalStorageStats(opts) {
  const o = opts || {};
  const keepProjectKeys = buildKeepProjectKeySet(o);
  const pinnedShas = new Set((Array.isArray(o.pinnedCloudShas) ? o.pinnedCloudShas : []).map(s => String(s || '').toLowerCase()).filter(Boolean));

  const indexFile = path.join(DATA_ROOT, 'index_state.json');
  const indexSt = await statSafe(indexFile);
  const hasValidIndex = !!(indexSt && indexSt.isFile() && indexSt.size > 10);

  const scenariosDir = path.join(DATA_ROOT, 'scenarios');
  const scenariosDirSt = await statSafe(scenariosDir);
  const hasScenariosDir = !!(scenariosDirSt && scenariosDirSt.isDirectory());

  // 1) ローカル3世代バックアップ
  const backups = { totalBytes: 0, totalCount: 0, legacyBytes: 0, legacyCount: 0, gzBytes: 0, gzCount: 0, hasGzBackup1: false };
  const backupNames = new Set();
  for (let i = 1; i <= 3; i++) {
    const legName = `backup_${i}.json`;
    const gzName = `backup_${i}.json.gz`;
    backupNames.add(legName);
    backupNames.add(gzName);
    const stLeg = await statSafe(path.join(DATA_ROOT, legName));
    if (stLeg && stLeg.isFile()) {
      backups.legacyBytes += stLeg.size;
      backups.legacyCount++;
      backups.totalBytes += stLeg.size;
      backups.totalCount++;
    }
    const stGz = await statSafe(path.join(DATA_ROOT, gzName));
    if (stGz && stGz.isFile()) {
      backups.gzBytes += stGz.size;
      backups.gzCount++;
      backups.totalBytes += stGz.size;
      backups.totalCount++;
      if (i === 1 && stGz.size > 0) backups.hasGzBackup1 = true;
    }
  }

  // 2) シナリオ個別詳細 (_TRPG_Data/scenarios/)
  const scenarios = { totalBytes: 0, totalCount: 0, uncompressedBytes: 0, uncompressedCount: 0, compressedBytes: 0, compressedCount: 0 };
  if (hasScenariosDir) {
    try {
      const scFiles = await fs.promises.readdir(scenariosDir, { withFileTypes: true });
      for (const ent of scFiles) {
        if (!ent || !ent.isFile()) continue;
        const st = await statSafe(path.join(scenariosDir, ent.name));
        if (!st || !st.isFile()) continue;
        scenarios.totalBytes += st.size;
        scenarios.totalCount++;
        if (/\.json\.gz$/i.test(ent.name)) {
          scenarios.compressedBytes += st.size;
          scenarios.compressedCount++;
        } else if (/\.json$/i.test(ent.name) && !ent.name.includes('.tmp.')) {
          scenarios.uncompressedBytes += st.size;
          scenarios.uncompressedCount++;
        }
      }
    } catch (_) {}
  }

  // 3) ココフォリア部屋JSON (_TRPG_Data/ccfolia/projects/)
  const ccfoliaProjects = { totalBytes: 0, totalCount: 0, orphanBytes: 0, orphanCount: 0 };
  const ccfProjectsDir = path.join(DATA_ROOT, 'ccfolia', 'projects');
  try {
    const pFiles = await fs.promises.readdir(ccfProjectsDir, { withFileTypes: true });
    for (const ent of pFiles) {
      if (!ent || !ent.isFile()) continue;
      const st = await statSafe(path.join(ccfProjectsDir, ent.name));
      if (!st || !st.isFile()) continue;
      ccfoliaProjects.totalBytes += st.size;
      ccfoliaProjects.totalCount++;
      if (keepProjectKeys.size > 0 && /\.json$/i.test(ent.name) && !ent.name.startsWith('_') && !ent.name.includes('.tmp.')) {
        const stem = ent.name.replace(/\.json$/i, '');
        if (!keepProjectKeys.has(stem)) {
          ccfoliaProjects.orphanBytes += st.size;
          ccfoliaProjects.orphanCount++;
        }
      }
    }
  } catch (_) {}

  // 4) クラウドキャッシュ (_TRPG_Data/cloud_cache/)
  const cloudCache = { totalBytes: 0, totalCount: 0, releasableBytes: 0, releasableCount: 0, pinnedBytes: 0, pinnedCount: 0 };
  const cloudCacheDirPath = path.join(DATA_ROOT, 'cloud_cache');
  try {
    const cFiles = await fs.promises.readdir(cloudCacheDirPath, { withFileTypes: true });
    for (const ent of cFiles) {
      if (!ent || !ent.isFile()) continue;
      const st = await statSafe(path.join(cloudCacheDirPath, ent.name));
      if (!st || !st.isFile()) continue;
      cloudCache.totalBytes += st.size;
      cloudCache.totalCount++;
      const lower = ent.name.toLowerCase();
      if (pinnedShas.has(lower) || lower.includes('.tmp_')) {
        cloudCache.pinnedBytes += st.size;
        cloudCache.pinnedCount++;
      } else {
        cloudCache.releasableBytes += st.size;
        cloudCache.releasableCount++;
      }
    }
  } catch (_) {}

  // 5) 旧移行残骸（autosave_state.json / backup_before_split_v2.json）
  const legacyNames = ['autosave_state.json', 'backup_before_split_v2.json'];
  const legacyMigration = { totalBytes: 0, totalCount: 0, safeToDelete: hasValidIndex && hasScenariosDir, files: [] };
  for (const fn of legacyNames) {
    const st = await statSafe(path.join(DATA_ROOT, fn));
    if (st && st.isFile()) {
      legacyMigration.totalBytes += st.size;
      legacyMigration.totalCount++;
      legacyMigration.files.push({ name: fn, bytes: st.size });
    }
  }

  // 6) その他（index_state.json、docs、images、ccfoliaその他）
  const skipRoot = new Set(['scenarios', 'cloud_cache', 'ccfolia', 'index_state.json', ...backupNames, ...legacyNames]);
  const otherRoot = await walkDirBytes(DATA_ROOT, skipRoot);
  const otherCcf = await walkDirBytes(path.join(DATA_ROOT, 'ccfolia'), new Set(['projects']));
  const indexBytes = indexSt && indexSt.isFile() ? indexSt.size : 0;
  const other = {
    totalBytes: otherRoot.bytes + otherCcf.bytes + indexBytes,
    totalCount: otherRoot.count + otherCcf.count + (indexBytes > 0 ? 1 : 0),
    indexStateBytes: indexBytes
  };

  const totalBytes = backups.totalBytes + scenarios.totalBytes + ccfoliaProjects.totalBytes + cloudCache.totalBytes + legacyMigration.totalBytes + other.totalBytes;
  const estimatedReclaimableBytes =
    (legacyMigration.safeToDelete ? legacyMigration.totalBytes : 0) +
    backups.legacyBytes +
    ccfoliaProjects.orphanBytes +
    cloudCache.releasableBytes +
    Math.round(scenarios.uncompressedBytes * 0.78);

  return {
    ok: true,
    dataRoot: DATA_ROOT,
    totalBytes,
    estimatedReclaimableBytes,
    hasValidIndex,
    backups,
    scenarios,
    ccfoliaProjects,
    cloudCache,
    legacyMigration,
    other
  };
}

ipcMain.handle('taku:get-local-storage-stats', async (_event, opts) => {
  try {
    return await computeLocalStorageStats(opts);
  } catch (e) {
    return { ok: false, message: e && e.message ? e.message : String(e) };
  }
});

ipcMain.handle('taku:compact-local-storage', async (_event, opts) => {
  const o = opts || {};
  try {
    const statsBefore = await computeLocalStorageStats(o);
    const keepProjectKeys = buildKeepProjectKeySet(o);
    const pinnedShas = new Set((Array.isArray(o.pinnedCloudShas) ? o.pinnedCloudShas : []).map(s => String(s || '').toLowerCase()).filter(Boolean));

    let compactedScenariosCount = 0;
    let scenarioBytesSaved = 0;
    let deletedLegacyCount = 0;
    let deletedBackupCount = 0;
    let deletedOrphanProjectsCount = 0;
    let deletedCloudCacheCount = 0;

    // 1) scenarios/*.json -> *.json.gz 一括再圧縮
    if (o.compactScenarios !== false) {
      const scenariosDir = path.join(DATA_ROOT, 'scenarios');
      let entries = [];
      try { entries = await fs.promises.readdir(scenariosDir, { withFileTypes: true }); } catch (_) {}
      const jsonFiles = entries.filter(ent => ent && ent.isFile() && /\.json$/i.test(ent.name) && !ent.name.includes('.tmp.'));
      const CONC = 8;
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(CONC, jsonFiles.length) }, async () => {
        while (idx < jsonFiles.length) {
          const ent = jsonFiles[idx++];
          const srcPath = path.join(scenariosDir, ent.name);
          const gzPath = srcPath + '.gz';
          try {
            const rawBuf = await fs.promises.readFile(srcPath);
            if (!rawBuf || !rawBuf.length) continue;
            const gzBuf = await gzipAsync(rawBuf, { level: 6 });
            await writeBufferAtomic(gzPath, gzBuf);
            const gzSt = await statSafe(gzPath);
            if (gzSt && gzSt.isFile() && gzSt.size > 0) {
              await fs.promises.unlink(srcPath);
              compactedScenariosCount++;
              scenarioBytesSaved += Math.max(0, rawBuf.length - gzSt.size);
            }
          } catch (_) {}
        }
      }));
    }

    // 2) 旧移行残骸（index_state.json と scenarios/ が正常に存在する場合のみ安全削除）
    if (o.cleanLegacyMigration !== false && statsBefore.legacyMigration && statsBefore.legacyMigration.safeToDelete) {
      for (const fn of ['autosave_state.json', 'backup_before_split_v2.json']) {
        const p = path.join(DATA_ROOT, fn);
        const st = await statSafe(p);
        if (st && st.isFile()) {
          try {
            await fs.promises.unlink(p);
            deletedLegacyCount++;
          } catch (_) {}
        }
      }
    }

    // 3) 旧非圧縮バックアップ（backup_1.json.gz が正常存在する場合のみ削除）
    if (o.cleanLegacyBackups !== false) {
      const gz1St = await statSafe(path.join(DATA_ROOT, 'backup_1.json.gz'));
      if (gz1St && gz1St.isFile() && gz1St.size > 0) {
        for (let i = 1; i <= 3; i++) {
          const p = path.join(DATA_ROOT, `backup_${i}.json`);
          const st = await statSafe(p);
          if (st && st.isFile()) {
            try {
              await fs.promises.unlink(p);
              deletedBackupCount++;
            } catch (_) {}
          }
        }
      }
    }

    // 4) 孤立した ccfolia/projects/*.json
    if (o.cleanOrphanProjects !== false && keepProjectKeys.size > 0) {
      const ccfProjectsDir = path.join(DATA_ROOT, 'ccfolia', 'projects');
      let entries = [];
      try { entries = await fs.promises.readdir(ccfProjectsDir, { withFileTypes: true }); } catch (_) {}
      for (const ent of entries) {
        if (!ent || !ent.isFile() || !/\.json$/i.test(ent.name) || ent.name.startsWith('_') || ent.name.includes('.tmp.')) continue;
        const stem = ent.name.replace(/\.json$/i, '');
        if (!keepProjectKeys.has(stem)) {
          try {
            await fs.promises.unlink(path.join(ccfProjectsDir, ent.name));
            deletedOrphanProjectsCount++;
          } catch (_) {}
        }
      }
    }

    // 5) 未ピン留めシナリオの cloud_cache/
    if (o.cleanUnpinnedCloudCache !== false) {
      const cloudCacheDirPath = path.join(DATA_ROOT, 'cloud_cache');
      let entries = [];
      try { entries = await fs.promises.readdir(cloudCacheDirPath, { withFileTypes: true }); } catch (_) {}
      for (const ent of entries) {
        if (!ent || !ent.isFile()) continue;
        const lower = ent.name.toLowerCase();
        if (pinnedShas.has(lower) || lower.includes('.tmp_')) continue;
        try {
          await fs.promises.unlink(path.join(cloudCacheDirPath, ent.name));
          deletedCloudCacheCount++;
        } catch (_) {}
      }
    }

    const statsAfter = await computeLocalStorageStats(o);
    return {
      ok: true,
      beforeTotalBytes: statsBefore.totalBytes,
      afterTotalBytes: statsAfter.totalBytes,
      freedBytes: Math.max(0, statsBefore.totalBytes - statsAfter.totalBytes),
      compactedScenariosCount,
      scenarioBytesSaved,
      deletedLegacyCount,
      deletedBackupCount,
      deletedOrphanProjectsCount,
      deletedCloudCacheCount,
      statsBefore,
      statsAfter
    };
  } catch (e) {
    return { ok: false, message: e && e.message ? e.message : String(e) };
  }
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
module.exports = { get mainWindow() { return mainWindow; }, get ccfMain() { return ccfMain; }, DATA_ROOT };   // 開発用テスト（ccfolia/tests/e2e_main.js）が参照する
