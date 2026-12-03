/* app_test49_05_channels_save_sync.js — チャンネル設定・Webhookテスト・保存・クラウド連携の受け口・シナリオ操作
 * 読み込み順は 01→07（HTMLの<script>の並び）。全ファイルが同じグローバルスコープを共有します。
 * 各ファイルは、前のファイルで定義された関数・変数を使えます。 */
  function addChannelConfig() { const nc = { id: uid(), name: "新しいチャンネル", webhookUrl: "", tags: [] }; appState.channels.push(nc); chAccOpen.add(nc.id); renderChannelConfigList(); saveState(); }   // 追加したチャンネルは開いた状態で表示
  async function deleteChannelConfig(idx) { if (await appConfirm('このチャンネル設定を削除しますか？', { okText: '削除', danger: true })) { { const _d = appState.channels[idx]; if (_d) (appState.deletedChannels = appState.deletedChannels || {})[_d.id] = nowTs(); }
    appState.channels.splice(idx, 1);  saveState(); renderChannelConfigList(); renderChannelCheckboxes(); updateTagCheckboxes(); } }
  function addTagConfig(cI) { if (!appState.channels[cI].tags) appState.channels[cI].tags = []; appState.channels[cI].tags.push({ name: "", id: "" }); renderChannelConfigList(); saveState(); }
  function deleteTagConfig(cI, tI) { appState.channels[cI].tags.splice(tI, 1); renderChannelConfigList(); saveState(); }

  const WH_RE = /^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?(?:\?.*)?$/i;
  function channelIssues(ch, only) {
    const out = [], url = String(ch.webhookUrl || '').trim();
    if (!url) out.push('Webhook URLが未設定です'); else if (!WH_RE.test(url)) out.push('Webhook URLの形式が正しくありません');
    (ch.tags || []).filter(t => !only || [...only].some(n => sameTag(n, t.name))).forEach(t => { if (t.id && !/^\d{15,25}$/.test(String(t.id).trim())) out.push(`タグ「${t.name}」のIDは数字のみで入力してください`); });
    return out;
  }
  async function testWebhook(i) {
    const ch = appState.channels[i], iss = channelIssues(ch, new Set());
    if (iss.length) return toast('⚠️ ' + iss.join('\n'));
    try {
      const r = await fetchRetry(ch.webhookUrl.trim(), { method: 'GET' }, 1, 10000);
      if (!r.ok) return toast(`❌ 接続に失敗しました（HTTP ${r.status}）。URLが削除・変更されていないか確認してください`);
      const j = await r.json().catch(e => { logSoft('testWebhook', e); return {}; }); if (j.guild_id && ch.guildId !== j.guild_id) { ch.guildId = j.guild_id; saveState(); }   // 履歴からスレッドを開くために保存
      toast(`✅ 接続OK（Webhook名: ${j.name || '不明'}）`);
    } catch (e) { toast('❌ 接続できませんでした。通信状況を確認してください'); }
  }
  function saveSettings() {
    appState.botName = document.getElementById('botName').value; appState.channels.forEach(ch => { ch.webhookUrl = String(ch.webhookUrl || '').trim(); });
    appState.scenarios.forEach(normalizePosted); saveState(); renderChannelCheckboxes(); renderPreview(); renderDBView();
    const names = appState.channels.map(c => c.name), dup = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))], msgs = [];
    if (dup.length) msgs.push(`同名のチャンネルがあります（${dup.join('、')}）。見分けにくいため名前を分けることをおすすめします`);
    appState.channels.forEach(ch => channelIssues(ch).forEach(m => msgs.push(`【${ch.name}】${m}`)));
    if (msgs.length) toast('⚠️ 設定は保存しましたが、確認が必要です\n' + msgs.join('\n')); else toast("✅ 設定を保存しました。");
  }
  // ---- 端末内の保存先：IndexedDB（localStorageの約5MB制限を超えて画像を保存できる） ----
  let _idbP = null;
  function idbOpen() {
    return _idbP || (_idbP = new Promise((resolve, reject) => {
      const req = indexedDB.open('discord_forum_tool', 4);
      req.onupgradeneeded = () => {
        const d = req.result;
        ['kv', 'images', 'thumbs', 'assets', 'scenario_details'].forEach(n => {
          if (!d.objectStoreNames.contains(n)) d.createObjectStore(n);
        });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { _idbP = null; reject(req.error); };
    }));
  }
  function idbGet(store, key) { return idbOpen().then(db => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); }
  function idbPut(store, key, val) { return idbOpen().then(db => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(val, key); tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); })); }
  function idbDel(store, key) { return idbOpen().then(db => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); })); }
  function idbKeys(store) { return idbOpen().then(db => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAllKeys(); r.onsuccess = () => res(Array.isArray(r.result) ? r.result.map(String) : []); r.onerror = () => rej(r.error); })); }
  function idbBatchScenarioDetails(puts, deletes) {
    return idbOpen().then(db => new Promise((res, rej) => {
      const tx = db.transaction('scenario_details', 'readwrite');
      const st = tx.objectStore('scenario_details');
      if (Array.isArray(puts)) {
        for (let i = 0; i < puts.length; i++) {
          const item = puts[i];
          if (item && item.id) st.put(item.json, String(item.id));
        }
      }
      if (Array.isArray(deletes)) {
        for (let i = 0; i < deletes.length; i++) {
          const did = deletes[i];
          if (did) st.delete(String(did));
        }
      }
      tx.oncomplete = () => res();
      tx.onerror = tx.onabort = () => rej(tx.error);
    }));
  }
  function idbGetAllScenarioDetailsMap() {
    return idbOpen().then(db => new Promise((res, rej) => {
      const out = new Map();
      const tx = db.transaction('scenario_details', 'readonly');
      const req = tx.objectStore('scenario_details').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return res(out);
        out.set(String(cur.key), cur.value);
        cur.continue();
      };
      req.onerror = () => rej(req.error);
    }));
  }
  window.idbGetRaw = async function (key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const r = db.transaction('kv').objectStore('kv').get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  };
  window.idbSetRaw = async function (key, value) {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    // 外部（アカウント切替など）が旧 'state' キーを直接上書きした場合も2層ストアを自動同期する
    if (key === 'state' && typeof value === 'string' && !window.__internalLegacyStateWrite) {
      try {
        const parsed = value ? JSON.parse(value) : null;
        if (parsed && typeof parsed === 'object') {
          await replaceSplitStorageFromFullState(parsed);
        }
      } catch (e) { logSoft('idbSetRaw.syncSplit', e); }
    }
  };

  // ===== 2層保存・O(1)ダーティ追跡・オンデマンドハイドレーション基盤 =====
  const INDEX_STATE_KV_KEY = 'state_index';
  const SPLIT_MIGRATED_KV_KEY = 'split_v2_migrated';
  const PRE_SPLIT_BACKUP_KV_KEY = 'state_backup_before_split_v2';
  const INDEX_STATE_FILENAME = 'index_state.json';
  const PRE_SPLIT_BACKUP_FILENAME = 'backup_before_split_v2.json';
  const SCENARIOS_SUBDIR = 'scenarios';

  const dirtyScenarioIds = new Set();
  const deletedScenarioIds = new Set();
  const pendingIdbDirtyIds = new Set();
  const pendingIdbDeletedIds = new Set();
  const pendingDiskDirtyIds = new Set();
  const pendingDiskDeletedIds = new Set();
  const knownScenarioIds = new Set();
  const scenarioDirtyGen = new Map();
  let dirtyGlobalMeta = false;
  let diskChangesSinceBackup = false;

  function bumpUsedAssetLookupVer() {
    if (typeof window !== 'undefined') window.__usedAssetLookupVer = (window.__usedAssetLookupVer || 0) + 1;
  }
  function markScenarioDirty(id) {
    if (id == null || id === '') return;
    const sid = String(id);
    dirtyScenarioIds.add(sid);
    pendingIdbDirtyIds.add(sid);
    pendingDiskDirtyIds.add(sid);
    deletedScenarioIds.delete(sid);
    pendingIdbDeletedIds.delete(sid);
    pendingDiskDeletedIds.delete(sid);
    scenarioDirtyGen.set(sid, (scenarioDirtyGen.get(sid) || 0) + 1);
    diskChangesSinceBackup = true;
    bumpUsedAssetLookupVer();
    if (typeof window !== 'undefined' && typeof window.__onHistoryScenarioTouched === 'function') {
      try { window.__onHistoryScenarioTouched(sid); } catch (_) { }
    }
  }
  function markScenarioDeleted(id) {
    if (id == null || id === '') return;
    const sid = String(id);
    deletedScenarioIds.add(sid);
    pendingIdbDeletedIds.add(sid);
    pendingDiskDeletedIds.add(sid);
    dirtyScenarioIds.delete(sid);
    pendingIdbDirtyIds.delete(sid);
    pendingDiskDirtyIds.delete(sid);
    diskChangesSinceBackup = true;
    bumpUsedAssetLookupVer();
    if (typeof window !== 'undefined' && typeof window.__onHistoryScenarioTouched === 'function') {
      try { window.__onHistoryScenarioTouched(sid); } catch (_) { }
    }
  }
  function markGlobalMetaDirty() {
    dirtyGlobalMeta = true;
    diskChangesSinceBackup = true;
    bumpUsedAssetLookupVer();
  }
  function syncKnownScenarioIds() {
    knownScenarioIds.clear();
    if (typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) {
      for (let i = 0; i < appState.scenarios.length; i++) {
        const sc = appState.scenarios[i];
        if (sc && sc.id != null) knownScenarioIds.add(String(sc.id));
      }
    }
  }
  window.dirtyScenarioIds = dirtyScenarioIds;
  window.deletedScenarioIds = deletedScenarioIds;
  window.markScenarioDirty = markScenarioDirty;
  window.markScenarioDeleted = markScenarioDeleted;
  window.markGlobalMetaDirty = markGlobalMetaDirty;

  function scenarioDetailFilePath(scId) {
    if (!IS_ELECTRON || !DATA_ROOT || !path) return '';
    const safe = String(scId || '').replace(/[^A-Za-z0-9._-]/g, '_');
    if (!safe) return '';
    return path.join(DATA_ROOT, SCENARIOS_SUBDIR, safe + '.json');
  }
  function scenarioDetailGzipFilePath(scId) {
    const fp = scenarioDetailFilePath(scId);
    return fp ? fp + '.gz' : '';
  }
  function _getNodeZlib() {
    if (!IS_ELECTRON || typeof require !== 'function') return null;
    try { return require('zlib'); } catch (_) { return null; }
  }
  function _getDiskIpc() {
    if (!IS_ELECTRON || typeof require !== 'function') return null;
    try {
      const el = require('electron');
      return (el && el.ipcRenderer && typeof el.ipcRenderer.invoke === 'function') ? el.ipcRenderer : null;
    } catch (_) { return null; }
  }
  function _toUint8View(res) {
    if (!res) return null;
    if (res instanceof Uint8Array) return res;
    if (res instanceof ArrayBuffer) return new Uint8Array(res);
    if (res.buffer) return new Uint8Array(res.buffer, res.byteOffset || 0, res.byteLength || res.length || 0);
    return new Uint8Array(res);
  }
  async function diskGzipAsync(strOrBuf) {
    const rawBuf = typeof strOrBuf === 'string' ? new TextEncoder().encode(strOrBuf) : _toUint8View(strOrBuf);
    const ipc = _getDiskIpc();
    if (ipc) {
      try {
        const res = await ipc.invoke('taku:disk-gzip-compress', rawBuf);
        const u8 = _toUint8View(res);
        if (u8 && u8.byteLength) return u8;
      } catch (_) {}
      try {
        const res2 = await ipc.invoke('taku:gzip-compress', rawBuf);
        const u8 = _toUint8View(res2);
        if (u8 && u8.byteLength) return u8;
      } catch (_) {}
    }
    const z = _getNodeZlib();
    if (z && typeof z.gzip === 'function') {
      return await new Promise((resolve, reject) => {
        z.gzip(Buffer.from(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength), { level: 6 }, (err, out) => {
          if (err) reject(err);
          else resolve(out);
        });
      });
    }
    if (window.CloudCodec && typeof window.CloudCodec.gzipCompress === 'function') {
      return await window.CloudCodec.gzipCompress(rawBuf);
    }
    return rawBuf;
  }
  async function diskGunzipAsync(buf) {
    const u8 = _toUint8View(buf);
    if (!u8 || u8.byteLength < 2 || u8[0] !== 0x1f || u8[1] !== 0x8b) return u8 || new Uint8Array(0);
    const ipc = _getDiskIpc();
    if (ipc) {
      try {
        const res = await ipc.invoke('taku:disk-gzip-decompress', u8);
        const out = _toUint8View(res);
        if (out) return out;
      } catch (_) {}
      try {
        const res2 = await ipc.invoke('taku:gzip-decompress', u8);
        const out = _toUint8View(res2);
        if (out) return out;
      } catch (_) {}
    }
    const z = _getNodeZlib();
    if (z && typeof z.gunzip === 'function') {
      return await new Promise((resolve, reject) => {
        z.gunzip(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength), (err, out) => {
          if (err) reject(err);
          else resolve(out);
        });
      });
    }
    if (window.CloudCodec && typeof window.CloudCodec.gzipDecompress === 'function') {
      return await window.CloudCodec.gzipDecompress(u8);
    }
    return u8;
  }
  function diskGzipSync(strOrBuf) {
    const z = _getNodeZlib();
    const buf = typeof strOrBuf === 'string' ? Buffer.from(strOrBuf, 'utf8') : Buffer.from(strOrBuf);
    return (z && typeof z.gzipSync === 'function') ? z.gzipSync(buf, { level: 6 }) : buf;
  }
  function diskGunzipSync(buf) {
    const u8 = _toUint8View(buf);
    if (!u8 || u8.byteLength < 2 || u8[0] !== 0x1f || u8[1] !== 0x8b) return u8 ? Buffer.from(u8) : Buffer.alloc(0);
    const z = _getNodeZlib();
    return (z && typeof z.gunzipSync === 'function') ? z.gunzipSync(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength)) : Buffer.from(u8);
  }
  function shouldCompressScenarioDetail(sc, detJson, gzPath) {
    if (sc && Array.isArray(sc.docTexts) && sc.docTexts.length > 0) return true;
    if (typeof detJson === 'string' && detJson.length >= 24576) return true;
    if (gzPath && IS_ELECTRON && fs && fs.existsSync && fs.existsSync(gzPath)) return true;
    return false;
  }
  async function writeFileAtomicAsync(filePath, content) {
    if (!IS_ELECTRON || !fs || !filePath) return;
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const tmpFile = filePath + '.tmp.' + Date.now() + '.' + Math.random().toString(36).slice(2, 6);
    const isStr = typeof content === 'string';
    try {
      if (isStr) await fs.promises.writeFile(tmpFile, content, 'utf8');
      else await fs.promises.writeFile(tmpFile, content);
      try {
        await fs.promises.rename(tmpFile, filePath);
      } catch (_renErr) {
        if (isStr) await fs.promises.writeFile(filePath, content, 'utf8');
        else await fs.promises.writeFile(filePath, content);
        try { await fs.promises.unlink(tmpFile); } catch (_) { }
      }
    } catch (e) {
      try { await fs.promises.unlink(tmpFile); } catch (_) { }
      throw e;
    }
  }
  function writeFileAtomicSync(filePath, content) {
    if (!IS_ELECTRON || !fs || !filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpFile = filePath + '.tmp.' + Date.now() + '.' + Math.random().toString(36).slice(2, 6);
    const isStr = typeof content === 'string';
    try {
      if (isStr) fs.writeFileSync(tmpFile, content, 'utf8');
      else fs.writeFileSync(tmpFile, content);
      try {
        fs.renameSync(tmpFile, filePath);
      } catch (_renErr) {
        if (isStr) fs.writeFileSync(filePath, content, 'utf8');
        else fs.writeFileSync(filePath, content);
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) { }
      }
    } catch (e) {
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) { }
      throw e;
    }
  }
  async function writeScenarioDetailFileAsync(scId, detJson, sc) {
    const fp = scenarioDetailFilePath(scId);
    const gzFp = scenarioDetailGzipFilePath(scId);
    if (!fp || !gzFp) return;
    if (shouldCompressScenarioDetail(sc, detJson, gzFp)) {
      const gzBytes = await diskGzipAsync(detJson);
      await writeFileAtomicAsync(gzFp, gzBytes);
      try { if (fs.existsSync(fp)) await fs.promises.unlink(fp); } catch (_) { }
    } else {
      await writeFileAtomicAsync(fp, detJson);
      try { if (fs.existsSync(gzFp)) await fs.promises.unlink(gzFp); } catch (_) { }
    }
  }
  function writeScenarioDetailFileSync(scId, detJson, sc) {
    const fp = scenarioDetailFilePath(scId);
    const gzFp = scenarioDetailGzipFilePath(scId);
    if (!fp || !gzFp) return;
    if (shouldCompressScenarioDetail(sc, detJson, gzFp)) {
      const gzBytes = diskGzipSync(detJson);
      writeFileAtomicSync(gzFp, gzBytes);
      try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (_) { }
    } else {
      writeFileAtomicSync(fp, detJson);
      try { if (fs.existsSync(gzFp)) fs.unlinkSync(gzFp); } catch (_) { }
    }
  }
  async function deleteScenarioDetailFilesAsync(scId) {
    const fp = scenarioDetailFilePath(scId);
    const gzFp = scenarioDetailGzipFilePath(scId);
    for (const p of [gzFp, fp]) {
      if (!p) continue;
      try { await fs.promises.unlink(p); } catch (e) { if (e && e.code !== 'ENOENT') logSoft('delDiskScAsync', e); }
    }
  }
  function deleteScenarioDetailFilesSync(scId) {
    const fp = scenarioDetailFilePath(scId);
    const gzFp = scenarioDetailGzipFilePath(scId);
    for (const p of [gzFp, fp]) {
      if (!p) continue;
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) { logSoft('delDiskScSync', e); }
    }
  }
  async function readScenarioDetailDiskRawAsync(scId) {
    const sid = String(scId || '');
    if (!sid || !IS_ELECTRON || !fs || !DATA_ROOT) return null;
    const gzFp = scenarioDetailGzipFilePath(sid);
    const fp = scenarioDetailFilePath(sid);
    if (gzFp && fs.existsSync(gzFp)) {
      try {
        const rawBuf = await fs.promises.readFile(gzFp);
        const dec = await diskGunzipAsync(rawBuf);
        return new TextDecoder('utf-8').decode(dec);
      } catch (e) { logSoft('readScenarioDetailDiskGzAsync', e); }
    }
    if (fp && fs.existsSync(fp)) {
      try {
        return await fs.promises.readFile(fp, 'utf8');
      } catch (e) { logSoft('readScenarioDetailDiskAsync', e); }
    }
    return null;
  }
  function readScenarioDetailSync(scId) {
    const sid = String(scId || '');
    if (!sid) return null;
    if (IS_ELECTRON && fs && DATA_ROOT) {
      const gzFp = scenarioDetailGzipFilePath(sid);
      const fp = scenarioDetailFilePath(sid);
      try {
        if (gzFp && fs.existsSync(gzFp)) {
          const rawBuf = fs.readFileSync(gzFp);
          const raw = diskGunzipSync(rawBuf).toString('utf8');
          return raw ? JSON.parse(raw) : null;
        }
      } catch (e) { logSoft('readScenarioDetailGzSync', e); }
      try {
        if (fp && fs.existsSync(fp)) {
          const raw = fs.readFileSync(fp, 'utf8');
          return raw ? JSON.parse(raw) : null;
        }
      } catch (e) { logSoft('readScenarioDetailSync', e); }
    }
    return null;
  }
  async function readScenarioDetailRawAsync(scId) {
    const sid = String(scId || '');
    if (!sid) return null;
    if (IS_ELECTRON && fs && DATA_ROOT) {
      const diskRaw = await readScenarioDetailDiskRawAsync(sid);
      if (diskRaw != null) return diskRaw;
    }
    try {
      const raw = await idbGet('scenario_details', sid);
      if (raw != null) return typeof raw === 'string' ? raw : JSON.stringify(raw);
    } catch (e) { logSoft('readScenarioDetailIdbAsync', e); }
    return null;
  }
  async function readScenarioDetailAsync(scId) {
    const raw = await readScenarioDetailRawAsync(scId);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { logSoft('readScenarioDetailAsync.parse', e); return null; }
  }

  const _hydrateInFlight = new Map();
  let _syncDetailCache = null;
  let _syncDetailCacheAt = 0;

  async function warmSyncDetailCache() {
    if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return;
    const unhydrated = appState.scenarios.filter(sc => sc && sc.id != null && sc._detailHydrated === false);
    if (!unhydrated.length) {
      _syncDetailCache = null;
      _syncDetailCacheAt = 0;
      return;
    }
    const cache = new Map();
    if (IS_ELECTRON && fs && DATA_ROOT) {
      const CONC = 16;
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(CONC, unhydrated.length) }, async () => {
        while (idx < unhydrated.length) {
          const sc = unhydrated[idx++];
          const sid = String(sc.id);
          const det = await readScenarioDetailAsync(sid);
          if (det) cache.set(sid, det);
        }
      }));
    } else {
      try {
        const allRaw = await idbGetAllScenarioDetailsMap();
        for (let i = 0; i < unhydrated.length; i++) {
          const sid = String(unhydrated[i].id);
          const raw = allRaw.get(sid);
          if (raw) {
            try { cache.set(sid, typeof raw === 'string' ? JSON.parse(raw) : raw); } catch (_) { }
          }
        }
      } catch (e) { logSoft('warmSyncDetailCache.idb', e); }
    }
    _syncDetailCache = cache;
    _syncDetailCacheAt = Date.now();
  }
  window.warmSyncDetailCache = warmSyncDetailCache;

  function getCachedOrSyncDetail(scId) {
    const sid = String(scId || '');
    if (!sid) return null;
    if (_syncDetailCache && (Date.now() - _syncDetailCacheAt < 30000) && _syncDetailCache.has(sid)) {
      return _syncDetailCache.get(sid);
    }
    return readScenarioDetailSync(sid);
  }

  function ensureScenarioHydratedSync(scenarioId) {
    if (scenarioId == null || scenarioId === '' || typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return null;
    const sid = String(scenarioId);
    const sc = appState.scenarios.find(s => s && String(s.id) === sid);
    if (!sc) return null;
    if (sc._detailHydrated !== false) return sc;
    const det = getCachedOrSyncDetail(sid);
    if (det) {
      if (typeof applyScenarioDetail === 'function') applyScenarioDetail(sc, det);
      else { Object.assign(sc, det); sc._detailHydrated = true; }
      if (typeof cleanScenarioBlobUrls === 'function') cleanScenarioBlobUrls(sc, { forceClear: true });
      if (typeof replaceRefs === 'function') replaceRefs(sc);
      if (typeof requestRefsIn === 'function') requestRefsIn(sc);
      if (typeof computeScenarioUsedAssetIds === 'function') {
        sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
      }
      if (typeof scSigs !== 'undefined' && typeof sigOf === 'function') scSigs.set(sc.id, sigOf(sc));
      if (typeof window !== 'undefined' && typeof window.__onHistoryScenarioHydrated === 'function') {
        try { window.__onHistoryScenarioHydrated(sid); } catch (_) { }
      }
      return sc;
    }
    if (IS_ELECTRON && fs && DATA_ROOT) {
      // Electron版で個別ファイルが存在しない場合は新規・空詳細としてハイドレート完了扱い
      if (typeof applyScenarioDetail === 'function') applyScenarioDetail(sc, {});
      else sc._detailHydrated = true;
      if (typeof computeScenarioUsedAssetIds === 'function') {
        sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
      }
      if (typeof scSigs !== 'undefined' && typeof sigOf === 'function') scSigs.set(sc.id, sigOf(sc));
      if (typeof window !== 'undefined' && typeof window.__onHistoryScenarioHydrated === 'function') {
        try { window.__onHistoryScenarioHydrated(sid); } catch (_) { }
      }
      return sc;
    }
    // Web版（IDB非同期）はバックグラウンドで復元を開始し、未ロード保護(_detailHydrated=false)は維持する
    void ensureScenarioHydrated(sid);
    return sc;
  }

  async function ensureScenarioHydrated(scenarioId) {
    if (scenarioId == null || scenarioId === '' || typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return null;
    const sid = String(scenarioId);
    const sc = appState.scenarios.find(s => s && String(s.id) === sid);
    if (!sc) return null;
    if (sc._detailHydrated !== false) return sc;
    if (_hydrateInFlight.has(sid)) return await _hydrateInFlight.get(sid);
    const p = (async () => {
      try {
        const det = await readScenarioDetailAsync(sid);
        if (sc._detailHydrated !== false) return sc;
        if (typeof applyScenarioDetail === 'function') applyScenarioDetail(sc, det || {});
        else { if (det) Object.assign(sc, det); sc._detailHydrated = true; }
        if (typeof cleanScenarioBlobUrls === 'function') cleanScenarioBlobUrls(sc, { forceClear: true });
        if (typeof hydrateRefs === 'function') {
          try { await hydrateRefs(sc); } catch (e) { logSoft('hydrateRefs.scenario', e); }
        } else if (typeof replaceRefs === 'function') {
          replaceRefs(sc);
        }
        if (typeof computeScenarioUsedAssetIds === 'function') {
          sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
        }
        if (typeof scSigs !== 'undefined' && typeof sigOf === 'function') scSigs.set(sc.id, sigOf(sc));
        if (typeof window !== 'undefined' && typeof window.__onHistoryScenarioHydrated === 'function') {
          try { window.__onHistoryScenarioHydrated(sid); } catch (_) { }
        }
        return sc;
      } finally {
        _hydrateInFlight.delete(sid);
      }
    })();
    _hydrateInFlight.set(sid, p);
    return await p;
  }

  async function ensureScenariosHydratedBatch(scenarioIds, opts) {
    if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return [];
    const o = opts || {};
    const chunkSize = Math.max(1, Number(o.chunkSize) || 20);
    const concurrency = Math.max(1, Number(o.concurrency) || 8);
    const scMap = new Map();
    for (let i = 0; i < appState.scenarios.length; i++) {
      const s = appState.scenarios[i];
      if (s && s.id != null) scMap.set(String(s.id), s);
    }
    const rawIds = Array.isArray(scenarioIds) ? scenarioIds : [...scMap.keys()];
    const needIds = [];
    const seen = new Set();
    for (let i = 0; i < rawIds.length; i++) {
      const sid = String(rawIds[i] || '');
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);
      const sc = scMap.get(sid);
      if (sc && sc._detailHydrated === false) needIds.push(sid);
    }
    const hydratedNow = [];
    if (!needIds.length) return hydratedNow;
    for (let start = 0; start < needIds.length; start += chunkSize) {
      const chunk = needIds.slice(start, start + chunkSize);
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(concurrency, chunk.length) }, async () => {
        while (idx < chunk.length) {
          const sid = chunk[idx++];
          const sc = await ensureScenarioHydrated(sid);
          if (sc && sc._detailHydrated !== false) hydratedNow.push(sid);
        }
      }));
      if (typeof o.onProgress === 'function') {
        try { o.onProgress(Math.min(needIds.length, start + chunk.length), needIds.length); } catch (_) { }
      }
      if (start + chunkSize < needIds.length) {
        await new Promise(r => setTimeout(r, 0));
      }
    }
    return hydratedNow;
  }

  function releaseScenarioDetails(ids, opts) {
    if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios) || typeof SCENARIO_DETAIL_KEYS === 'undefined') return 0;
    const o = opts || {};
    const allowSavedDirty = !!o.allowSavedDirty;
    const openIds = new Set();
    if (typeof currentScenarioId !== 'undefined' && currentScenarioId) openIds.add(String(currentScenarioId));
    if (typeof window !== 'undefined') {
      if (window.CCF && CCF.S && CCF.S.key && CCF.S.key !== '_default') openIds.add(String(CCF.S.key));
      if (window.__openScenarioDetailId) openIds.add(String(window.__openScenarioDetailId));
    }
    const scMap = new Map();
    for (let i = 0; i < appState.scenarios.length; i++) {
      const s = appState.scenarios[i];
      if (s && s.id != null) scMap.set(String(s.id), s);
    }
    const idList = Array.isArray(ids) || (ids instanceof Set) ? [...ids] : [...scMap.keys()];
    let released = 0;
    for (let i = 0; i < idList.length; i++) {
      const sid = String(idList[i] || '');
      if (!sid || openIds.has(sid)) continue;
      if (pendingIdbDirtyIds.has(sid) || pendingDiskDirtyIds.has(sid)) continue;
      if (!allowSavedDirty && dirtyScenarioIds.has(sid)) continue;
      const sc = scMap.get(sid);
      if (!sc || sc._detailHydrated === false) continue;
      if (typeof computeScenarioUsedAssetIds === 'function') {
        sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
      }
      for (let k = 0; k < SCENARIO_DETAIL_KEYS.length; k++) {
        delete sc[SCENARIO_DETAIL_KEYS[k]];
      }
      sc._detailHydrated = false;
      if (typeof scSigs !== 'undefined' && typeof sigOf === 'function') scSigs.set(sc.id, sigOf(sc));
      if (typeof window !== 'undefined' && typeof window.__onHistoryScenarioHydrated === 'function') {
        try { window.__onHistoryScenarioHydrated(sid); } catch (_) { }
      }
      released++;
    }
    return released;
  }

  window.ensureScenarioHydrated = ensureScenarioHydrated;
  window.ensureScenarioHydratedSync = ensureScenarioHydratedSync;
  window.ensureScenariosHydratedBatch = ensureScenariosHydratedBatch;
  window.releaseScenarioDetails = releaseScenarioDetails;

  async function buildFullExportState(opts) {
    const o = opts || {};
    if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(appState);
    const srcScs = Array.isArray(appState.scenarios) ? appState.scenarios : [];
    const needIds = [];
    for (let i = 0; i < srcScs.length; i++) {
      const sc = srcScs[i];
      if (sc && sc.id != null && sc._detailHydrated === false) needIds.push(String(sc.id));
    }
    const detailMap = new Map();
    if (needIds.length) {
      if (IS_ELECTRON && fs && DATA_ROOT) {
        const CONC = 16;
        let idx = 0;
        await Promise.all(Array.from({ length: Math.min(CONC, needIds.length) }, async () => {
          while (idx < needIds.length) {
            const sid = needIds[idx++];
            const det = await readScenarioDetailAsync(sid);
            if (det) detailMap.set(sid, det);
          }
        }));
      } else {
        try {
          const allRaw = await idbGetAllScenarioDetailsMap();
          for (let i = 0; i < needIds.length; i++) {
            const sid = needIds[i];
            const raw = allRaw.get(sid);
            if (raw) {
              try { detailMap.set(sid, typeof raw === 'string' ? JSON.parse(raw) : raw); } catch (_) { }
            }
          }
        } catch (e) { logSoft('buildFullExportState.idb', e); }
      }
    }
    const fullScenarios = srcScs.map(sc => {
      if (!sc || typeof sc !== 'object') return sc;
      const base = {};
      const keys = Object.keys(sc);
      for (let i = 0; i < keys.length; i++) {
        if (keys[i] !== '_detailHydrated') base[keys[i]] = sc[keys[i]];
      }
      if (sc._detailHydrated === false && sc.id != null) {
        const det = detailMap.get(String(sc.id));
        if (det && typeof det === 'object') {
          const dKeys = typeof SCENARIO_DETAIL_KEYS !== 'undefined' ? SCENARIO_DETAIL_KEYS : Object.keys(det);
          for (let i = 0; i < dKeys.length; i++) {
            const dk = dKeys[i];
            if (Object.prototype.hasOwnProperty.call(det, dk) && det[dk] !== undefined) {
              base[dk] = det[dk];
            }
          }
        }
      }
      return base;
    });
    const out = Object.assign({}, appState, { scenarios: fullScenarios });
    if (o.forDisk) {
      const ul = filterUnlinkedRoomsForDisk(out);
      if (ul && ul.changed) out.unlinkedCcfRooms = ul.value;
    }
    return out;
  }
  window.buildFullExportState = buildFullExportState;

  window.collectUnhydratedImageHashes = async function (usedSet) {
    if (!usedSet || typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return true;
    const unhydrated = appState.scenarios.filter(sc => sc && sc.id != null && sc._detailHydrated === false);
    if (!unhydrated.length) return true;
    const scanStr = raw => {
      if (!raw || typeof raw !== 'string') return;
      if (raw.indexOf('@img:') === -1) return;
      for (const m of raw.matchAll(/@img:([a-z0-9]+)/g)) usedSet.add(m[1]);
    };
    try {
      if (IS_ELECTRON && fs && DATA_ROOT) {
        const CONC = 16;
        let idx = 0;
        let readFailed = false;
        await Promise.all(Array.from({ length: Math.min(CONC, unhydrated.length) }, async () => {
          while (idx < unhydrated.length) {
            const sid = String(unhydrated[idx++].id);
            const fp = scenarioDetailFilePath(sid);
            const gzFp = scenarioDetailGzipFilePath(sid);
            try {
              if ((gzFp && fs.existsSync(gzFp)) || (fp && fs.existsSync(fp))) {
                const raw = await readScenarioDetailDiskRawAsync(sid);
                if (raw != null) scanStr(raw);
                else readFailed = true;
              }
            } catch (e) {
              logSoft('collectUnhydratedImageHashes.disk', e);
              readFailed = true;
            }
          }
        }));
        return !readFailed;
      } else {
        const allRaw = await idbGetAllScenarioDetailsMap();
        for (let i = 0; i < unhydrated.length; i++) {
          const raw = allRaw.get(String(unhydrated[i].id));
          if (typeof raw === 'string') scanStr(raw);
          else if (raw) scanStr(JSON.stringify(raw));
        }
        return true;
      }
    } catch (e) {
      logSoft('collectUnhydratedImageHashes', e);
      return false;
    }
  };

  async function replaceSplitStorageFromFullState(fullState, opts) {
    if (!fullState || typeof fullState !== 'object') return;
    const o = opts || {};
    const scenarios = Array.isArray(fullState.scenarios) ? fullState.scenarios : [];
    const newIdSet = new Set();
    const idbPuts = [];
    const diskWrites = [];
    for (let i = 0; i < scenarios.length; i++) {
      const sc = scenarios[i];
      if (!sc || sc.id == null) continue;
      const sid = String(sc.id);
      newIdSet.add(sid);
      const detJson = typeof serializeScenarioDetail === 'function'
        ? serializeScenarioDetail(sc, { forDisk: IS_ELECTRON })
        : JSON.stringify(typeof extractScenarioDetail === 'function' ? extractScenarioDetail(sc) : sc);
      idbPuts.push({ id: sid, json: detJson });
      if (IS_ELECTRON && fs && DATA_ROOT) diskWrites.push({ id: sid, json: detJson, sc });
    }
    // 消滅した旧シナリオIDの個別レコード／ファイルを削除
    let oldIdbKeys = [];
    try { oldIdbKeys = await idbKeys('scenario_details'); } catch (_) { }
    const idbDeletes = oldIdbKeys.filter(k => !newIdSet.has(String(k)));
    if (idbPuts.length || idbDeletes.length) {
      await idbBatchScenarioDetails(idbPuts, idbDeletes);
    }
    const indexJsonIdb = typeof serializeIndexState === 'function'
      ? serializeIndexState(fullState, { forDisk: false })
      : serializeState(fullState);
    await idbPut('kv', INDEX_STATE_KV_KEY, indexJsonIdb);
    await idbPut('kv', SPLIT_MIGRATED_KV_KEY, { version: 2, migratedAt: Date.now() });

    if (IS_ELECTRON && fs && DATA_ROOT) {
      const scDir = path.join(DATA_ROOT, SCENARIOS_SUBDIR);
      await fs.promises.mkdir(scDir, { recursive: true });
      const CONC = 12;
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(CONC, diskWrites.length) }, async () => {
        while (idx < diskWrites.length) {
          const item = diskWrites[idx++];
          await writeScenarioDetailFileAsync(item.id, item.json, item.sc);
        }
      }));
      // 旧個別ファイルの掃除（.json / .json.gz 両対応）
      try {
        const files = await fs.promises.readdir(scDir);
        const keepSafeIds = new Set([...newIdSet].map(id => String(id).replace(/[^A-Za-z0-9._-]/g, '_')));
        for (const fn of files) {
          const m = fn.match(/^(.+)\.json(?:\.gz)?$/i);
          if (m && !keepSafeIds.has(m[1])) {
            try { await fs.promises.unlink(path.join(scDir, fn)); } catch (_) { }
          }
        }
      } catch (e) { logSoft('replaceSplit.cleanDisk', e); }
      const indexJsonDisk = typeof serializeIndexState === 'function'
        ? serializeIndexState(fullState, { forDisk: true })
        : serializeStateForDisk(fullState);
      await writeFileAtomicAsync(path.join(DATA_ROOT, INDEX_STATE_FILENAME), indexJsonDisk);
    }
    if (!o.keepDirty) {
      dirtyScenarioIds.clear();
      deletedScenarioIds.clear();
      pendingIdbDirtyIds.clear();
      pendingIdbDeletedIds.clear();
      pendingDiskDirtyIds.clear();
      pendingDiskDeletedIds.clear();
      dirtyGlobalMeta = false;
    }
  }
  window.replaceSplitStorageFromFullState = replaceSplitStorageFromFullState;

  let localSaveWarned = false;
  let saveStateTimer = null;
  let scJsonCache = null;   // シナリオ部分のシリアライズ結果。設定だけの変更(saveState(true))では再計算しない（通常のsaveState()は必ず破棄）
  let lastSerializedStateJson = null;
  let lastSerializedStateDirty = true;
  let pendingSkipCloud = false;
  let pendingSkipDetailEdited = false;
  let suppressDetailEditedCount = 0;
  window.beginSuppressDetailEdited = function () { suppressDetailEditedCount++; };
  window.endSuppressDetailEdited = function () { suppressDetailEditedCount = Math.max(0, suppressDetailEditedCount - 1); };
  let saveBatchDepth = 0;
  let saveBatchRequested = false;
  let saveBatchSettingsOnly = true;
  let saveBatchSkipCloud = true;
  let saveBatchSkipDetailEdited = true;
  let saveBatchRefreshNeeded = false;
  function saveState(settingsOnly, opts) {
    if (settingsOnly) markGlobalMetaDirty();
    else scJsonCache = null;
    if (opts && opts.scenarioId) markScenarioDirty(opts.scenarioId);
    lastSerializedStateDirty = true;
    lastSerializedStateJson = null;
    if (saveBatchDepth > 0) {
      saveBatchRequested = true;
      if (!settingsOnly) saveBatchSettingsOnly = false;
      if (!(opts && opts.skipCloud)) saveBatchSkipCloud = false;
      const skipDetail = !!(opts && opts.skipDetailEdited) || suppressDetailEditedCount > 0;
      if (!settingsOnly && !skipDetail) saveBatchSkipDetailEdited = false;
      if (!settingsOnly) saveBatchRefreshNeeded = true;
      return;
    }
    if (!(opts && opts.skipCloud)) pendingSkipCloud = false;
    else if (!saveStateTimer) pendingSkipCloud = true;
    const skipDetail = !!(opts && opts.skipDetailEdited) || suppressDetailEditedCount > 0;
    if (!settingsOnly && !skipDetail) pendingSkipDetailEdited = false;
    else if (skipDetail) pendingSkipDetailEdited = true;
    clearTimeout(saveStateTimer);
    saveStateTimer = setTimeout(() => { saveStateTimer = null; const sc = pendingSkipCloud; const sd = pendingSkipDetailEdited; pendingSkipCloud = false; pendingSkipDetailEdited = false; saveStateNow({ skipCloud: sc, skipDetailEdited: sd }); }, 300);
    scheduleDiskAutosave(4000);
    if (!settingsOnly && !(opts && opts.skipCloud) && typeof window.scheduleAutoDocTextExtraction === 'function') {
      window.scheduleAutoDocTextExtraction();
    }
  }
  async function runInSaveBatch(fn, opts) {
    const o = opts || {};
    saveBatchDepth++;
    if (saveBatchDepth === 1) {
      saveBatchRequested = false;
      saveBatchSettingsOnly = true;
      saveBatchSkipCloud = true;
      saveBatchSkipDetailEdited = true;
      saveBatchRefreshNeeded = false;
    }
    if (o.skipDetailEdited) suppressDetailEditedCount++;
    try {
      return await fn();
    } finally {
      if (o.skipDetailEdited) suppressDetailEditedCount = Math.max(0, suppressDetailEditedCount - 1);
      saveBatchDepth = Math.max(0, saveBatchDepth - 1);
      if (saveBatchDepth === 0) {
        const shouldSave = saveBatchRequested || pendingIdbDirtyIds.size > 0 || pendingIdbDeletedIds.size > 0 || pendingDiskDirtyIds.size > 0 || pendingDiskDeletedIds.size > 0 || dirtyGlobalMeta;
        const skipCloud = !!(o.skipCloud || (saveBatchRequested && saveBatchSkipCloud));
        const skipDetailEdited = !!(o.skipDetailEdited || (saveBatchRequested && saveBatchSkipDetailEdited) || suppressDetailEditedCount > 0);
        const needRefresh = saveBatchRefreshNeeded || !!o.forceRefresh;
        const wasSettingsOnly = saveBatchRequested && saveBatchSettingsOnly && !pendingIdbDirtyIds.size && !pendingIdbDeletedIds.size && !pendingDiskDirtyIds.size && !pendingDiskDeletedIds.size;
        saveBatchRequested = false;
        saveBatchSettingsOnly = true;
        saveBatchSkipCloud = true;
        saveBatchSkipDetailEdited = true;
        saveBatchRefreshNeeded = false;
        if (shouldSave) {
          clearTimeout(saveStateTimer);
          saveStateTimer = null;
          pendingSkipCloud = false;
          pendingSkipDetailEdited = false;
          saveStateNow({ skipCloud, skipDetailEdited });
          if (IS_ELECTRON && fs && DATA_ROOT) {
            try { await saveDiskAutosaveNow(false); } catch (e) { logSoft('runInSaveBatch.diskSave', e); }
          } else {
            try { await persistChain; } catch (e) { logSoft('runInSaveBatch.idbSave', e); }
          }
          if (!wasSettingsOnly && !skipCloud && typeof window.scheduleAutoDocTextExtraction === 'function') {
            window.scheduleAutoDocTextExtraction();
          }
        }
        if (needRefresh && !o.skipRefresh) {
          try {
            if (typeof window.resetDBViewCache === 'function') window.resetDBViewCache();
            if (typeof populateScenarioDBSelect === 'function') populateScenarioDBSelect();
            if (typeof renderDBView === 'function') renderDBView(true);
            if (typeof renderSidebarTags === 'function') renderSidebarTags();
            if (typeof renderGalleryAll === 'function') renderGalleryAll();
            if (typeof renderHistoryTable === 'function') renderHistoryTable();
            if (window.CCF && CCF.assets && typeof CCF.assets.invalidateUsage === 'function') CCF.assets.invalidateUsage();
            if (window.CCF && CCF.S && CCF.S.ready) {
              try { CCF.buildProjectSelect(); } catch (_) { }
              if (CCF.library) try { CCF.library.render(); } catch (_) { }
            }
          } catch (e) { logSoft('runInSaveBatch.refresh', e); }
        }
      }
    }
  }
  window.runInSaveBatch = runInSaveBatch;
  window.isInSaveBatch = () => saveBatchDepth > 0;
  let _suppressDiskSaveOnUnload = false;
  window.addEventListener('pagehide', () => {
    if (_suppressDiskSaveOnUnload) return;
    if (saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = null; const sc = pendingSkipCloud; const sd = pendingSkipDetailEdited; pendingSkipCloud = false; pendingSkipDetailEdited = false; saveStateNow({ skipCloud: sc, skipDetailEdited: sd }); }
    saveDiskAutosaveNow(false, { sync: true });
  });
  window.addEventListener('beforeunload', () => { if (_suppressDiskSaveOnUnload) return; saveDiskAutosaveNow(false, { sync: true }); });

  // ===== ローカル自動保存（2層O(1)保存 ＋ 非同期3世代ローテーションバックアップ） =====
  function filterUnlinkedRoomsForDisk(o) {
    if (!o || typeof o !== 'object' || !o.unlinkedCcfRooms || typeof o.unlinkedCcfRooms !== 'object') {
      return { changed: false, value: o && o.unlinkedCcfRooms };
    }
    const validIds = new Set(
      (Array.isArray(o.scenarios) ? o.scenarios : [])
        .map(sc => (sc && sc.id != null) ? String(sc.id) : '')
        .filter(Boolean)
    );
    if (Array.isArray(o.unlinkedCcfRooms)) {
      const isEdited = typeof window.isProjectActuallyEdited === 'function' ? window.isProjectActuallyEdited : null;
      const nextArr = o.unlinkedCcfRooms.filter(r => {
        if (!r || typeof r !== 'object') return false;
        const rSid = r.scenarioId != null ? String(r.scenarioId) : (r.scId != null ? String(r.scId) : '');
        if (rSid && !validIds.has(rSid)) return false;
        return isEdited ? isEdited(r) : true;
      });
      return { changed: nextArr.length !== o.unlinkedCcfRooms.length, value: nextArr };
    }
    let changed = false;
    const nextObj = {};
    for (const k of Object.keys(o.unlinkedCcfRooms)) {
      if (validIds.has(String(k))) nextObj[k] = o.unlinkedCcfRooms[k];
      else changed = true;
    }
    return { changed, value: changed ? nextObj : o.unlinkedCcfRooms };
  }
  function serializeStateForDisk(src, opts) {
    const o = opts || {};
    const excludeDocTexts = !!o.excludeDocTexts;
    const toRef = typeof urlToRef === 'function' ? urlToRef : (typeof window !== 'undefined' && typeof window.urlToRef === 'function' ? window.urlToRef : null);
    const ul = filterUnlinkedRoomsForDisk(src);
    const target = ul.changed ? Object.assign({}, src, { unlinkedCcfRooms: ul.value }) : src;
    return JSON.stringify(target, (k, v) => {
      if (k === '_detailHydrated') return undefined;
      if (excludeDocTexts && k === 'docTexts') return undefined;
      if (typeof v !== 'string') return v;
      if (v.startsWith('data:image/') && v.length >= 5000) {
        const ref = toRef ? toRef(v) : '';
        return (typeof ref === 'string' && ref.startsWith('@img:')) ? ref : '';
      }
      if (toRef && k !== 'botAvatarData') return toRef(v);
      return v;
    });
  }
  function buildFullAppStateJsonSync(opts) {
    if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(appState);
    const srcScs = Array.isArray(appState.scenarios) ? appState.scenarios : [];
    const hasUnhydrated = srcScs.some(sc => sc && sc._detailHydrated === false);
    if (!hasUnhydrated) {
      return serializeStateForDisk(appState, opts);
    }
    const mergedScs = srcScs.map(sc => {
      if (!sc || typeof sc !== 'object' || sc._detailHydrated !== false) return sc;
      const det = getCachedOrSyncDetail(sc.id);
      if (!det || typeof det !== 'object') return sc;
      return Object.assign({}, sc, det);
    });
    return serializeStateForDisk(Object.assign({}, appState, { scenarios: mergedScs }), opts);
  }
  async function buildFullAppStateJson(opts) {
    const fullState = await buildFullExportState({ forDisk: true });
    const json = serializeStateForDisk(fullState, opts);
    await persistChain;
    return json;
  }
  function cleanupLegacyUncompressedDiskBackupsSync() {
    if (!IS_ELECTRON || !fs || !DATA_ROOT) return;
    const gz1 = path.join(DATA_ROOT, 'backup_1.json.gz');
    try {
      if (!fs.existsSync(gz1) || fs.statSync(gz1).size <= 0) return;
    } catch (_) { return; }
    for (let i = 1; i <= 3; i++) {
      const legacyPath = path.join(DATA_ROOT, `backup_${i}.json`);
      try { if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath); } catch (e) { logSoft(`delLegacyBkSync_${i}`, e); }
    }
  }
  async function cleanupLegacyUncompressedDiskBackupsAsync() {
    if (!IS_ELECTRON || !fs || !DATA_ROOT || !fs.promises) return;
    const gz1 = path.join(DATA_ROOT, 'backup_1.json.gz');
    try {
      const st = await fs.promises.stat(gz1);
      if (!st || !st.isFile() || st.size <= 0) return;
    } catch (_) { return; }
    for (let i = 1; i <= 3; i++) {
      const legacyPath = path.join(DATA_ROOT, `backup_${i}.json`);
      try { await fs.promises.unlink(legacyPath); } catch (e) { if (e && e.code !== 'ENOENT') logSoft(`delLegacyBkAsync_${i}`, e); }
    }
  }
  let lastRotationTime = 0;
  let backupRotationInFlight = false;
  function rotateDiskBackupsSync(force) {
    if (!IS_ELECTRON || !fs || !DATA_ROOT) return;
    try {
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      const now = Date.now();
      if (!force && (now - lastRotationTime < 600000)) return;
      lastRotationTime = now;
      const b1 = path.join(DATA_ROOT, 'backup_1.json.gz'), b2 = path.join(DATA_ROOT, 'backup_2.json.gz'), b3 = path.join(DATA_ROOT, 'backup_3.json.gz');
      if (fs.existsSync(b2)) { try { fs.copyFileSync(b2, b3); } catch (e) { logSoft('rot b3', e); } }
      if (fs.existsSync(b1)) { try { fs.copyFileSync(b1, b2); } catch (e) { logSoft('rot b2', e); } }
      const json = buildFullAppStateJsonSync({ excludeDocTexts: true });
      const gzBytes = diskGzipSync(json);
      writeFileAtomicSync(b1, gzBytes);
      cleanupLegacyUncompressedDiskBackupsSync();
      diskChangesSinceBackup = false;
    } catch (e) { logSoft('rotateDiskBackupsSync', e); }
  }
  async function rotateDiskBackups(force, opts) {
    if (!IS_ELECTRON || !fs || !DATA_ROOT) return;
    if ((opts && opts.sync) || !fs.promises) {
      rotateDiskBackupsSync(force);
      return;
    }
    if (backupRotationInFlight) return;
    const now = Date.now();
    if (!force && (now - lastRotationTime < 600000)) return;
    backupRotationInFlight = true;
    try {
      await fs.promises.mkdir(DATA_ROOT, { recursive: true });
      const json = await buildFullAppStateJson({ excludeDocTexts: true });
      const gzBytes = await diskGzipAsync(json);
      lastRotationTime = Date.now();
      const b1 = path.join(DATA_ROOT, 'backup_1.json.gz'), b2 = path.join(DATA_ROOT, 'backup_2.json.gz'), b3 = path.join(DATA_ROOT, 'backup_3.json.gz');
      try { await fs.promises.access(b2); await fs.promises.copyFile(b2, b3); } catch (e) { if (e && e.code !== 'ENOENT') logSoft('rot b3', e); }
      try { await fs.promises.access(b1); await fs.promises.copyFile(b1, b2); } catch (e) { if (e && e.code !== 'ENOENT') logSoft('rot b2', e); }
      await writeFileAtomicAsync(b1, gzBytes);
      await cleanupLegacyUncompressedDiskBackupsAsync();
      diskChangesSinceBackup = false;
    } catch (e) { logSoft('rotateDiskBackups', e); }
    finally { backupRotationInFlight = false; }
  }
  let diskAutosaveTimer = null;
  let diskAutosaveInFlight = false;
  let diskAutosavePending = null;
  function scheduleDiskAutosave(delayMs = 4000) {
    clearTimeout(diskAutosaveTimer);
    diskAutosaveTimer = setTimeout(() => { diskAutosaveTimer = null; void saveDiskAutosaveNow(); }, delayMs);
  }
  function saveDiskAutosaveSyncFallback(forceOverwriteAll) {
    if (!IS_ELECTRON || !fs || !DATA_ROOT) return;
    try {
      if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(appState);
      if (typeof stampScenarios === 'function') stampScenarios({ skipDetailEdited: true });
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      const scById = new Map((Array.isArray(appState.scenarios) ? appState.scenarios : []).filter(s => s && s.id != null).map(s => [String(s.id), s]));
      const idsToWrite = new Set(pendingDiskDirtyIds);
      if (forceOverwriteAll === true) {
        scById.forEach((sc, sid) => { if (sc._detailHydrated === true) idsToWrite.add(sid); });
      }
      idsToWrite.forEach(sid => {
        const sc = scById.get(sid);
        // 未ロード(_detailHydrated === false)の個別ファイルは絶対に上書きしない
        if (!sc || sc._detailHydrated !== true) return;
        const detJson = typeof serializeScenarioDetail === 'function' ? serializeScenarioDetail(sc, { forDisk: true }) : serializeStateForDisk(extractScenarioDetail(sc));
        writeScenarioDetailFileSync(sid, detJson, sc);
        pendingDiskDirtyIds.delete(sid);
      });
      [...pendingDiskDeletedIds].forEach(delId => {
        deleteScenarioDetailFilesSync(delId);
        pendingDiskDeletedIds.delete(delId);
      });
      const indexJson = typeof serializeIndexState === 'function' ? serializeIndexState(appState, { forDisk: true }) : serializeStateForDisk(appState);
      writeFileAtomicSync(path.join(DATA_ROOT, INDEX_STATE_FILENAME), indexJson);
      dirtyGlobalMeta = false;
      if (forceOverwriteAll === true) {
        const fullJson = buildFullAppStateJsonSync({ excludeDocTexts: true });
        const gzBytes = diskGzipSync(fullJson);
        lastRotationTime = Date.now();
        for (let i = 1; i <= 3; i++) {
          const bf = path.join(DATA_ROOT, `backup_${i}.json.gz`);
          try { writeFileAtomicSync(bf, gzBytes); } catch (e2) { logSoft(`forceRot b${i}`, e2); }
        }
        cleanupLegacyUncompressedDiskBackupsSync();
        diskChangesSinceBackup = false;
      }
    } catch (e) { console.error('[diskAutosave] 同期保存失敗', e); }
  }
  async function saveDiskAutosaveNow(forceOverwriteAll, opts) {
    if (_suppressDiskSaveOnUnload) return;
    if (diskAutosaveTimer) { clearTimeout(diskAutosaveTimer); diskAutosaveTimer = null; }
    if (!IS_ELECTRON || !fs || !DATA_ROOT) return;
    if ((opts && opts.sync) || !fs.promises) {
      saveDiskAutosaveSyncFallback(forceOverwriteAll);
      return;
    }
    if (diskAutosaveInFlight) {
      diskAutosavePending = !!(diskAutosavePending || forceOverwriteAll);
      return;
    }
    diskAutosaveInFlight = true;
    try {
      if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(appState);
      if (typeof stampScenarios === 'function') stampScenarios({ skipDetailEdited: true });
      await fs.promises.mkdir(DATA_ROOT, { recursive: true });
      const scById = new Map((Array.isArray(appState.scenarios) ? appState.scenarios : []).filter(s => s && s.id != null).map(s => [String(s.id), s]));
      const snapGens = new Map();
      const writeItems = [];
      const idsToWrite = new Set(pendingDiskDirtyIds);
      if (forceOverwriteAll === true) {
        scById.forEach((sc, sid) => { if (sc._detailHydrated === true) idsToWrite.add(sid); });
      }
      idsToWrite.forEach(sid => {
        const sc = scById.get(sid);
        // 最重要ガード：_detailHydrated === true のシナリオのみ個別ファイルへ書き出す
        if (!sc || sc._detailHydrated !== true) return;
        if (!scenarioDetailFilePath(sid)) return;
        snapGens.set(sid, scenarioDirtyGen.get(sid) || 0);
        const detJson = typeof serializeScenarioDetail === 'function' ? serializeScenarioDetail(sc, { forDisk: true }) : serializeStateForDisk(extractScenarioDetail(sc));
        writeItems.push({ sid, sc, json: detJson });
      });
      const delItems = [...pendingDiskDeletedIds];
      const indexJson = typeof serializeIndexState === 'function' ? serializeIndexState(appState, { forDisk: true }) : serializeStateForDisk(appState);
      await persistChain;

      const CONC = 8;
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(CONC, writeItems.length) }, async () => {
        while (idx < writeItems.length) {
          const item = writeItems[idx++];
          await writeScenarioDetailFileAsync(item.sid, item.json, item.sc);
          if ((scenarioDirtyGen.get(item.sid) || 0) === snapGens.get(item.sid)) {
            pendingDiskDirtyIds.delete(item.sid);
          }
        }
      }));
      for (let i = 0; i < delItems.length; i++) {
        const delId = delItems[i];
        await deleteScenarioDetailFilesAsync(delId);
        pendingDiskDeletedIds.delete(delId);
      }
      await writeFileAtomicAsync(path.join(DATA_ROOT, INDEX_STATE_FILENAME), indexJson);
      dirtyGlobalMeta = false;

      if (forceOverwriteAll === true) {
        const fullJson = await buildFullAppStateJson({ excludeDocTexts: true });
        const gzBytes = await diskGzipAsync(fullJson);
        lastRotationTime = Date.now();
        for (let i = 1; i <= 3; i++) {
          const bf = path.join(DATA_ROOT, `backup_${i}.json.gz`);
          try { await writeFileAtomicAsync(bf, gzBytes); } catch (e2) { logSoft(`forceRot b${i}`, e2); }
        }
        await cleanupLegacyUncompressedDiskBackupsAsync();
        diskChangesSinceBackup = false;
      }
    } catch (e) { console.error('[diskAutosave] 保存失敗', e); }
    finally {
      diskAutosaveInFlight = false;
      if (diskAutosavePending !== null) {
        const nextForce = diskAutosavePending;
        diskAutosavePending = null;
        void saveDiskAutosaveNow(nextForce);
      }
    }
  }
  window.buildFullAppStateJson = buildFullAppStateJson;
  window.rotateDiskBackups = rotateDiskBackups;
  window.scheduleDiskAutosave = scheduleDiskAutosave;
  window.saveDiskAutosaveNow = saveDiskAutosaveNow;

  // Electron版：3世代バックアップの非同期ローテーション（起動後アイドル時＋15分間隔で変更があった場合のみ実行）
  if (typeof window !== 'undefined' && IS_ELECTRON && fs && DATA_ROOT) {
    const _schedulePeriodicBackup = () => {
      setTimeout(() => { void rotateDiskBackups(false); }, 15000);
      setInterval(() => {
        if (diskChangesSinceBackup) void rotateDiskBackups(false);
      }, 15 * 60 * 1000);
    };
    if (window.appReady && typeof window.appReady.then === 'function') {
      window.appReady.then(_schedulePeriodicBackup);
    }
  }

  function _normCatName(c) {
    if (window.CCFModel && typeof CCFModel.normalizeStandardCat === 'function') return CCFModel.normalizeStandardCat(c);
    const s = String(c == null ? '' : c).trim();
    return (!s || s === '未分類' || s === '(未分類)') ? '' : s;
  }
  function _catItemKey(name, origName, type) {
    const nm = String(origName || name || '').normalize('NFKC').trim().toLowerCase();
    return nm ? (nm + '|' + String(type || 'image')) : '';
  }
  function syncScenarioAssetCatalog(sc, opts) {
    if (!sc || typeof sc !== 'object' || !sc.id) return [];
    const o = opts || {};
    const prevList = Array.isArray(sc.assetCatalog) ? sc.assetCatalog : [];
    const prevById = new Map();
    const prevByKey = new Map();
    prevList.forEach(it => {
      if (!it || typeof it !== 'object') return;
      if (it.id) prevById.set(String(it.id), it);
      const k = _catItemKey(it.name, it.origName, it.type);
      if (k && !prevByKey.has(k)) prevByKey.set(k, it);
    });

    const imgRefByKey = new Map();
    const toRefStr = v => {
      if (typeof v !== 'string' || !v) return '';
      if (v.startsWith('@img:')) return v;
      if (v.startsWith('blob:') && typeof imgUrlToHash !== 'undefined') {
        const h = imgUrlToHash.get(v);
        return h ? '@img:' + h : '';
      }
      if (v.startsWith('data:image/') && typeof urlToRef === 'function') {
        const r = urlToRef(v);
        return (typeof r === 'string' && r.startsWith('@img:')) ? r : '';
      }
      return '';
    };
    (Array.isArray(sc.images) ? sc.images : []).forEach(im => {
      if (!im || typeof im !== 'object') return;
      const r = toRefStr(im.thumbRef || im.dataUrl || '');
      const k = _catItemKey(im.name, im.origName, 'image');
      if (r && k) imgRefByKey.set(k, r);
    });

    let proj = null;
    try {
      if (window.CCF && typeof CCF.readProject === 'function') proj = CCF.readProject(String(sc.id));
      else if (Array.isArray(sc.ccfRooms) && sc.ccfRooms[0]) proj = sc.ccfRooms[0].project;
    } catch (_) {}
    const refs = (proj && Array.isArray(proj.refs)) ? proj.refs : [];
    const scImgs = Array.isArray(sc.images) ? sc.images : [];
    const scDocs = Array.isArray(sc.docs) ? sc.docs : [];

    if (!o.authoritative && !refs.length && !scImgs.length && !scDocs.length && prevList.length) {
      return prevList;
    }

    const out = [];
    const byKey = new Map();
    const upsert = entry => {
      if (!entry || !entry.name) return;
      const k = _catItemKey(entry.name, entry.origName, entry.type);
      const prev = (entry.id && prevById.get(String(entry.id))) || (k && prevByKey.get(k)) || null;
      const thumb = entry.thumbRef || (prev && prev.thumbRef) || (entry.type === 'image' && k ? imgRefByKey.get(k) : '') || '';
      const cloudSha = entry.cloudSha || (prev && prev.cloudSha) || '';
      const ex = k ? byKey.get(k) : null;
      if (ex) {
        if (!ex.category && entry.category) ex.category = entry.category;
        if (!ex.thumbRef && thumb) ex.thumbRef = thumb;
        if (!ex.cloudSha && cloudSha) ex.cloudSha = cloudSha;
        if (Array.isArray(entry.tags) && entry.tags.length) {
          ex.tags = [...new Set([...(ex.tags || []), ...entry.tags])];
        }
        return;
      }
      const rec = {
        id: String(entry.id || (prev && prev.id) || ''),
        name: String(entry.name || ''),
        origName: String(entry.origName || entry.name || ''),
        type: String(entry.type || 'image'),
        category: _normCatName(entry.category || (prev && prev.category) || ''),
        thumbRef: thumb,
        cloudSha,
        tags: Array.isArray(entry.tags) ? entry.tags.filter(Boolean) : []
      };
      if (k) byKey.set(k, rec);
      out.push(rec);
    };

    scImgs.forEach(im => {
      if (!im || typeof im !== 'object') return;
      const nm = im.name || 'image';
      const onm = im.origName || nm;
      const thumb = toRefStr(im.thumbRef || im.dataUrl || '');
      upsert({ id: im.id ? 'img:' + im.id : '', name: nm, origName: onm, type: 'image', category: im.category, thumbRef: thumb, cloudSha: im.cloudSha, tags: im.tags });
    });
    refs.forEach(r => {
      if (!r || typeof r !== 'object') return;
      const nm = r.name || (r.path ? String(r.path).split(/[\\/]/).pop() : '');
      const onm = r.origName || nm;
      const tp = r.type || (/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(nm) ? 'audio' : /\.pdf$/i.test(nm) ? 'pdf' : /\.zip$/i.test(nm) ? 'zip' : /\.(txt|html?|md|docx?)$/i.test(nm) ? 'doc' : 'image');
      upsert({ id: r.id ? 'ref:' + r.id : '', name: nm, origName: onm, type: tp, category: r.category, thumbRef: toRefStr(r.thumbRef || ''), cloudSha: r.cloudSha, tags: r.tags });
    });
    scDocs.forEach(d => {
      if (!d || typeof d !== 'object') return;
      const nm = d.name || 'doc';
      const tp = (d.ext === 'pdf' || /\.pdf$/i.test(nm)) ? 'pdf' : 'doc';
      upsert({ id: d.id ? 'doc:' + d.id : '', name: nm, origName: d.origName || nm, type: tp, category: d.category || '資料', thumbRef: '', cloudSha: d.cloudSha, tags: d.tags });
    });

    if (!o.authoritative) {
      prevList.forEach(it => {
        if (!it || !it.name) return;
        const k = _catItemKey(it.name, it.origName, it.type);
        if (k && !byKey.has(k)) upsert(it);
      });
    }

    sc.assetCatalog = out;
    return out;
  }
  window.syncScenarioAssetCatalog = syncScenarioAssetCatalog;

  function saveStateNow(opts) {
    if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(appState);
    if (appState.history && appState.history.length > 500) appState.history = appState.history.slice(-500);
    (() => {
      stampScenarios(opts);
      const scById = new Map((Array.isArray(appState.scenarios) ? appState.scenarios : []).filter(s => s && s.id != null).map(s => [String(s.id), s]));
      const detailPuts = [];
      const snapGens = new Map();
      pendingIdbDirtyIds.forEach(sid => {
        const sc = scById.get(sid);
        // 最重要ガード：_detailHydrated === true のシナリオのみ個別詳細ストアへ保存（未ロードシナリオの空上書きを絶対防止）
        if (!sc || sc._detailHydrated !== true) return;
        snapGens.set(sid, scenarioDirtyGen.get(sid) || 0);
        const detJson = typeof serializeScenarioDetail === 'function'
          ? serializeScenarioDetail(sc, { forDisk: false })
          : serializeState(typeof extractScenarioDetail === 'function' ? extractScenarioDetail(sc) : sc);
        detailPuts.push({ id: sid, json: detJson });
      });
      const detailDeletes = [...pendingIdbDeletedIds];
      const indexJson = typeof serializeIndexState === 'function'
        ? serializeIndexState(appState, { forDisk: false })
        : serializeState(appState);
      lastSerializedStateJson = null;
      lastSerializedStateDirty = true;
      scJsonCache = null;
      return persistChain.then(async () => {
        if (detailPuts.length || detailDeletes.length) {
          await idbBatchScenarioDetails(detailPuts, detailDeletes);
        }
        await idbPut('kv', INDEX_STATE_KV_KEY, indexJson);
        await idbPut('kv', SPLIT_MIGRATED_KV_KEY, { version: 2, updatedAt: Date.now() });
        detailPuts.forEach(item => {
          if ((scenarioDirtyGen.get(item.id) || 0) === snapGens.get(item.id)) {
            pendingIdbDirtyIds.delete(item.id);
          }
        });
        detailDeletes.forEach(did => pendingIdbDeletedIds.delete(did));
      });
    })()
      .then(() => { try { localStorage.removeItem('discord_forum_tool_data_v1'); } catch (e) { logSoft('saveStateNow', e); } }) // 旧保存先を整理
      .catch((e) => {
        console.error(e);
        if (!localSaveWarned) { localSaveWarned = true; toast("⚠️ この端末への保存に失敗しました。ブラウザの空き容量を確認し、「エクスポート」でバックアップを取ってください。"); }
      });
    if (!(opts && opts.skipCloud)) {
      try { localStorage.setItem('discord_forum_tool_dirty', '1'); } catch (e) { logSoft('saveStateNow', e); } // クラウド未反映の目印
      if (window.cloudScheduleSave) window.cloudScheduleSave();
      if (window.CloudSync && typeof window.CloudSync.scheduleSync === 'function') window.CloudSync.scheduleSync('state_save');
    }
  }
  const isCloudAbsPath = p => /^(?:[A-Za-z]:[\\/]|\\\\|\/(?!\/)|file:\/\/|zipview:\/\/)/i.test(String(p || '').trim());
  function toPortableCloudPath(v, nameHint, obj) {
    const s = String(v || '').trim();
    if (!s) return '';
    if (/^(?:cloud-asset|idb-asset):\/\//i.test(s)) return s;
    if (isCloudAbsPath(s) && window.CloudSync && typeof window.CloudSync.lookupShaForRef === 'function') {
      const hit = window.CloudSync.lookupShaForRef(s);
      if (hit && hit.sha256) {
        if (obj && typeof obj === 'object') obj.cloudSha = hit.sha256;
        const nm = encodeURIComponent(String(nameHint || hit.name || s.split(/[\\/]/).pop() || 'asset'));
        return `cloud-asset://${hit.sha256}/${nm}`;
      }
    }
    return null;
  }
  function cleanCcfRoomForCloud(room) {
    if (!room || typeof room !== 'object') return room;
    const stripNode = obj => {
      if (!obj || typeof obj !== 'object') return;
      if (Array.isArray(obj)) { obj.forEach(stripNode); return; }
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (k === 'file' || k === 'buf') { delete obj[k]; continue; }
        if (typeof v === 'string') {
          if ((k === 'path' || k === 'filePath' || k === 'sePath' || k === 'imgPath' || k === 'sourcePath') && (isCloudAbsPath(v) || /^(?:idb-asset|cloud-asset):\/\//i.test(v))) {
            const portable = toPortableCloudPath(v, obj.name || obj.seName || obj.label || '', obj);
            if (portable) obj[k] = portable;
            else delete obj[k];
          } else if (/^data:(?!image\/)/i.test(v) || /^blob:/i.test(v) || /^zipview:/i.test(v)) {
            obj[k] = '';
          } else if (v.length > 32768 && !v.startsWith('@img:')) {
            obj[k] = '';
          }
        } else if (v && typeof v === 'object') {
          stripNode(v);
        }
      }
    };
    stripNode(room);
    if (room.project && room.project.pdfPos && typeof room.project.pdfPos === 'object') {
      const nextPos = {};
      for (const [pk, pv] of Object.entries(room.project.pdfPos)) {
        if (/^(?:idb-asset|cloud-asset):\/\//i.test(pk)) {
          nextPos[pk] = pv;
        } else if (!isCloudAbsPath(pk)) {
          nextPos[pk] = pv;
        } else {
          const portable = toPortableCloudPath(pk, '', null);
          if (portable) nextPos[portable] = pv;
        }
      }
      room.project.pdfPos = nextPos;
    }
    return room;
  }
  function trimScenarioDocTextsToBudget(sc, maxTotalChars) {
    if (!sc || !Array.isArray(sc.docTexts) || !sc.docTexts.length) return sc;
    const cap = Math.max(1000, Number(maxTotalChars) || 600000);
    let total = 0;
    const cleaned = [];
    for (const dt of sc.docTexts) {
      if (!dt || typeof dt !== 'object' || typeof dt.text !== 'string' || !dt.text) continue;
      if (total >= cap) break;
      const remain = cap - total;
      const txt = dt.text.length > remain ? dt.text.slice(0, remain) : dt.text;
      cleaned.push({
        id: String(dt.id || (typeof uid === 'function' ? uid() : Date.now().toString(36))),
        name: String(dt.name || 'document'),
        text: txt,
        pageCount: Number(dt.pageCount) || 1,
        extractedAt: Number(dt.extractedAt) || Date.now()
      });
      total += txt.length;
    }
    sc.docTexts = cleaned;
    return sc;
  }
  window.trimScenarioDocTextsToBudget = trimScenarioDocTextsToBudget;

  function buildSyncReadyStateSnapshot(srcState) {
    if (!srcState || typeof srcState !== 'object' || !Array.isArray(srcState.scenarios)) return srcState;
    let needsClone = false;
    for (let i = 0; i < srcState.scenarios.length; i++) {
      const sc = srcState.scenarios[i];
      if (sc && sc._detailHydrated === false) { needsClone = true; break; }
    }
    if (!needsClone) return srcState;
    const nextScs = srcState.scenarios.map(sc => {
      if (!sc || typeof sc !== 'object' || sc._detailHydrated !== false) return sc;
      const det = sc.id != null ? getCachedOrSyncDetail(sc.id) : null;
      if (det && typeof det === 'object') {
        // メモリ上の軽量インデックスは汚さず、同期用の一時コピーにのみ個別詳細を合成する
        return Object.assign({}, sc, det, { _detailHydrated: true });
      }
      return sc;
    });
    return Object.assign({}, srcState, { scenarios: nextScs });
  }
  function sanitizeForCloudSync(srcState) {
    if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(srcState);
    if (srcState === appState) {
      stampScenarios();
    } else if (srcState && Array.isArray(srcState.scenarios)) {
      srcState.scenarios.forEach(sc => {
        if (!sc || !sc.id || sc._detailHydrated === false) return;
        if (!Array.isArray(sc.assetCatalog) || scSigs.get(sc.id) !== sigOf(sc)) {
          syncScenarioAssetCatalog(sc);
        }
      });
    }
    const hydratedSnapshot = buildSyncReadyStateSnapshot(srcState);
    const o = JSON.parse(serializeState(hydratedSnapshot));
    if (typeof o.botAvatarData === 'string' && o.botAvatarData) {
      o.botAvatarData = urlToRef(o.botAvatarData);
      if (o.botAvatarData.length > 32768 && !o.botAvatarData.startsWith('@img:')) o.botAvatarData = '';
    }
    if (Array.isArray(o.scenarios)) {
      o.scenarios = o.scenarios.map(sc => {
        if (!sc || typeof sc !== 'object') return sc;
        delete sc.sourcePath;
        if (Array.isArray(sc.docs) && IS_ELECTRON && typeof DATA_ROOT !== 'undefined' && DATA_ROOT && typeof path !== 'undefined' && window.CloudSync && typeof window.CloudSync.lookupShaForRef === 'function') {
          sc.docs.forEach(d => {
            if (d && d.rel && !d.cloudSha) {
              try {
                const hit = window.CloudSync.lookupShaForRef(path.resolve(DATA_ROOT, d.rel));
                if (hit && hit.sha256) d.cloudSha = hit.sha256;
              } catch (_) {}
            }
          });
        }
        if (Array.isArray(sc.fullBlockData)) {
          sc.fullBlockData.forEach(b => {
            if (!b || typeof b !== 'object') return;
            delete b.file;
            if (Array.isArray(b.subItems)) b.subItems.forEach(s => { if (s && typeof s === 'object') delete s.file; });
          });
        }
        if (Array.isArray(sc.ccfRooms)) sc.ccfRooms.forEach(cleanCcfRoomForCloud);
        trimScenarioDocTextsToBudget(sc, 600000);
        return sc;
      });
    }
    if (Array.isArray(o.unlinkedCcfRooms)) o.unlinkedCcfRooms.forEach(cleanCcfRoomForCloud);
    delete o.watchFolders;
    if (o.cloudSettings && typeof o.cloudSettings === 'object') {
      const rawPdfLim = o.cloudSettings.excludeLargePdfOverMB;
      const pdfLim = (rawPdfLim === 0 || rawPdfLim === false || rawPdfLim === '0')
        ? 0
        : (Number.isFinite(Number(rawPdfLim)) && Number(rawPdfLim) > 0 ? Math.min(500, Math.round(Number(rawPdfLim))) : 20);
      const rawImgMode = o.cloudSettings.imageCompressMode;
      const compressWebp = (rawImgMode === 'high_orig' || rawImgMode === 'compact' || rawImgMode === 'none')
        ? (rawImgMode !== 'none')
        : (o.cloudSettings.compressImagesWebp !== false);
      const nextCs = {
        syncFirestoreText: o.cloudSettings.syncFirestoreText !== false,
        syncGDriveAssets: o.cloudSettings.syncGDriveAssets !== false,
        compressImagesWebp: compressWebp,
        uploadScope: o.cloudSettings.uploadScope === 'all' ? 'all' : 'edited_only',
        excludeRawDistributionZip: o.cloudSettings.excludeRawDistributionZip !== false,
        excludeLargePdfOverMB: pdfLim,
        webAssetSyncMode: (o.cloudSettings.webAssetSyncMode === 'auto_all' || o.cloudSettings.webAssetSyncMode === 'manual') ? o.cloudSettings.webAssetSyncMode : 'edited_only'
      };
      if (o.cloudSettings.gdriveBridgeToken) {
        nextCs.gdriveBridgeToken = String(o.cloudSettings.gdriveBridgeToken);
        nextCs.gdriveBridgeExpiresAt = Number(o.cloudSettings.gdriveBridgeExpiresAt) || 0;
        nextCs.gdriveBridgeEmail = String(o.cloudSettings.gdriveBridgeEmail || '');
      }
      o.cloudSettings = nextCs;
    }
    if (Array.isArray(o.history) && o.history.length > 300) o.history = o.history.slice(-300);
    return o;
  }
  window.getAppStateForSync = opts => {
    if (opts && opts.forCloud) return sanitizeForCloudSync(appState);
    return JSON.parse(serializeState(buildSyncReadyStateSnapshot(appState)));
  };
  window.getDirtyHydratedScenariosForCloud = () => {
    const out = [];
    if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return out;
    appState.scenarios.forEach(sc => {
      if (!sc || sc.id == null) return;
      if (sc._detailHydrated === true && dirtyScenarioIds.has(String(sc.id))) {
        const sanitized = sanitizeForCloudSync({ ...appState, scenarios: [sc] });
        if (sanitized && Array.isArray(sanitized.scenarios) && sanitized.scenarios[0]) {
          out.push(sanitized.scenarios[0]);
        }
      }
    });
    return out;
  };

  function fmtConflictDate(ts) {
    const d = new Date(Number(ts) || Date.now());
    const p2 = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  }
  function isRoomSubstantive(r) {
    const p = r && r.project;
    if (!p || typeof p !== 'object') return false;
    return !!(
      (Array.isArray(p.stocks) && p.stocks.length > 0) ||
      (Array.isArray(p.npcs) && p.npcs.length > 0) ||
      (Array.isArray(p.scenes) && p.scenes.length > 0) ||
      (Array.isArray(p.cutins) && p.cutins.length > 0) ||
      (Array.isArray(p.refs) && p.refs.length > 0) ||
      (Array.isArray(p.bookmarks) && p.bookmarks.length > 0) ||
      (p.pdf && p.pdf.path)
    );
  }
  function roomProjectSig(r) {
    if (!r || !r.project) return '';
    try {
      return JSON.stringify(r.project, (k, v) => {
        if (k === 'pdfPos' || k === 'updatedAt' || k === 'createdAt') return undefined;
        if (typeof v === 'string' && isCloudAbsPath(v)) return v.split(/[\\/]/).pop();
        return v;
      });
    } catch (_) { return ''; }
  }
  function getLastCloudSyncAt() {
    try {
      const uidStr = typeof window.cloudGetUid === 'function' ? window.cloudGetUid() : '';
      const raw = (uidStr && localStorage.getItem('taku_last_cloud_sync_at_' + uidStr)) || localStorage.getItem('taku_last_cloud_sync_at') || '0';
      return Number(raw) || 0;
    } catch (_) { return 0; }
  }
  function reconcileRoomArrays(locRooms, remRooms, baseRooms, lastSyncAt) {
    const locArr = Array.isArray(locRooms) ? locRooms : [];
    const remArr = Array.isArray(remRooms) ? remRooms : [];
    const out = Array.isArray(baseRooms) ? JSON.parse(JSON.stringify(baseRooms)) : [];
    const byId = new Map(out.map(r => [r.id, r]));
    const locMap = new Map(locArr.filter(r => r && r.id).map(r => [r.id, r]));
    const remMap = new Map(remArr.filter(r => r && r.id).map(r => [r.id, r]));

    for (const r of locArr) {
      if (r && r.id && !byId.has(r.id) && isRoomSubstantive(r)) {
        const c = JSON.parse(JSON.stringify(r));
        out.push(c);
        byId.set(c.id, c);
      }
    }
    for (const r of remArr) {
      if (r && r.id && !byId.has(r.id) && isRoomSubstantive(r)) {
        const c = JSON.parse(JSON.stringify(r));
        out.push(c);
        byId.set(c.id, c);
      }
    }

    const existingSigs = new Set(out.map(roomProjectSig).filter(Boolean));
    for (const [rid, rL] of locMap) {
      const rR = remMap.get(rid);
      if (!rR) continue;
      if (!isRoomSubstantive(rL) || !isRoomSubstantive(rR)) {
        // 片方が空部屋なら中身のある方を優先
        if (!isRoomSubstantive(rL) && isRoomSubstantive(rR)) {
          const idx = out.findIndex(x => x.id === rid);
          if (idx >= 0) out[idx] = JSON.parse(JSON.stringify(rR));
        } else if (isRoomSubstantive(rL) && !isRoomSubstantive(rR)) {
          const idx = out.findIndex(x => x.id === rid);
          if (idx >= 0) out[idx] = JSON.parse(JSON.stringify(rL));
        }
        continue;
      }
      const sigL = roomProjectSig(rL), sigR = roomProjectSig(rR);
      if (!sigL || !sigR || sigL === sigR) continue;
      const tL = Number(rL.updatedAt) || 0, tR = Number(rR.updatedAt) || 0;
      const bothEdited = lastSyncAt > 0
        ? (tL > lastSyncAt && tR > lastSyncAt)
        : (Math.abs(tL - tR) > 1000 || sigL !== sigR);
      if (!bothEdited) {
        // 片方だけ更新された場合でも新しい方を確実に採用
        const picked = tL >= tR ? rL : rR;
        const idx = out.findIndex(x => x.id === rid);
        if (idx >= 0) out[idx] = JSON.parse(JSON.stringify(picked));
        continue;
      }
      const newer = tL >= tR ? rL : rR;
      const older = newer === rL ? rR : rL;
      const idx = out.findIndex(x => x.id === rid);
      if (idx >= 0) out[idx] = JSON.parse(JSON.stringify(newer));
      const olderSig = roomProjectSig(older);
      if (!existingSigs.has(olderSig)) {
        existingSigs.add(olderSig);
        const bkRoom = JSON.parse(JSON.stringify(older));
        bkRoom.id = typeof uid === 'function' ? uid() : ('rm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
        const baseName = String(older.name || '部屋').replace(/（別端末バックアップ\s+\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}）$/, '').trim();
        bkRoom.name = `${baseName}（別端末バックアップ ${fmtConflictDate(older.updatedAt || Date.now())}）`;
        out.push(bkRoom);
        window._lastCloudConflictCount = (window._lastCloudConflictCount || 0) + 1;
      }
    }
    return out;
  }

  window.mergeCloudStates = (localState, remoteState) => {
    const loc = localState || {}, rem = remoteState || {};
    const { merged } = mergeBackupInto(loc, rem);
    const lastSyncAt = getLastCloudSyncAt();
    const locScMap = new Map((Array.isArray(loc.scenarios) ? loc.scenarios : []).filter(s => s && s.id).map(s => [s.id, s]));
    const remScMap = new Map((Array.isArray(rem.scenarios) ? rem.scenarios : []).filter(s => s && s.id).map(s => [s.id, s]));
    const locDedupMap = new Map(), remDedupMap = new Map();
    const dkOf = typeof window.getScenarioDedupKey === 'function' ? window.getScenarioDedupKey : () => '';
    const canMerge = typeof window.canAutoMergeScenarios === 'function' ? window.canAutoMergeScenarios : () => true;
    const pushDedup = (map, s) => {
      const k = dkOf(s);
      if (!k) return;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(s);
    };
    (Array.isArray(loc.scenarios) ? loc.scenarios : []).forEach(s => pushDedup(locDedupMap, s));
    (Array.isArray(rem.scenarios) ? rem.scenarios : []).forEach(s => pushDedup(remDedupMap, s));

    const isCloudBlobPtr = v => !!(v && typeof v === 'object' && !Array.isArray(v) && typeof v.__cloudBlob === 'string' && v.__cloudBlob);
    const isEmptyOrUnset = v => v === undefined || v === null || (Array.isArray(v) && v.length === 0);
    const memUnhydratedIds = new Set(
      (typeof appState !== 'undefined' && Array.isArray(appState.scenarios) ? appState.scenarios : [])
        .filter(s => s && s.id != null && s._detailHydrated === false)
        .map(s => String(s.id))
    );
    const hasAnyDetailField = scObj => {
      if (!scObj || typeof scObj !== 'object') return false;
      const dKeys = typeof SCENARIO_DETAIL_KEYS !== 'undefined' ? SCENARIO_DETAIL_KEYS : [];
      for (let i = 0; i < dKeys.length; i++) {
        const v = scObj[dKeys[i]];
        if (Array.isArray(v) && v.length > 0) return true;
        if (v && typeof v === 'object' && !Array.isArray(v) && v.__cloudBlob) return true;
      }
      return false;
    };

    if (Array.isArray(merged.scenarios)) {
      merged.scenarios.forEach(sc => {
        if (!sc || !sc.id) return;
        const dk = dkOf(sc);
        const findDedup = map => (dk && map.has(dk)) ? (map.get(dk).find(cand => canMerge(sc, cand)) || null) : null;
        const scL = locScMap.get(sc.id) || findDedup(locDedupMap);
        const scR = remScMap.get(sc.id) || findDedup(remDedupMap);
        const locDetailMissing = !!(scL && memUnhydratedIds.has(String(scL.id)) && !hasAnyDetailField(scL));
        if (locDetailMissing && scR) {
          // 未ロードのローカル側が空詳細でリモートの詳細フィールドを上書きしないよう保護
          const dKeys = typeof SCENARIO_DETAIL_KEYS !== 'undefined' ? SCENARIO_DETAIL_KEYS : [];
          for (let i = 0; i < dKeys.length; i++) {
            const dk2 = dKeys[i];
            if (Object.prototype.hasOwnProperty.call(scR, dk2) && scR[dk2] !== undefined) {
              sc[dk2] = scR[dk2];
            }
          }
        } else if (locDetailMissing && !scR) {
          // ローカル専用かつ未ロードのシナリオは既存の個別詳細ストアを保持させる
          sc._preserveStoredDetail = true;
        }
        if (scL && scR) {
          if (isCloudBlobPtr(scL.ccfRooms) && isEmptyOrUnset(scR.ccfRooms)) {
            sc.ccfRooms = scL.ccfRooms;
          } else if (isCloudBlobPtr(scR.ccfRooms) && isEmptyOrUnset(scL.ccfRooms)) {
            sc.ccfRooms = scR.ccfRooms;
          } else if (Array.isArray(scL.ccfRooms) || Array.isArray(scR.ccfRooms)) {
            sc.ccfRooms = reconcileRoomArrays(scL.ccfRooms, scR.ccfRooms, sc.ccfRooms, lastSyncAt);
          }
          if (isCloudBlobPtr(scL.docTexts) && isEmptyOrUnset(scR.docTexts)) {
            sc.docTexts = scL.docTexts;
          } else if (isCloudBlobPtr(scR.docTexts) && isEmptyOrUnset(scL.docTexts)) {
            sc.docTexts = scR.docTexts;
          }
          const tL = Number(scL.updatedAt) || 0, tR = Number(scR.updatedAt) || 0;
          const scBothEdited = lastSyncAt > 0 ? (tL > lastSyncAt && tR > lastSyncAt) : (tL > 0 && tR > 0);
          if (scBothEdited) {
            const newerSc = tL >= tR ? scL : scR;
            const olderSc = newerSc === scL ? scR : scL;
            const nL = String(scL.notes || '').trim(), nR = String(scR.notes || '').trim();
            if (nL && nR && nL !== nR) {
              const keepNotes = String(newerSc.notes || '').trim();
              const oldNotes = String(olderSc.notes || '').trim();
              if (oldNotes && !keepNotes.includes(oldNotes)) {
                sc.notes = keepNotes + `\n\n--- 別端末メモバックアップ (${fmtConflictDate(olderSc.updatedAt || Date.now())}) ---\n` + oldNotes;
                window._lastCloudConflictCount = (window._lastCloudConflictCount || 0) + 1;
              }
            }
            const trL = String(scL.trailer || '').trim(), trR = String(scR.trailer || '').trim();
            if (trL && trR && trL !== trR) {
              const oldTrailer = String(olderSc.trailer || '').trim();
              if (oldTrailer && !String(sc.notes || '').includes(oldTrailer)) {
                sc.notes = (String(sc.notes || '').trim() ? String(sc.notes).trim() + '\n\n' : '') +
                  `--- 別端末あらすじバックアップ (${fmtConflictDate(olderSc.updatedAt || Date.now())}) ---\n` + oldTrailer;
                window._lastCloudConflictCount = (window._lastCloudConflictCount || 0) + 1;
              }
            }
          }
          if (Array.isArray(scL.assetCatalog) || Array.isArray(scR.assetCatalog)) {
            const tL0 = Number(scL.updatedAt) || 0, tR0 = Number(scR.updatedAt) || 0;
            const priCat = (tL0 >= tR0 ? scL.assetCatalog : scR.assetCatalog) || [];
            const secCat = (tL0 >= tR0 ? scR.assetCatalog : scL.assetCatalog) || [];
            const secById = new Map(), secByKey = new Map();
            secCat.forEach(it => {
              if (!it || typeof it !== 'object') return;
              if (it.id) secById.set(String(it.id), it);
              const k = _catItemKey(it.name, it.origName, it.type);
              if (k) secByKey.set(k, it);
            });
            const mergedCat = priCat.length
              ? priCat.map(it => {
                  if (!it || typeof it !== 'object') return it;
                  const k = _catItemKey(it.name, it.origName, it.type);
                  const alt = (it.id && secById.get(String(it.id))) || (k && secByKey.get(k)) || null;
                  if (!alt) return { ...it };
                  return {
                    ...it,
                    thumbRef: it.thumbRef || alt.thumbRef || '',
                    cloudSha: it.cloudSha || alt.cloudSha || ''
                  };
                })
              : secCat.map(it => ({ ...it }));
            sc.assetCatalog = mergedCat;
          }
        }
      });
    }
    if (Array.isArray(loc.unlinkedCcfRooms) || Array.isArray(rem.unlinkedCcfRooms)) {
      merged.unlinkedCcfRooms = reconcileRoomArrays(loc.unlinkedCcfRooms, rem.unlinkedCcfRooms, merged.unlinkedCcfRooms, lastSyncAt);
    }

    const dsc = { ...(loc.deletedScenarios || {}), ...(merged.deletedScenarios || {}) };
    for (const [id, ts] of Object.entries(rem.deletedScenarios || {})) dsc[id] = Math.max(Number(dsc[id]) || 0, Number(ts) || 0);
    const dch = { ...(loc.deletedChannels || {}) };
    for (const [id, ts] of Object.entries(rem.deletedChannels || {})) dch[id] = Math.max(Number(dch[id]) || 0, Number(ts) || 0);
    merged.scenarios = (merged.scenarios || []).filter(s => {
      const dt = Number(dsc[s.id]) || 0;
      return !dt || (Number(s.updatedAt) || 0) > dt;
    });
    merged.channels = (merged.channels || []).filter(c => !dch[c.id]);
    merged.deletedScenarios = dsc;
    merged.deletedChannels = dch;
    merged.customTags = [...new Set([...(Array.isArray(loc.customTags) ? loc.customTags : []), ...(Array.isArray(rem.customTags) ? rem.customTags : [])])];
    if (Array.isArray(loc.tagPresets) || Array.isArray(rem.tagPresets)) {
      merged.tagPresets = mergeTagNames(Array.isArray(loc.tagPresets) ? loc.tagPresets : DEFAULT_TAG_PRESETS, rem.tagPresets);
    }
    if (Array.isArray(loc.ccfCutinPackages) || Array.isArray(rem.ccfCutinPackages)) {
      const pm = new Map();
      (loc.ccfCutinPackages || []).forEach(p => { if (p && p.id) pm.set(p.id, p); });
      (rem.ccfCutinPackages || []).forEach(p => { if (p && p.id) pm.set(p.id, p); });
      merged.ccfCutinPackages = [...pm.values()];
    }
    if (rem.botName !== undefined && !loc.botName) merged.botName = rem.botName;
    if (rem.maxAttachMB !== undefined) merged.maxAttachMB = rem.maxAttachMB;
    if (rem.botAvatarData && !loc.botAvatarData) merged.botAvatarData = rem.botAvatarData;
    if (loc.watchFolders || rem.watchFolders) merged.watchFolders = loc.watchFolders || rem.watchFolders;
    if (loc.cloudSettings || rem.cloudSettings) {
      const lCs = (loc.cloudSettings && typeof loc.cloudSettings === 'object') ? loc.cloudSettings : {};
      const rCs = (rem.cloudSettings && typeof rem.cloudSettings === 'object') ? rem.cloudSettings : {};
      const baseCs = (typeof sanitizeCloudSettings === 'function') ? sanitizeCloudSettings(loc.cloudSettings || rem.cloudSettings) : (loc.cloudSettings || rem.cloudSettings);
      if (loc.cloudSettings) {
        baseCs.folderSyncEnabled = !!loc.cloudSettings.folderSyncEnabled;
        baseCs.localSyncPath = String(loc.cloudSettings.localSyncPath || '');
        baseCs.webDirName = String(loc.cloudSettings.webDirName || '');
        if (loc.cloudSettings.imageCompressMode === 'high_orig' || loc.cloudSettings.imageCompressMode === 'compact' || loc.cloudSettings.imageCompressMode === 'none') {
          baseCs.imageCompressMode = loc.cloudSettings.imageCompressMode;
          baseCs.compressImagesWebp = baseCs.imageCompressMode !== 'none';
        }
        if (typeof loc.cloudSettings.excludePdfFromCloudPack === 'boolean') {
          baseCs.excludePdfFromCloudPack = loc.cloudSettings.excludePdfFromCloudPack;
        }
        if (typeof loc.cloudSettings.excludeAudioFromCloudPack === 'boolean') {
          baseCs.excludeAudioFromCloudPack = loc.cloudSettings.excludeAudioFromCloudPack;
        }
      }
      const lExp = Number(lCs.gdriveBridgeExpiresAt) || 0;
      const rExp = Number(rCs.gdriveBridgeExpiresAt) || 0;
      if (rCs.gdriveBridgeToken && rExp >= lExp) {
        baseCs.gdriveBridgeToken = String(rCs.gdriveBridgeToken);
        baseCs.gdriveBridgeExpiresAt = rExp;
        baseCs.gdriveBridgeEmail = String(rCs.gdriveBridgeEmail || lCs.gdriveBridgeEmail || '');
      } else if (lCs.gdriveBridgeToken) {
        baseCs.gdriveBridgeToken = String(lCs.gdriveBridgeToken);
        baseCs.gdriveBridgeExpiresAt = lExp;
        baseCs.gdriveBridgeEmail = String(lCs.gdriveBridgeEmail || rCs.gdriveBridgeEmail || '');
      }
      merged.cloudSettings = baseCs;
    }
    return merged;
  };
  // シナリオの内容が変わったときだけ updatedAt を更新する（別端末との統合で「新しい方」を決めるため）
  let clockOffset = Number(localStorage.getItem('cloud_clock_offset') || 0) || 0;   // サーバー時刻との差(ms)。端末の時計がずれていても「新しい方」を取り違えない
  const nowTs = () => Date.now() + clockOffset;
  window.setClockOffset = ms => { clockOffset = ms; try { localStorage.setItem('cloud_clock_offset', String(ms)); } catch (e) { logSoft('saveStateNow', e); } };
  const scSigs = new Map();
  const sigOf = sc => {
    const raw = JSON.stringify(sc, (k, v) => {
      if (k === 'updatedAt' || k === 'cloudKeepAssets' || k === 'detailEdited' || k === '_detailHydrated' || k === '_preserveStoredDetail') return undefined;
      if (k === 'docTexts' && Array.isArray(v)) {
        return v.map(d => (d && typeof d === 'object')
          ? { id: d.id || '', name: d.name || '', len: (d.text || '').length, extractedAt: d.extractedAt || 0 }
          : d);
      }
      if (typeof v === 'string') {
        if (v.startsWith('blob:')) return '@img:' + (imgUrlToHash.get(v) || v);
        if (v.startsWith('data:image/')) return 'data:' + v.length + v.slice(-24);
      }
      return v;
    });
    if (!raw) return '';
    return (typeof hashStr === 'function') ? hashStr(raw) : raw;
  };
  function primeScenarioSigs(onlyIds) {
    if (!onlyIds) {
      scSigs.clear();
      (appState.scenarios || []).forEach(sc => { if (sc && sc.id) scSigs.set(sc.id, sigOf(sc)); });
      syncKnownScenarioIds();
      return;
    }
    const idSet = new Set([...onlyIds].map(String));
    (appState.scenarios || []).forEach(sc => {
      if (sc && sc.id && idSet.has(String(sc.id))) {
        if (!sc.updatedAt) sc.updatedAt = nowTs();
        scSigs.set(sc.id, sigOf(sc));
      }
    });
    syncKnownScenarioIds();
  }
  window.primeScenarioSigs = primeScenarioSigs;
  function stampScenarios(opts) {
    const allowDetailEdited = !(opts && opts.skipDetailEdited) && suppressDetailEditedCount === 0;
    const currentIds = new Set();
    appState.scenarios.forEach(sc => {
      if (!sc || !sc.id) return;
      const sid = String(sc.id);
      currentIds.add(sid);
      const isHydrated = sc._detailHydrated !== false;
      const g = sigOf(sc);
      const hadPrev = scSigs.has(sc.id);
      const changed = scSigs.get(sc.id) !== g;
      if (!isHydrated) {
        // 未ロードシナリオは軽量インデックス変更のみ検知し、assetCatalog再計算や個別詳細の上書きマークは絶対に行わない
        if (changed) {
          sc.updatedAt = nowTs();
          if (hadPrev && allowDetailEdited) sc.detailEdited = true;
          scSigs.set(sc.id, sigOf(sc));
          diskChangesSinceBackup = true;
        }
        return;
      }
      const needsCatalog = !Array.isArray(sc.assetCatalog) || changed;
      if (needsCatalog) {
        syncScenarioAssetCatalog(sc);
      }
      if (changed) {
        sc.updatedAt = nowTs();
        if (hadPrev && allowDetailEdited) sc.detailEdited = true;
        if (typeof computeScenarioUsedAssetIds === 'function') {
          sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
        }
        markScenarioDirty(sid);
      } else if (!Array.isArray(sc.usedAssetIds) && typeof computeScenarioUsedAssetIds === 'function') {
        sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
      }
      if (changed || needsCatalog) {
        scSigs.set(sc.id, sigOf(sc));
      }
    });
    // 削除されたシナリオIDを自動検出して個別詳細ストアの削除キューへ登録
    knownScenarioIds.forEach(oldId => {
      if (!currentIds.has(oldId)) {
        markScenarioDeleted(oldId);
      }
    });
    knownScenarioIds.clear();
    currentIds.forEach(id => knownScenarioIds.add(id));
  }
  function _collectDedupPlan() {
    if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios) || appState.scenarios.length < 2) return null;
    const dkOf = typeof window.getScenarioDedupKey === 'function' ? window.getScenarioDedupKey : () => '';
    const pkOf = typeof window.getScenarioSourcePathKey === 'function' ? window.getScenarioSourcePathKey : () => '';
    const canMerge = typeof window.canAutoMergeScenarios === 'function' ? window.canAutoMergeScenarios : () => true;
    const scoreSc = (sc, idx) => {
      if (!sc) return -1;
      const posted = (sc.postedChannels && sc.postedChannels.length > 0) ? 10000 : 0;
      const rooms = (sc.ccfRooms && sc.ccfRooms.length > 0) ? 5000 : 0;
      const src = sc.sourcePath ? 1000 : 0;
      const assets = ((sc.docs && sc.docs.length) || 0) * 50 + ((sc.images && sc.images.length) || 0) * 50;
      const textLen = String(sc.synopsis || '').length + String(sc.notes || '').length + String(sc.trailer || '').length + String(sc.system || '').length + String(sc.playerCount || '').length;
      return posted + rooms + src + assets + Math.min(textLen, 500) - idx * 0.001;
    };
    const groups = new Map();
    const orderKeys = [];
    appState.scenarios.forEach((sc, idx) => {
      if (!sc || typeof sc !== 'object') return;
      const dk = dkOf(sc);
      const pk = !dk ? pkOf(sc) : '';
      const gKey = dk ? ('d:' + dk) : (pk ? ('p:' + pk) : ('u:' + idx));
      if (!groups.has(gKey)) {
        groups.set(gKey, []);
        orderKeys.push(gKey);
      }
      groups.get(gKey).push({ sc, idx });
    });
    const clusterPlan = [];
    orderKeys.forEach(gKey => {
      const arr = groups.get(gKey);
      if (arr.length === 1) {
        clusterPlan.push({ items: [arr[0].sc] });
        return;
      }
      arr.sort((a, b) => scoreSc(b.sc, b.idx) - scoreSc(a.sc, a.idx));
      const clusters = [];
      arr.forEach(item => {
        const sc = item.sc;
        const hit = clusters.find(c => canMerge(c.lead, sc));
        if (hit) hit.items.push(sc);
        else clusters.push({ lead: sc, items: [sc] });
      });
      clusters.forEach(c => clusterPlan.push(c));
    });
    return clusterPlan;
  }
  function _applyDedupClusters(clusterPlan, opts) {
    const o = opts || {};
    const mergeRec = typeof window.mergeScenarioRecords === 'function' ? window.mergeScenarioRecords : (a, b) => ({ ...b, ...a });
    const ts = typeof nowTs === 'function' ? nowTs() : Date.now();
    const nextList = [];
    let removedCount = 0;
    clusterPlan.forEach(c => {
      if (c.items.length === 1) {
        nextList.push(c.items[0]);
        return;
      }
      if (!o.allowUnhydratedSync) {
        c.items.forEach(it => {
          if (it && it.id && it._detailHydrated === false) ensureScenarioHydratedSync(it.id);
        });
        if (c.items.some(it => it && it._detailHydrated === false)) {
          // 未ロードのWebシナリオを中身欠落のまま統合しないよう保護
          c.items.forEach(it => nextList.push(it));
          return;
        }
      }
      let primary = c.items[0];
      for (let i = 1; i < c.items.length; i++) {
        const sec = c.items[i];
        primary = mergeRec(primary, sec, { preferBase: true });
        if (sec.id && sec.id !== primary.id) {
          (appState.deletedScenarios = appState.deletedScenarios || {})[sec.id] = ts;
          markScenarioDeleted(sec.id);
          if (typeof currentScenarioId !== 'undefined' && currentScenarioId === sec.id) {
            currentScenarioId = primary.id;
          }
        }
        removedCount++;
      }
      primary.updatedAt = ts;
      if (primary._detailHydrated !== false && primary.id) {
        if (typeof computeScenarioUsedAssetIds === 'function') {
          primary.usedAssetIds = computeScenarioUsedAssetIds(primary);
        }
        markScenarioDirty(primary.id);
      }
      nextList.push(primary);
    });
    if (removedCount > 0) {
      appState.scenarios = nextList;
      if (typeof normalizePosted === 'function') appState.scenarios.forEach(normalizePosted);
      if (typeof primeScenarioSigs === 'function') primeScenarioSigs();
      if (!o.skipSave && typeof saveState === 'function') saveState(false, { skipDetailEdited: true });
      if (!o.skipRender) {
        if (typeof window.resetDBViewCache === 'function') window.resetDBViewCache();
        if (typeof populateScenarioDBSelect === 'function') populateScenarioDBSelect();
        if (typeof renderDBView === 'function') renderDBView(true);
        if (typeof renderSidebarTags === 'function') renderSidebarTags();
        if (typeof renderHistoryTable === 'function') renderHistoryTable();
      }
    }
    return removedCount;
  }
  window.deduplicateScenariosInPlace = function (opts) {
    const plan = _collectDedupPlan();
    if (!plan) return 0;
    return _applyDedupClusters(plan, opts);
  };
  window.deduplicateScenariosInPlaceAsync = async function (opts) {
    const plan = _collectDedupPlan();
    if (!plan) return 0;
    const needIds = [];
    plan.forEach(c => {
      if (c.items.length > 1) {
        c.items.forEach(it => {
          if (it && it.id && it._detailHydrated === false) needIds.push(String(it.id));
        });
      }
    });
    if (needIds.length) {
      await ensureScenariosHydratedBatch(needIds, { chunkSize: 20 });
    }
    return _applyDedupClusters(plan, opts);
  };
  if (typeof window !== 'undefined') {
    const _runStartupDedup = () => {
      try {
        void window.deduplicateScenariosInPlaceAsync().then(n => {
          if (n > 0 && typeof toast === 'function') toast(`🧹 重複シナリオ ${n}件を自動統合しました`);
        }).catch(e => logSoft('startupDedup', e));
      } catch (e) { logSoft('startupDedup', e); }
    };
    let _startupPurgeDone = false;
    const _scheduleStartupPurgeAndSlim = () => {
      if (_startupPurgeDone) return;
      _startupPurgeDone = true;
      if (typeof IS_ELECTRON === 'undefined' || !IS_ELECTRON) return;
      setTimeout(async () => {
        try {
          let res = null;
          if (typeof window.purgeOrphanAndEmptyProjects === 'function') {
            res = await window.purgeOrphanAndEmptyProjects();
          }
          const deletedCount = (res && ((Number(res.totalDeleted) || 0) + (Number(res.removedImages) || 0))) || 0;
          if (deletedCount > 0 && typeof window.saveDiskAutosaveNow === 'function') {
            await window.saveDiskAutosaveNow(false);
          }
        } catch (e) { logSoft('startupPurgeAndSlim', e); }
      }, 2000);
    };
    if (window.appReady && typeof window.appReady.then === 'function') {
      window.appReady.then(() => {
        _runStartupDedup();
        _scheduleStartupPurgeAndSlim();
      });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('click', e => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-lib-act="cleanup-scenarios"]') : null;
        if (!btn) return;
        void window.deduplicateScenariosInPlaceAsync().then(n => {
          if (n > 0 && typeof toast === 'function') toast(`🧹 重複シナリオ ${n}件を自動統合しました`);
        }).catch(er => logSoft('cleanupClickDedup', er));
      }, true);
    }
  }
  window.applyMergedState = async (m, opts) => {   // クラウドとの統合結果を、画面を再読み込みせずに反映する
    const prevWatch = appState.watchFolders;
    const prevCloudSettings = appState.cloudSettings ? { ...appState.cloudSettings } : null;
    const prevIds = new Set((Array.isArray(appState.scenarios) ? appState.scenarios : []).filter(s => s && s.id != null).map(s => String(s.id)));
    const preserveDetailIds = new Set(
      (Array.isArray(m && m.scenarios) ? m.scenarios : [])
        .filter(s => s && s.id != null && s._preserveStoredDetail === true)
        .map(s => String(s.id))
    );
    // クラウドから来たデータは、画面のHTMLに入る前に、必ず形を整える（細工された値による属性注入などを防ぐ）
    m = sanitizeImported({ ...m, scenarios: Array.isArray(m.scenarios) ? m.scenarios : [], channels: Array.isArray(m.channels) ? m.channels : [], history: Array.isArray(m.history) ? m.history : [], formats: m.formats !== undefined ? m.formats : appState.formats, imageCategories: m.imageCategories !== undefined ? m.imageCategories : appState.imageCategories, imageAssets: m.imageAssets !== undefined ? m.imageAssets : appState.imageAssets, unlinkedCcfRooms: m.unlinkedCcfRooms !== undefined ? m.unlinkedCcfRooms : appState.unlinkedCcfRooms, unlinkedCcfActiveRoomId: m.unlinkedCcfActiveRoomId !== undefined ? m.unlinkedCcfActiveRoomId : appState.unlinkedCcfActiveRoomId }) || m;
    appState.scenarios = m.scenarios; appState.channels = m.channels; appState.history = m.history; appState.deletedScenarios = m.deletedScenarios || {}; appState.deletedChannels = m.deletedChannels || appState.deletedChannels || {}; appState.historyClearedAt = m.historyClearedAt || appState.historyClearedAt; appState.formats = m.formats || appState.formats; appState.imageCategories = m.imageCategories || appState.imageCategories; appState.imageAssets = m.imageAssets || appState.imageAssets;
    const nextIdSet = new Set();
    (appState.scenarios || []).forEach(sc => {
      if (!sc || sc.id == null) return;
      const sid = String(sc.id);
      nextIdSet.add(sid);
      delete sc._preserveStoredDetail;
      if (preserveDetailIds.has(sid)) {
        // 未ロードのまま保護指定されたローカル専用シナリオは詳細ストアを上書きさせない
        sc._detailHydrated = false;
      } else {
        sc._detailHydrated = true;
        if (typeof computeScenarioUsedAssetIds === 'function') {
          sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
        }
        markScenarioDirty(sid);
      }
    });
    prevIds.forEach(oldId => {
      if (!nextIdSet.has(oldId)) markScenarioDeleted(oldId);
    });
    if (m.watchFolders && typeof m.watchFolders === 'object' && (m.watchFolders.commonRoot || m.watchFolders.scenarioRoot)) {
      appState.watchFolders = { commonRoot: String(m.watchFolders.commonRoot || ''), scenarioRoot: String(m.watchFolders.scenarioRoot || '') };
    } else if (prevWatch) {
      appState.watchFolders = prevWatch;
    }
    if (Array.isArray(m.customTags)) appState.customTags = m.customTags;
    if (Array.isArray(m.tagPresets)) appState.tagPresets = mergeTagNames(m.tagPresets);
    if (Array.isArray(m.ccfCutinPackages)) appState.ccfCutinPackages = m.ccfCutinPackages;
    if (m.botName !== undefined) appState.botName = m.botName;
    if (m.maxAttachMB !== undefined) appState.maxAttachMB = m.maxAttachMB;
    if (m.botAvatarData !== undefined) appState.botAvatarData = m.botAvatarData;
    if (m.cloudSettings && typeof m.cloudSettings === 'object' && typeof sanitizeCloudSettings === 'function') {
      const nextCs = sanitizeCloudSettings(m.cloudSettings);
      if (prevCloudSettings) {
        nextCs.folderSyncEnabled = !!prevCloudSettings.folderSyncEnabled;
        nextCs.localSyncPath = prevCloudSettings.localSyncPath || '';
        nextCs.webDirName = prevCloudSettings.webDirName || '';
        if (
          !(m.cloudSettings.imageCompressMode === 'high_orig' || m.cloudSettings.imageCompressMode === 'compact' || m.cloudSettings.imageCompressMode === 'none') &&
          (prevCloudSettings.imageCompressMode === 'high_orig' || prevCloudSettings.imageCompressMode === 'compact' || prevCloudSettings.imageCompressMode === 'none')
        ) {
          nextCs.imageCompressMode = prevCloudSettings.imageCompressMode;
          nextCs.compressImagesWebp = nextCs.imageCompressMode !== 'none';
        }
        if (typeof m.cloudSettings.excludePdfFromCloudPack !== 'boolean') {
          nextCs.excludePdfFromCloudPack = !!prevCloudSettings.excludePdfFromCloudPack;
        }
        if (typeof m.cloudSettings.excludeAudioFromCloudPack !== 'boolean') {
          nextCs.excludeAudioFromCloudPack = !!prevCloudSettings.excludeAudioFromCloudPack;
        }
        if (!nextCs.gdriveBridgeToken && prevCloudSettings.gdriveBridgeToken) {
          nextCs.gdriveBridgeToken = prevCloudSettings.gdriveBridgeToken;
          nextCs.gdriveBridgeExpiresAt = Number(prevCloudSettings.gdriveBridgeExpiresAt) || 0;
          nextCs.gdriveBridgeEmail = prevCloudSettings.gdriveBridgeEmail || '';
        }
      }
      appState.cloudSettings = nextCs;
      try { localStorage.setItem('taku_kobo_cloud_settings_v1', JSON.stringify(nextCs)); } catch (_) {}
      if (nextCs.gdriveBridgeToken && Number(nextCs.gdriveBridgeExpiresAt) > (Date.now() + 60 * 1000)) {
        if (window.CloudSync && typeof window.CloudSync.setGDriveAccessToken === 'function') {
          const isFileOpen = !IS_ELECTRON && typeof location !== 'undefined' && location.protocol === 'file:';
          if (isFileOpen || !(window.CloudSync.isTokenUsable && window.CloudSync.isTokenUsable())) {
            window.CloudSync.setGDriveAccessToken(nextCs.gdriveBridgeToken, Date.now(), {
              expiresAt: Number(nextCs.gdriveBridgeExpiresAt),
              email: nextCs.gdriveBridgeEmail || '',
              skipRelaySave: true,
              skipAutoSync: true
            });
          }
        }
      }
    } else if (prevCloudSettings) {
      appState.cloudSettings = prevCloudSettings;
    }
    if (Array.isArray(m.unlinkedCcfRooms)) { appState.unlinkedCcfRooms = m.unlinkedCcfRooms; appState.unlinkedCcfActiveRoomId = m.unlinkedCcfActiveRoomId || (m.unlinkedCcfRooms[0] ? m.unlinkedCcfRooms[0].id : null); }
    if (Array.isArray(m.commonCats)) { appState.commonCats = m.commonCats; }
    markGlobalMetaDirty();
    if (typeof renderFormatList === 'function') renderFormatList();
    ensureChannelIds(); appState.scenarios.forEach(x => { if (!x.id) x.id = uid(); }); appState.scenarios.forEach(normalizePosted);
    if (typeof cleanStaleBlobUrls === 'function') cleanStaleBlobUrls(appState, { forceClear: true });
    if (typeof window.deduplicateScenariosInPlace === 'function') window.deduplicateScenariosInPlace({ skipSave: true, skipRender: true });
    {
      const priorityTargets = [];
      if (typeof appState.botAvatarData === 'string' && appState.botAvatarData.startsWith('@img:')) {
        priorityTargets.push({ u: appState.botAvatarData, apply: u => { appState.botAvatarData = u; } });
      }
      const scList = Array.isArray(appState.scenarios) ? appState.scenarios : [];
      const limit = Math.min(60, scList.length);
      for (let i = 0; i < limit; i++) {
        const sc = scList[i];
        if (sc && typeof sc.imageUrl === 'string' && sc.imageUrl.startsWith('@img:')) {
          priorityTargets.push({ u: sc.imageUrl, apply: u => { sc.imageUrl = u; } });
        }
      }
      if (priorityTargets.length && typeof ensureLocalUrl === 'function') {
        const hashes = [...new Set(priorityTargets.map(t => t.u.slice(5)).filter(Boolean))];
        const CONCURRENCY = 6;
        let idx = 0;
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, hashes.length) }, async () => {
          while (idx < hashes.length) await ensureLocalUrl(hashes[idx++]);
        }));
        if (typeof hashToUrl !== 'undefined') {
          priorityTargets.forEach(t => {
            const resolved = hashToUrl.get(t.u.slice(5));
            if (resolved) t.apply(resolved);
          });
        }
      }
    }
    primeScenarioSigs();
    if (typeof requestImage === 'function' && typeof appState.botAvatarData === 'string' && appState.botAvatarData.startsWith('@img:')) {
      requestImage(appState.botAvatarData.slice(5));
    }
    try { if (window.CommonAssets && typeof window.CommonAssets.invalidate === 'function') window.CommonAssets.invalidate(); } catch (_) { }
    try {
      if (window.CCF && CCF.assets) {
        if (typeof CCF.assets.invalidateUnified === 'function') CCF.assets.invalidateUnified(null, true);
        if (typeof CCF.assets.invalidateUsage === 'function') CCF.assets.invalidateUsage();
      }
    } catch (_) { }
    saveState(false, { skipCloud: !!(opts && opts.fromCloud) });
    if (!isInSaveBatch()) {
      populateScenarioDBSelect(); renderDBView(); renderHistoryTable(); renderChannelConfigList(); renderChannelCheckboxes(); updateTagCheckboxes();
      if (typeof loadSettingsToUI === 'function') loadSettingsToUI();
      if (typeof loadBotAvatarToUI === 'function') loadBotAvatarToUI();
      if (typeof renderSidebarTags === 'function') renderSidebarTags();
      if (typeof renderGalleryAll === 'function') renderGalleryAll();
      if (window.CCF && CCF.library && typeof CCF.library.restore === 'function') CCF.library.restore();
      if (window.CCF && typeof CCF.onCloudSyncApplied === 'function') CCF.onCloudSyncApplied();
      if (window.CloudSync && typeof window.CloudSync.renderSettingsUI === 'function') window.CloudSync.renderSettingsUI();
    }
    if (window.AppHistory && typeof window.AppHistory.syncBaseline === 'function') {
      try { window.AppHistory.syncBaseline({ forceFull: true }); } catch (_) { }
    }
  };
  async function exportData() {
    const fullState = await buildFullExportState();
    const o = JSON.parse(serializeState(fullState)); await persistChain;
    let json = JSON.stringify(o); const map = new Map();
    for (const m of json.matchAll(/@img:([a-z0-9]+)/g)) if (!map.has(m[1])) map.set(m[1], await window.idbImageDataUrl(m[1]));
    json = json.replace(/@img:([a-z0-9]+)/g, (m, h) => map.get(h) || m);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = "discord_forum_tool_backup.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function exportPreV3Backup() {   // v3移行の直前に退避した元データを、通常のバックアップ(JSON)として書き出す
    let raw = await window.idbGetRaw('state_backup_pre_v3') || await window.idbGetRaw('state_backup_corrupt');
    if (!raw) return toast('移行前のバックアップはありません（この端末では移行が行われていません）');
    let json = typeof raw === 'string' ? raw : JSON.stringify(raw); const map = new Map();
    for (const m of json.matchAll(/@img:([a-z0-9]+)/g)) if (!map.has(m[1])) map.set(m[1], await window.idbImageDataUrl(m[1]));
    json = json.replace(/@img:([a-z0-9]+)/g, (m, h) => map.get(h) || m);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'discord_forum_tool_backup_pre_v3.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function importData(e) {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => { (async () => {
      let parsed; try { parsed = sanitizeImported(JSON.parse(evt.target.result)); } catch (err) { e.target.value = ''; return toast('❌ エラー: 読み込めませんでした'); }
      e.target.value = ''; if (!parsed) return toast('❌ ファイルの形式が異なります。');
      const baseFull = await buildFullExportState();
      const base = JSON.parse(serializeState(baseFull));
      const { merged, summary: S } = mergeBackupInto(base, parsed);
      const choice = await appChoice('「' + file.name + '」の読み込み方を選んでください。\n\n【統合（追加・更新）】今のデータはそのままに、ファイルの内容を追加・更新します。\n' + mergeSummaryText(S).replace(/^/gm, '　') + '\n※設定（Bot名・アイコン・記号など）は今のままです。\n\n【置き換える】今のデータをファイルの内容で置き換えます。\n（どちらも、今のデータはバックアップとして残ります）',
        [{ label: '統合（追加・更新）', value: 'merge', kind: 'primary' }, { label: '置き換える', value: 'replace', kind: 'danger' }, { label: 'キャンセル', value: null }], { title: 'JSONの読み込み' });
      if (!choice) return;
      const oldBackupJson = serializeState(baseFull);
      if (oldBackupJson) await window.idbSetRaw('state_backup', oldBackupJson);
      if (choice === 'merge') {
        await runInSaveBatch(async () => {
          await window.applyMergedState({
            scenarios: merged.scenarios,
            channels: merged.channels,
            history: merged.history,
            deletedScenarios: merged.deletedScenarios,
            deletedChannels: merged.deletedChannels,
            historyClearedAt: merged.historyClearedAt || base.historyClearedAt,
            formats: merged.formats,
            imageCategories: merged.imageCategories,
            commonCats: merged.commonCats,
            imageAssets: merged.imageAssets,
            unlinkedCcfRooms: merged.unlinkedCcfRooms,
            unlinkedCcfActiveRoomId: merged.unlinkedCcfActiveRoomId,
            tagPresets: mergeTagNames(appState.tagPresets, parsed.tagPresets)
          });
        }, { forceRefresh: true });
        renderChannelConfigList(); renderChannelCheckboxes(); updateTagCheckboxes();
        if (typeof loadSettingsToUI === 'function') loadSettingsToUI();
        if (typeof loadBotAvatarToUI === 'function') loadBotAvatarToUI();
        if (window.CCF && CCF.library && typeof CCF.library.restore === 'function') CCF.library.restore();
        if (window.CCF && typeof CCF.onCloudSyncApplied === 'function') CCF.onCloudSyncApplied();
        if (window.CloudSync && typeof window.CloudSync.renderSettingsUI === 'function') window.CloudSync.renderSettingsUI();
        return toast('✅ 統合しました（シナリオ 追加' + S.scenAdded + '・更新' + S.scenUpdated + '／チャンネル 追加' + S.chAdded + '・更新' + S.chUpdated + '）');
      }
      _suppressDiskSaveOnUnload = true;
      const sanitized = typeof sanitizeStateObjectForDisk === 'function' ? sanitizeStateObjectForDisk(parsed) : parsed;
      (Array.isArray(sanitized.scenarios) ? sanitized.scenarios : []).forEach(sc => {
        if (!sc) return;
        if (!sc.id) sc.id = uid();
        sc._detailHydrated = true;
        if (typeof computeScenarioUsedAssetIds === 'function') {
          sc.usedAssetIds = computeScenarioUsedAssetIds(sc, sanitized.imageAssets);
        }
      });
      await persistChain;
      if (IS_ELECTRON && fs && DATA_ROOT) {
        try { await rotateDiskBackups(true); } catch (diskErr) { logSoft('importData rotate', diskErr); }
      }
      await replaceSplitStorageFromFullState(sanitized);
      try { localStorage.setItem('discord_forum_tool_dirty', '1'); } catch (x) { logSoft('importData', x); }
      toast('✅ 設定データを復元しました。'); setTimeout(() => location.reload(), 1200);
    })(); };
    reader.readAsText(file);
  }

  function renderDBView() {
    const filter = document.getElementById('dbFilterStatus').value; const sortOrder = document.getElementById('dbSortOrder').value;
    renderDBChannelFilter();
    const terms = parseQuery(document.getElementById('dbSearchInput').value), chf = (document.getElementById('dbFilterChannel') || {}).value || '';
    const selTagKeys = (typeof dbTagSel !== 'undefined' && dbTagSel.size && typeof tagKey === 'function') ? new Set([...dbTagSel].map(tagKey)) : null;
    let filtered = appState.scenarios.map((sc, index) => ({ ...sc, index })).filter(sc => {
      const isP = sc.postedChannels && sc.postedChannels.length > 0;
      if (filter === 'unposted' && isP) return false; if (filter === 'posted' && !isP) return false; if (filter === 'fav' && !sc.favorite) return false;
      if (chf && !(sc.postedChannels || []).includes(chf.slice(2))) return false;
      if (selTagKeys && !(sc.tags || []).some(t => selTagKeys.has(tagKey(t)))) return false;   // サイドバーの絞り込みタグ
      return matchQuery(sc, terms);
    });
    { const rc = document.getElementById('dbResultCount'); if (rc) rc.textContent = (terms.length || chf || filter !== 'all' || (typeof dbTagSel !== 'undefined' && dbTagSel.size)) ? `${filtered.length} / ${appState.scenarios.length} 件` : ''; }

    if (sortOrder === 'unposted_first') filtered.sort((a, b) => { const aP = a.postedChannels && a.postedChannels.length > 0, bP = b.postedChannels && b.postedChannels.length > 0; if (aP === bP) return b.index - a.index; return aP ? 1 : -1; });
    else if (sortOrder === 'title') filtered.sort((a, b) => (a.title || "").localeCompare(b.title || "", 'ja')); else filtered.sort((a, b) => b.index - a.index);

    if ((document.getElementById('dbFavFirst') || { checked: true }).checked) filtered.sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));   // お気に入りを先頭へ（各グループ内は選んだ並び順のまま）
    const _sig = [filter, sortOrder, chf, terms.join(' ')].join('|'); if (_sig !== dbSig) { dbSig = _sig; dbLimit = 60; }
    const shown = filtered.slice(0, dbLimit);
    { const mw = document.getElementById('dbMoreWrap'); if (mw) { mw.innerHTML = ''; if (filtered.length > shown.length) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary'; b.textContent = `さらに表示（${shown.length} / ${filtered.length}件）`; b.onclick = () => { dbLimit += 60; renderDBView(); }; mw.appendChild(b); } } }
    const total = appState.scenarios.length; const posted = appState.scenarios.filter(s => s.postedChannels && s.postedChannels.length > 0).length;
    document.getElementById('totalScenarioCount').innerText = total; document.getElementById('postedScenarioCount').innerText = posted; document.getElementById('unpostedScenarioCount').innerText = total - posted;

    if (dbViewMode === 'card') {
      document.getElementById('dbTableContainer').style.display = 'none'; const container = document.getElementById('dbCardContainer'); container.style.display = 'grid'; container.innerHTML = "";
      shown.forEach(sc => {
        const isP = sc.postedChannels && sc.postedChannels.length > 0;
        const card = document.createElement('div'); card.className = "scenario-db-card";
        card.innerHTML = `<div class="scenario-card-thumb-wrap">${sc.imageUrl ? `<img ${imgAttr(sc.imageUrl)} class="scenario-card-thumb" loading="lazy">` : `<div class="scenario-card-thumb-placeholder">📁</div>`}</div>
          <div class="scenario-card-body"><div>
            <div class="scenario-card-tags">${sc.system ? `<span class="scenario-badge system">${escapeHTML(sc.system)}</span>` : ''}${sc.playerCount ? `<span class="scenario-badge">${escapeHTML(sc.playerCount)}</span>` : ''}${sc.playTime ? `<span class="scenario-badge time">🕒 ${escapeHTML(sc.playTime)}</span>` : ''}</div>
            <div class="scenario-card-title"><span class="fav-star${sc.favorite ? ' on' : ''}" data-act="fav" data-id="${escapeHTML(sc.id)}" role="button" tabindex="0" aria-pressed="${!!sc.favorite}" title="${sc.favorite ? 'お気に入りを解除' : 'お気に入りに追加'}">${sc.favorite ? '★' : '☆'}</span>${escapeHTML(sc.title)}</div>${safeUrl(sc.shopUrl) ? `<a href="${escapeHTML(safeUrl(sc.shopUrl))}" target="_blank" rel="noopener noreferrer" style="font-size:0.75rem; color:var(--dc-accent);">🔗 ショップを開く</a>` : ''}
          </div>
          <div class="scenario-card-footer">${isP ? `<span class="badge badge-posted badge-click" data-act="status" data-id="${escapeHTML(sc.id)}" title="クリックで投稿状態を変更">✓ 投稿済 (${sc.postedChannels.length}) ✎</span>` : `<span class="badge badge-unposted badge-click" data-act="status" data-id="${escapeHTML(sc.id)}" title="クリックで投稿状態を変更">未投稿 ✎</span>`}
            <div style="display:flex; gap:4px;"><button type="button" class="btn-sort db-cloud-pin-btn${sc.cloudKeepAssets ? ' on' : ''}" data-cloud-keep="${escapeHTML(sc.id)}" title="${sc.cloudKeepAssets ? '☁️ クラウド保管ON（クリックで解除）' : '☁️ このシナリオの素材をクラウド保管対象にする'}">☁️</button><button class="btn-sort" data-act="load" data-id="${escapeHTML(sc.id)}" style="padding:4px 8px; font-weight:bold;">📤 呼出</button><button class="btn-sort" data-act="edit" data-id="${escapeHTML(sc.id)}" style="padding:4px 8px;">✏️ 編集</button><button class="btn-sort btn-danger" data-act="del" data-id="${escapeHTML(sc.id)}" style="padding:4px 8px;">🗑️</button></div>
          </div></div>`;
        card.dataset.sid = sc.id; container.appendChild(card);
      });
    } else {
      document.getElementById('dbCardContainer').style.display = 'none'; const tbody = document.getElementById('dbTableBody'); document.getElementById('dbTableContainer').style.display = 'block'; tbody.innerHTML = ""; const rows = [];
      shown.forEach(sc => {
        const isP = sc.postedChannels && sc.postedChannels.length > 0;
        const pTags = isP ? sc.postedChannels.map((id, ci) => {
          const inf = (sc.postedInfo || {})[id] || {}, tg = inf.tags || [], nm = postedLabel(sc, id);
          return `<span class="badge" title="${escapeHTML(nm + (tg.length ? ' / タグ: ' + tg.join(', ') : ''))}" style="background:#4e5058; display:inline-flex; align-items:center;">${escapeHTML(nm)}${tg.length ? `<span class="status-tags">#${escapeHTML(tg.join(' #'))}</span>` : ''}<span style="margin-left:6px; cursor:pointer; color:var(--dc-red);" data-act="unpost" data-id="${escapeHTML(sc.id)}" data-ci="${ci}" title="未投稿にする">✕</span></span>`;
        }).join('') : '';
        const sid = escapeHTML(sc.id);
        rows.push(`<tr data-sid="${sid}"><td>${sc.imageUrl ? `<img ${imgAttr(sc.imageUrl)} class="db-thumb" loading="lazy">` : `<div class="db-thumb-placeholder">📁</div>`}</td>
          <td class="db-title"><span class="fav-star${sc.favorite ? ' on' : ''}" data-act="fav" data-id="${escapeHTML(sc.id)}" role="button" tabindex="0" aria-pressed="${!!sc.favorite}" title="${sc.favorite ? 'お気に入りを解除' : 'お気に入りに追加'}">${sc.favorite ? '★' : '☆'}</span>${escapeHTML(sc.title)}${safeUrl(sc.shopUrl) ? `<br><a href="${escapeHTML(safeUrl(sc.shopUrl))}" target="_blank" rel="noopener noreferrer" style="font-size:0.75rem; color:var(--dc-accent); font-weight:normal;">🔗 ショップ</a>` : ''}</td>
          <td>${escapeHTML(sc.system || '-')}</td><td>${escapeHTML(sc.playerCount || '-')} / ${escapeHTML(sc.playTime || '-')}</td>
          <td>${isP ? `<span class="badge badge-posted badge-click" data-act="status" data-id="${sid}" title="クリックで投稿状態を変更">✓ 投稿済 ✎</span>` : `<span class="badge badge-unposted badge-click" data-act="status" data-id="${sid}" title="クリックで投稿状態を変更">未投稿 ✎</span>`}</td>
          <td><div class="db-ch-list">${pTags || '-'}</div></td>
          <td><div class="db-actions"><button type="button" class="btn-sort db-cloud-pin-btn${sc.cloudKeepAssets ? ' on' : ''}" data-cloud-keep="${sid}" title="${sc.cloudKeepAssets ? '☁️ クラウド保管ON' : '☁️ クラウド保管ONにする'}">☁️</button><button class="btn-sort" data-act="load" data-id="${sid}">📤 呼出</button><button class="btn-sort" data-act="edit" data-id="${sid}">✏️ 編集</button><button class="btn-sort" data-act="status" data-id="${sid}">📌 状態</button><button class="btn-sort btn-danger" data-act="del" data-id="${sid}">🗑️ 削除</button></div></td></tr>`);
      });
      tbody.innerHTML = rows.join('');
    }
  }

  async function deleteScenarioDB(idx) {
    const _id = (appState.scenarios[idx] || {}).id;
    if (await appConfirm('このシナリオをデータベースから完全に削除しますか？', { okText: '削除', danger: true })) {
      const i2 = appState.scenarios.findIndex(s => s.id === _id); if (i2 < 0) return;
      const removed = appState.scenarios.splice(i2, 1)[0];
      (appState.deletedScenarios = appState.deletedScenarios || {})[_id] = nowTs();
      markScenarioDeleted(_id);
      saveState(); populateScenarioDBSelect(); renderDBView();
      if (typeof cleanupUnusedImages === 'function') cleanupUnusedImages();
      if (window.CCF && CCF.onScenarioDeleted) { try { CCF.onScenarioDeleted(String(_id), removed); } catch (e) { logSoft('deleteScenarioDB', e); } }
    }
  }

  function renderHistoryTable() {
    const el = document.getElementById('historySearchInput'), terms = parseQuery(el ? el.value : '');
    const all = [...appState.history].reverse();
    const list = terms.length ? all.filter(h => { const hay = normSearch([fmtDate(h.date), h.title, h.channels, h.tags, Object.keys(h.threadLinks || {}).join(' ')].join('\n')); return terms.every(t => hay.includes(t)); }) : all;
    document.getElementById('historyTableBody').innerHTML = list.map(h => `<tr><td>${escapeHTML(fmtDate(h.date))}</td><td>${escapeHTML(h.title)}</td><td>${escapeHTML(h.channels)}</td><td>${escapeHTML(h.tags || '-')}</td><td>${threadLinksHtml(h)}</td></tr>`).join('')
      || `<tr><td colspan="5" style="text-align:center; color:var(--dc-text-muted);">${all.length ? '該当する履歴がありません' : '履歴はまだありません'}</td></tr>`;
    const rc = document.getElementById('historyResultCount'); if (rc) rc.textContent = terms.length ? `${list.length} / ${all.length} 件` : `${all.length} 件`;
  }
  async function clearHistory() { if (await appConfirm('投稿履歴をすべて消去しますか？', { okText: '消去', danger: true })) { appState.history = []; appState.historyClearedAt = nowTs(); saveState(); renderHistoryTable(); } }

  let _posting = false;   // 確認ダイアログ中の連打などによる二重投稿を防ぐ
  async function handlePost(e) {
    if (_posting) { if (e && e.preventDefault) e.preventDefault(); return; }
    _posting = true;
    try { await handlePostGuarded(e); } finally { _posting = false; }
  }
  async function handlePostGuarded(e) {
    try {
      if (typeof currentScenarioId !== 'undefined' && currentScenarioId) {
        await ensureScenarioHydrated(currentScenarioId);
      }
      await handlePostInner(e);
    }
    catch (err) {
      console.error(err);
      const b = document.getElementById('submitBtn'); if (b) { b.disabled = false; b.innerText = "🚀 Discordフォーラムに投稿する"; }
      toast('❌ 投稿中にエラーが発生しました: ' + (err && err.message || err));
    }
  }

  // ---- 「Discord投稿・編集」シナリオ選択・コピー前のオンデマンドハイドレーション ----
  let _loadScHydrateSeq = 0;
  if (typeof loadScenarioFromDB === 'function') {
    const _origLoadScenarioFromDB = loadScenarioFromDB;
    loadScenarioFromDB = function (idx) {
      if (idx === '' || idx == null) return _origLoadScenarioFromDB(idx);
      const _k = String(idx);
      let _i = (appState.scenarios || []).findIndex(s => s && String(s.id) === _k);
      if (_i < 0 && /^\d+$/.test(_k)) _i = Number(_k);
      const sc = appState.scenarios && appState.scenarios[_i];
      if (sc && sc._detailHydrated === false) {
        ensureScenarioHydratedSync(sc.id);
        if (sc._detailHydrated === false) {
          const reqSeq = ++_loadScHydrateSeq;
          return ensureScenarioHydrated(sc.id).then(() => {
            if (reqSeq !== _loadScHydrateSeq) return;
            return _origLoadScenarioFromDB(sc.id);
          });
        }
      }
      return _origLoadScenarioFromDB(idx);
    };
    window.loadScenarioFromDB = loadScenarioFromDB;
  }
  if (typeof copyPostContent === 'function') {
    const _origCopyPostContent = copyPostContent;
    copyPostContent = async function () {
      if (typeof currentScenarioId !== 'undefined' && currentScenarioId) {
        await ensureScenarioHydrated(currentScenarioId);
      }
      return await _origCopyPostContent();
    };
    window.copyPostContent = copyPostContent;
  }

  // ---- 2層データ構造対応 appInit（初回自動退避＆自動分割移行・以降は軽量インデックス優先読込） ----
  async function appInit() {
    let saved = null;
    let loadedFromSplitIndex = false;
    let needsSplitMigration = false;
    let legacyRawForBackup = null;
    await new Promise(r => setTimeout(r, 0));

    if (IS_ELECTRON && fs && DATA_ROOT) {
      const indexFile = path.join(DATA_ROOT, INDEX_STATE_FILENAME);
      const autoFile = path.join(DATA_ROOT, 'autosave_state.json');
      try {
        if (fs.existsSync(indexFile)) {
          saved = await fs.promises.readFile(indexFile, 'utf8');
          loadedFromSplitIndex = true;
        }
      } catch (e) { logSoft('appInit index read', e); }

      if (!saved) {
        try {
          if (fs.existsSync(autoFile)) {
            // 初回2層移行前：元の autosave_state.json を削除せず backup_before_split_v2.json として別名退避（既にあれば上書きしない）
            const preSplitBackup = path.join(DATA_ROOT, PRE_SPLIT_BACKUP_FILENAME);
            try {
              if (!fs.existsSync(preSplitBackup)) {
                await fs.promises.copyFile(autoFile, preSplitBackup);
              }
            } catch (bkErr) { logSoft('appInit pre-split backup copy', bkErr); }
            saved = await fs.promises.readFile(autoFile, 'utf8');
            legacyRawForBackup = saved;
            needsSplitMigration = true;
          }
        } catch (e) { logSoft('appInit disk read', e); }
      }
    }

    if (!saved) {
      try {
        const splitFlag = await window.idbGetRaw(SPLIT_MIGRATED_KV_KEY);
        const idxRaw = await window.idbGetRaw(INDEX_STATE_KV_KEY);
        if (splitFlag && idxRaw) {
          saved = idxRaw;
          loadedFromSplitIndex = true;
        }
      } catch (e) { logSoft('appInit idb index read', e); }
    }
    if (!saved) {
      try {
        const legacyIdb = await window.idbGetRaw('state');
        if (legacyIdb) {
          saved = legacyIdb;
          legacyRawForBackup = legacyIdb;
          needsSplitMigration = true;
        }
      } catch (e) { console.error(e); }
    }
    if (!saved) {
      const legacyLs = localStorage.getItem('discord_forum_tool_data_v1'); // 旧バージョンからの引き継ぎ
      if (legacyLs) {
        saved = legacyLs;
        legacyRawForBackup = legacyLs;
        needsSplitMigration = true;
      }
    }

    let stateCorrupt = false;
    if (saved) {
      try {
        appState = repairLoadedState(Object.assign(appState, JSON.parse(saved)), { isIndex: loadedFromSplitIndex });
      } catch (e) {
        stateCorrupt = true; logSoft('appInit parse', e);
        try { await window.idbSetRaw('state_backup_corrupt', saved); } catch (x) { logSoft('appInit backup', x); }
      }
    } else {
      // 新規起動時（サンプルシナリオ）
      (appState.scenarios || []).forEach(sc => { if (sc) sc._detailHydrated = true; });
    }
    if (stateCorrupt) setTimeout(() => toast('⚠️ 保存データを読み込めませんでした。元のデータは退避してあります（設定タブの「🕰 移行前データをJSONで書き出し」から取り出せます）'), 1200);

    const hydrateBootCovers = async st => {
      if (!st || typeof st !== 'object') return;
      const initRefs = new Set();
      if (typeof st.botAvatarData === 'string' && st.botAvatarData.startsWith('@img:')) {
        initRefs.add(st.botAvatarData.slice(5));
      }
      const topScs = Array.isArray(st.scenarios) ? st.scenarios.slice(0, 60) : [];
      for (const sc of topScs) {
        if (sc && typeof sc.imageUrl === 'string' && sc.imageUrl.startsWith('@img:')) {
          initRefs.add(sc.imageUrl.slice(5));
        }
      }
      if (!initRefs.size) return;
      const refList = [...initRefs];
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(6, refList.length) }, async () => {
        while (idx < refList.length) await ensureLocalUrl(refList[idx++]);
      }));
      if (typeof st.botAvatarData === 'string' && st.botAvatarData.startsWith('@img:')) {
        const u = hashToUrl.get(st.botAvatarData.slice(5));
        if (u) st.botAvatarData = u;
      }
      for (const sc of topScs) {
        if (sc && typeof sc.imageUrl === 'string' && sc.imageUrl.startsWith('@img:')) {
          const u = hashToUrl.get(sc.imageUrl.slice(5));
          if (u) sc.imageUrl = u;
        }
      }
    };
    try {
      await hydrateBootCovers(appState);
      if (!loadedFromSplitIndex && (saved || '').replace(/"botAvatarData":"[^"]*"/, '').includes('data:image/')) {   // 旧形式（画像が状態に埋まっている）を移行
        const o = JSON.parse(serializeState(appState)); await persistChain; await hydrateBootCovers(o); appState = o;
        (appState.scenarios || []).forEach(sc => { if (sc) sc._detailHydrated = true; });
        needsSplitMigration = true;
      }
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch (e) { console.error(e); }

    appState.formatConfig = { ...defaultFormatConfig, ...(appState.formatConfig || {}) };
    const _prevSchema = appState.schemaVersion || 0;
    { const el = document.getElementById('maxAttachMB'); if (el) el.value = Number(appState.maxAttachMB) > 0 ? appState.maxAttachMB : 9.5; }
    if (_prevSchema < 3 && saved) { try { await window.idbSetRaw('state_backup_pre_v3', saved); } catch (e) { logSoft('appInit', e); } }
    appState.schemaVersion = 3;
    if (!Array.isArray(appState.history)) appState.history = [];
    appState.scenarios.forEach(x => {
      if (!x.id) x.id = uid();
      if ('rostrite' in x) { if (x.lostRate === undefined) x.lostRate = x.rostrite; delete x.rostrite; }
      if (x._detailHydrated !== false) {
        x.imageCategories = sanitizeCats(x.imageCategories, DEFAULT_SCENARIO_CATS);
      }
    });

    ensureChannelIds(); appState.scenarios.forEach(normalizePosted);
    if (!loadedFromSplitIndex && _prevSchema < 3) { appState.scenarios.forEach(migrateScenarioBlocks); needsSplitMigration = true; }
    if (!loadedFromSplitIndex && typeof migrateSubItemUnderlineV1 === 'function' && migrateSubItemUnderlineV1(appState)) {
      needsSplitMigration = true;
    }
    if (typeof normalizeAllScenariosSystemData === 'function' && normalizeAllScenariosSystemData(appState)) {
      if (loadedFromSplitIndex) saveState(false, { skipDetailEdited: true });
      else needsSplitMigration = true;
    }

    // 初回2層自動分割移行の実行（Electron + IndexedDB 両対応）
    if (needsSplitMigration && !stateCorrupt) {
      try {
        if (legacyRawForBackup) {
          const existingPreBk = await window.idbGetRaw(PRE_SPLIT_BACKUP_KV_KEY);
          if (!existingPreBk) await window.idbSetRaw(PRE_SPLIT_BACKUP_KV_KEY, legacyRawForBackup);
        }
        (appState.scenarios || []).forEach(sc => {
          if (!sc || sc._detailHydrated === false) return;
          if (typeof computeScenarioUsedAssetIds === 'function') {
            sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
          }
        });
        await persistChain;
        await replaceSplitStorageFromFullState(appState);
        appState.splitStorageVersion = 2;
        // 移行直後にメモリ上の詳細フィールドを解放し、軽量インデックス状態で開始する
        if (typeof SCENARIO_DETAIL_KEYS !== 'undefined') {
          (appState.scenarios || []).forEach(sc => {
            if (!sc) return;
            for (let i = 0; i < SCENARIO_DETAIL_KEYS.length; i++) {
              delete sc[SCENARIO_DETAIL_KEYS[i]];
            }
            sc._detailHydrated = false;
          });
        }
        console.info('[splitStorage] 2層データ構造（index_state + scenarios/）への自動分割移行が完了しました');
      } catch (migErr) {
        console.error('[splitStorage] 自動分割移行に失敗しました（旧データは保護されています）:', migErr);
      }
    }

    primeScenarioSigs();   // v3: ブロックを正とする構造へ移行
    await restoreDraft();
    if (typeof currentScenarioId !== 'undefined' && currentScenarioId) {
      try { await ensureScenarioHydrated(currentScenarioId); } catch (e) { logSoft('appInit.hydrateCurrent', e); }
    }
    if (typeof window !== 'undefined' && window.__migratedSubItemUnderlineThisBoot) {
      window.__migratedSubItemUnderlineThisBoot = false;
      const migrateArr = blocks => {
        let changed = false;
        (Array.isArray(blocks) ? blocks : []).forEach(b => {
          if (!b || !Array.isArray(b.subItems)) return;
          b.subItems.forEach(si => {
            if (!si || typeof si !== 'object') return;
            if (typeof isSubSplit === 'function' ? isSubSplit(si) : (si.type === 'split' || si.type === 'divider')) return;
            if (typeof isSubImage === 'function' ? isSubImage(si) : (si.type === 'image')) return;
            if (si.style !== 'underline') { si.style = 'underline'; changed = true; }
          });
        });
        return changed;
      };
      let draftChanged = migrateArr(blockOrder);
      if (typeof secretHOs !== 'undefined' && Array.isArray(secretHOs)) {
        secretHOs.forEach(h => { if (h && migrateArr(h.blocks)) draftChanged = true; });
      }
      if (draftChanged && typeof saveDraft === 'function') saveDraft();
    }
    { const ls = blockOrder.find(b => b.id === 'shopUrl'), lt = blockOrder.find(b => b.id === 'trailer');   // 旧形式の下書きに残った項目を上部の入力欄へ移す
      const su = document.getElementById('topShopUrl'), tr = document.getElementById('topTrailer');
      if (ls && ls.val && !su.value) su.value = ls.val; if (lt && lt.val && !tr.value) tr.value = lt.val;
      blockOrder = blockOrder.filter(b => b.id !== 'shopUrl' && b.id !== 'trailer'); }
    blockOrder.forEach(b => { if (!b.decorStyle) b.decorStyle = 'default'; });
    { const sb = blockOrder.find(b => b.id === 'summary_container'); if (sb && (sb.keyName === undefined || sb.keyName === null)) sb.keyName = 'シナリオ概要'; }
    loadFormatConfigToUI(); loadSettingsToUI(); loadBotAvatarToUI(); renderChannelCheckboxes(); updateTagCheckboxes();
    populateScenarioDBSelect(); renderDBView(); renderHistoryTable();
    renderBlockUI(); renderPreview();
    if (typeof wirePostCardAccordions === 'function') wirePostCardAccordions();
    if (typeof updateChannelTagSummary === 'function') updateChannelTagSummary();
    updateEditScenarioBanner();
    if (typeof initPostDocViewer === 'function') initPostDocViewer();
  }

  let _usedAssetBackfillStarted = false;
  async function backfillMissingUsedAssetIds() {
    if (_usedAssetBackfillStarted) return 0;
    _usedAssetBackfillStarted = true;
    if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios) || typeof computeScenarioUsedAssetIds !== 'function') return 0;
    const targets = appState.scenarios.filter(sc => sc && sc.id != null && !Array.isArray(sc.usedAssetIds));
    if (!targets.length) return 0;
    let updated = 0;
    const CHUNK = 10;
    for (let i = 0; i < targets.length; i += CHUNK) {
      const slice = targets.slice(i, i + CHUNK);
      let idbAll = null;
      if (!(IS_ELECTRON && fs && DATA_ROOT) && slice.some(sc => sc._detailHydrated === false)) {
        try { idbAll = await idbGetAllScenarioDetailsMap(); } catch (_) { idbAll = null; }
      }
      for (let j = 0; j < slice.length; j++) {
        const sc = slice[j];
        if (!sc || Array.isArray(sc.usedAssetIds)) continue;
        if (sc._detailHydrated !== false) {
          sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
          updated++;
        } else {
          let det = null;
          if (IS_ELECTRON && fs && DATA_ROOT) {
            det = await readScenarioDetailAsync(sc.id);
          } else if (idbAll) {
            const raw = idbAll.get(String(sc.id));
            if (raw) { try { det = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { } }
          }
          if (det && typeof det === 'object') {
            const temp = Object.assign({}, sc, det, { _detailHydrated: true });
            sc.usedAssetIds = computeScenarioUsedAssetIds(temp);
          } else {
            sc.usedAssetIds = [];
          }
          updated++;
        }
        if (typeof scSigs !== 'undefined' && typeof sigOf === 'function') scSigs.set(sc.id, sigOf(sc));
      }
      if (i + CHUNK < targets.length) {
        await new Promise(r => setTimeout(r, 16));
      }
    }
    if (updated > 0) {
      bumpUsedAssetLookupVer();
      saveState(true, { skipCloud: true, skipDetailEdited: true });
      try {
        if (window.CCF && CCF.assets && typeof CCF.assets.invalidateUsage === 'function') CCF.assets.invalidateUsage();
      } catch (_) { }
    }
    return updated;
  }
  window.backfillMissingUsedAssetIds = backfillMissingUsedAssetIds;
  if (typeof window !== 'undefined' && window.appReady && typeof window.appReady.then === 'function') {
    window.appReady.then(() => {
      setTimeout(() => { void backfillMissingUsedAssetIds(); }, 2500);
      setTimeout(() => {
        if (typeof window.rebuildHighResThumbsAsync === 'function') {
          const runThumbMigration = () => { void window.rebuildHighResThumbsAsync({ silent: true }); };
          if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(runThumbMigration, { timeout: 3000 });
          } else {
            runThumbMigration();
          }
        }
      }, 5000);
    });
  }

  // =====================================================================
  // ☁️ クラウド連携 STEP 1 & 2：Google Drive API (方式A) & カスタムフォルダ (方式B)
  //    2段階オンデマンド取得・オフラインピン留め・キャッシュ解放・未使用整理・3世代復元・直接出力
  // =====================================================================
  (function () {
    'use strict';
    const LOCAL_CS_KEY = 'taku_kobo_cloud_settings_v1';
    const GDRIVE_TOKEN_KEY = 'taku_gdrive_token_v1';
    const GDRIVE_FOLDERS_KEY = 'taku_gdrive_folders_v1';
    const EXPECTED_FIREBASE_PROJECT_ID = 'taku-kobo';
    (function clearStaleFirebaseDriveCache() {
      try {
        const rawCfg = localStorage.getItem('taku_kobo_firebase_config');
        if (rawCfg) {
          const parsed = JSON.parse(rawCfg);
          if (parsed && parsed.projectId && parsed.projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
            localStorage.removeItem('taku_kobo_firebase_config');
            localStorage.removeItem(GDRIVE_TOKEN_KEY);
            localStorage.removeItem(GDRIVE_FOLDERS_KEY);
          }
        }
      } catch (_) {}
    })();
    const OFFLINE_PINS_KEY = 'taku_offline_pinned_v1';
    const QUEUE_KV_KEY = 'cloud_upload_queue_v1';
    const SHA_CACHE_KV_KEY = 'cloud_sha256_cache_v1';
    const MANIFEST_KV_KEY = 'cloud_manifest_cache_v1';
    const IDB_ASSET_META_KV_KEY = 'cloud_idb_asset_index_v1';
    const BACKUP_ROTATE_THROTTLE_MS = 30 * 60 * 1000;
    const BACKUP_FORCE_MIN_INTERVAL_MS = 5 * 60 * 1000;
    const DRIVE_ROOT_NAME = '卓倉庫_クラウド同期';
    const DRIVE_SUBS = ['meta', 'assets', 'backups', 'exports'];
    const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
    const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

    let gdriveToken = '';
    let gdriveTokenAt = 0;
    let gdriveTokenExpiresAt = 0;
    let gdriveEmail = '';
    let gdriveNeedsReauth = false;
    let currentAuthUser = null;
    let folderIds = null; // { root, meta, assets, backups, exports }
    let lastFolderVerifyAt = 0;
    let driveFoldersJustRecreated = false;
    let ensureFoldersPromise = null;
    const FOLDER_VERIFY_TTL_MS = 5 * 60 * 1000;
    const LOCAL_THUMBS_HASH_KEY = 'taku_local_thumbs_hash_v1';
    const REMOTE_MANIFEST_SIG_KEY = 'taku_remote_manifest_sig_v1';
    const REMOTE_STATE_META_SIG_KEY = 'taku_remote_state_meta_sig_v1';
    const LAST_SYNCED_META_HASH_KEY = 'taku_last_synced_meta_hash_v1';
    let cloudUploadQueue = [];
    let queueLoaded = false;
    let queueResetGen = 0;
    let draining = false;
    let drainPromise = null;
    let manualSyncRunning = false;
    let pullMetaRunning = 0;
    let prepareSyncRunning = 0;
    const syncIdleListeners = new Set();
    let tokenRefreshPromise = null;
    let syncScheduleTimer = null;
    let shaCache = null; // Map<string, { sha256, mime, compressed, size, mtime }>
    let pathToShaMap = new Map(); // refKey/path -> { sha256, name, mime, size }
    let remoteManifest = {}; // sha256 -> { name, mime, size, isThumb, scenarioId }
    let refToSha = {}; // refKey -> { fullSha, thumbSha, name, mime, size, scenarioId }
    let scenarioAssets = {}; // scenarioId -> [{ sha256, name, mime, size, kind, refKey, rel, isThumb }]
    let packManifest = {}; // packKey -> { packName, packHash, packType, scenarioId, updatedAt, itemCount, totalSize }
    let remoteThumbsPackHash = '';
    let unpackedThumbsPackSig = (() => { try { return localStorage.getItem('taku_unpacked_thumbs_sig_v1') || ''; } catch (_) { return ''; } })();
    let localThumbsInputHash = (() => { try { return localStorage.getItem(LOCAL_THUMBS_HASH_KEY) || ''; } catch (_) { return ''; } })();
    let lastRemoteManifestSig = (() => { try { return localStorage.getItem(REMOTE_MANIFEST_SIG_KEY) || ''; } catch (_) { return ''; } })();
    let lastRemoteStateMetaSig = (() => { try { return localStorage.getItem(REMOTE_STATE_META_SIG_KEY) || ''; } catch (_) { return ''; } })();
    let lastSyncedMetaHash = (() => { try { return localStorage.getItem(LAST_SYNCED_META_HASH_KEY) || ''; } catch (_) { return ''; } })();
    let manifestDirty = false;
    let lastPullMergedState = false;
    let localCloudAssetSet = new Set(); // Set<sha256> cached in cloud_cache or IDB assets
    let idbAssetMeta = {}; // idbRef -> { sha256, name, mime, size, isCloudCache }
    let offlinePinnedIds = new Set();
    let scenarioFetchInFlight = new Map();
    let packFetchInFlight = new Map();
    let thumbsPackInFlight = null;
    let extractedPackCache = new Map(); // packKey -> packHash
    let thumbsPackMemMap = new Map(); // key(imgHash/sha256/refKey) -> { bytes, mime }
    let gdriveAssetSet = null; // Map<fileName, fileInfo>
    let gdriveMetaSet = null; // Map<fileName, fileInfo>
    let folderAssetSet = null; // Set<fileName>
    let folderMetaSet = null; // Set<fileName>
    let lastCloudBackupAt = Number((() => { try { return localStorage.getItem('taku_last_cloud_backup_at') || 0; } catch (_) { return 0; } })() || 0);
    let lastCloudBackupCount = Number((() => { try { const v = localStorage.getItem('taku_last_cloud_backup_count'); return v != null ? v : -1; } catch (_) { return -1; } })());
    let exitFlowActive = false;
    let exitSkipped = false;
    let exitInitialTotal = 0;

    function isSyncActive() {
      const fbSyncing = !!(typeof window.getFirebaseSyncStatus === 'function' && window.getFirebaseSyncStatus().syncing);
      return !!(
        draining ||
        manualSyncRunning ||
        pullMetaRunning > 0 ||
        prepareSyncRunning > 0 ||
        thumbsPackInFlight ||
        packFetchInFlight.size > 0 ||
        scenarioFetchInFlight.size > 0 ||
        fbSyncing
      );
    }
    function onSyncIdle(fn) {
      if (typeof fn !== 'function') return;
      if (!isSyncActive()) { setTimeout(fn, 0); return; }
      syncIdleListeners.add(fn);
    }
    function notifySyncIdleIfReady() {
      if (isSyncActive()) return;
      if (syncIdleListeners.size) {
        const fns = [...syncIdleListeners];
        syncIdleListeners.clear();
        fns.forEach(fn => { try { setTimeout(fn, 300); } catch (_) {} });
      }
      try { window.dispatchEvent(new CustomEvent('cloud-sync-idle')); } catch (_) {}
    }

    function loadOfflinePins() {
      try {
        const raw = localStorage.getItem(OFFLINE_PINS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        offlinePinnedIds = new Set(Array.isArray(arr) ? arr.map(String) : []);
      } catch (_) { offlinePinnedIds = new Set(); }
    }
    function saveOfflinePins() {
      try { localStorage.setItem(OFFLINE_PINS_KEY, JSON.stringify([...offlinePinnedIds])); } catch (_) {}
    }
    loadOfflinePins();

    function isScenarioPinned(scId) {
      return !!(scId && offlinePinnedIds.has(String(scId)));
    }

    function isFileDirectOpen() {
      return !IS_ELECTRON && typeof location !== 'undefined' && location.protocol === 'file:';
    }

    let lastPackPolicyChangedAt = 0;

    function loadLocalCloudSettings() {
      let saved = null;
      try {
        const raw = localStorage.getItem(LOCAL_CS_KEY);
        if (raw) saved = JSON.parse(raw);
      } catch (_) {}
      const base = (typeof sanitizeCloudSettings === 'function')
        ? sanitizeCloudSettings(appState && appState.cloudSettings)
        : Object.assign({}, window.DEFAULT_CLOUD_SETTINGS || {});
      if (saved && typeof saved === 'object') {
        if (typeof saved.syncFirestoreText === 'boolean') base.syncFirestoreText = saved.syncFirestoreText;
        if (typeof saved.syncGDriveAssets === 'boolean') base.syncGDriveAssets = saved.syncGDriveAssets;
        if (typeof saved.folderSyncEnabled === 'boolean') base.folderSyncEnabled = saved.folderSyncEnabled;
        if (typeof saved.localSyncPath === 'string') base.localSyncPath = saved.localSyncPath;
        if (typeof saved.webDirName === 'string') base.webDirName = saved.webDirName;
        if (saved.imageCompressMode === 'high_orig' || saved.imageCompressMode === 'compact' || saved.imageCompressMode === 'none') {
          base.imageCompressMode = saved.imageCompressMode;
          base.compressImagesWebp = saved.imageCompressMode !== 'none';
        } else if (typeof saved.compressImagesWebp === 'boolean') {
          base.compressImagesWebp = saved.compressImagesWebp;
          base.imageCompressMode = saved.compressImagesWebp ? 'high_orig' : 'none';
        }
        if (saved.uploadScope === 'all' || saved.uploadScope === 'edited_only') base.uploadScope = saved.uploadScope;
        if (typeof saved.excludeRawDistributionZip === 'boolean') base.excludeRawDistributionZip = saved.excludeRawDistributionZip;
        if (typeof saved.excludePdfFromCloudPack === 'boolean') base.excludePdfFromCloudPack = saved.excludePdfFromCloudPack;
        if (typeof saved.excludeAudioFromCloudPack === 'boolean') base.excludeAudioFromCloudPack = saved.excludeAudioFromCloudPack;
        if (saved.excludeLargePdfOverMB === 0 || saved.excludeLargePdfOverMB === false) base.excludeLargePdfOverMB = 0;
        else if (Number.isFinite(Number(saved.excludeLargePdfOverMB)) && Number(saved.excludeLargePdfOverMB) > 0) base.excludeLargePdfOverMB = Math.min(500, Math.round(Number(saved.excludeLargePdfOverMB)));
        if (saved.webAssetSyncMode === 'auto_all' || saved.webAssetSyncMode === 'edited_only' || saved.webAssetSyncMode === 'manual') base.webAssetSyncMode = saved.webAssetSyncMode;
        if (typeof saved.gdriveBridgeToken === 'string' && saved.gdriveBridgeToken) {
          base.gdriveBridgeToken = saved.gdriveBridgeToken;
          base.gdriveBridgeExpiresAt = Number(saved.gdriveBridgeExpiresAt) || 0;
          base.gdriveBridgeEmail = String(saved.gdriveBridgeEmail || '');
        }
      }
      if (typeof appState !== 'undefined' && appState) appState.cloudSettings = base;
      return base;
    }
    function saveLocalCloudSettings(cs) {
      try { localStorage.setItem(LOCAL_CS_KEY, JSON.stringify(cs)); } catch (_) {}
    }
    function getSettings() {
      if (typeof appState === 'undefined' || !appState) return Object.assign({}, window.DEFAULT_CLOUD_SETTINGS || {});
      if (!appState.cloudSettings) return loadLocalCloudSettings();
      return appState.cloudSettings;
    }
    function updateSettings(patch, opts) {
      const cur = getSettings();
      const mergedPatch = Object.assign({}, patch || {});
      if ('imageCompressMode' in mergedPatch) {
        const m = mergedPatch.imageCompressMode;
        mergedPatch.imageCompressMode = (m === 'compact' || m === 'none') ? m : 'high_orig';
        mergedPatch.compressImagesWebp = mergedPatch.imageCompressMode !== 'none';
      } else if ('compressImagesWebp' in mergedPatch) {
        mergedPatch.imageCompressMode = mergedPatch.compressImagesWebp ? (cur.imageCompressMode === 'compact' ? 'compact' : 'high_orig') : 'none';
      }
      const next = (typeof sanitizeCloudSettings === 'function')
        ? sanitizeCloudSettings(Object.assign({}, cur, mergedPatch))
        : Object.assign({}, cur, mergedPatch);
      if (
        cur.imageCompressMode !== next.imageCompressMode ||
        cur.compressImagesWebp !== next.compressImagesWebp ||
        cur.excludeRawDistributionZip !== next.excludeRawDistributionZip ||
        !!cur.excludePdfFromCloudPack !== !!next.excludePdfFromCloudPack ||
        !!cur.excludeAudioFromCloudPack !== !!next.excludeAudioFromCloudPack ||
        Number(cur.excludeLargePdfOverMB) !== Number(next.excludeLargePdfOverMB)
      ) {
        lastPackPolicyChangedAt = Date.now();
      }
      if (typeof appState !== 'undefined' && appState) appState.cloudSettings = next;
      saveLocalCloudSettings(next);
      if (typeof saveState === 'function') saveState(true, opts && opts.localOnly ? { skipCloud: true } : undefined);
      renderSettingsUI();
      updateHeaderBadges();
      return next;
    }

    // ---- Google Drive OAuth Token 管理（localStorage + _TRPG_Data 永続化・サイレント更新） ----
    function readPersistedGDriveAuth() {
      const candidates = [];
      try {
        const raw = localStorage.getItem(GDRIVE_TOKEN_KEY);
        if (raw) candidates.push(JSON.parse(raw));
      } catch (_) {}
      try {
        if (window.ElectronAuthStorage && typeof window.ElectronAuthStorage.loadGDriveAuth === 'function') {
          const disk = window.ElectronAuthStorage.loadGDriveAuth();
          if (disk) candidates.push(disk);
        }
      } catch (_) {}
      try {
        const rawS = sessionStorage.getItem(GDRIVE_TOKEN_KEY);
        if (rawS) candidates.push(JSON.parse(rawS));
      } catch (_) {}
      for (const obj of candidates) {
        if (obj && typeof obj === 'object' && (obj.token || obj.email)) return obj;
      }
      return null;
    }

    function writePersistedGDriveAuth(data) {
      try { localStorage.setItem(GDRIVE_TOKEN_KEY, JSON.stringify(data)); } catch (_) {}
      try { sessionStorage.setItem(GDRIVE_TOKEN_KEY, JSON.stringify(data)); } catch (_) {}
      try {
        if (window.ElectronAuthStorage && typeof window.ElectronAuthStorage.saveGDriveAuth === 'function') {
          window.ElectronAuthStorage.saveGDriveAuth(data);
        }
      } catch (_) {}
    }

    function isAuthDataUsable(obj) {
      if (!obj || !obj.token) return false;
      const obtainedAt = Number(obj.obtainedAt) || 0;
      const expiresAt = Number(obj.expiresAt) || (obtainedAt ? obtainedAt + 3500 * 1000 : 0);
      if (!expiresAt) return false;
      return Date.now() < (expiresAt - 60 * 1000);
    }

    function restoreToken() {
      const obj = readPersistedGDriveAuth();
      if (!obj) return null;
      if (obj.email) gdriveEmail = String(obj.email);
      if (isAuthDataUsable(obj)) {
        const obtainedAt = Number(obj.obtainedAt) || Date.now();
        const expiresAt = Number(obj.expiresAt) || (obtainedAt + 3500 * 1000);
        gdriveToken = String(obj.token);
        gdriveTokenAt = obtainedAt;
        gdriveTokenExpiresAt = expiresAt;
        gdriveNeedsReauth = false;
        return { token: gdriveToken, obtainedAt, expiresAt, email: gdriveEmail, valid: true };
      }
      gdriveToken = '';
      gdriveTokenAt = 0;
      gdriveTokenExpiresAt = 0;
      gdriveNeedsReauth = !!gdriveEmail;
      return { token: '', obtainedAt: 0, expiresAt: 0, email: gdriveEmail, valid: false };
    }

    function setGDriveAccessToken(token, obtainedAt, meta) {
      const m = meta || {};
      if (m.email) gdriveEmail = String(m.email);
      else if (!gdriveEmail && currentAuthUser && currentAuthUser.email) gdriveEmail = String(currentAuthUser.email);

      gdriveToken = String(token || '');
      if (gdriveToken) {
        gdriveTokenAt = Number(obtainedAt) || Date.now();
        const expIn = Number(m.expiresIn) > 0 ? Number(m.expiresIn) : 3500;
        gdriveTokenExpiresAt = Number(m.expiresAt) > 0 ? Number(m.expiresAt) : (gdriveTokenAt + Math.min(expIn, 3500) * 1000);
        gdriveNeedsReauth = false;
        writePersistedGDriveAuth({
          token: gdriveToken,
          obtainedAt: gdriveTokenAt,
          expiresAt: gdriveTokenExpiresAt,
          email: gdriveEmail
        });
        if (!isFileDirectOpen() && !m.skipRelaySave) {
          const curCs = getSettings();
          if (curCs.gdriveBridgeToken !== gdriveToken || Number(curCs.gdriveBridgeExpiresAt) !== gdriveTokenExpiresAt || curCs.gdriveBridgeEmail !== gdriveEmail) {
            const nextCs = (typeof sanitizeCloudSettings === 'function')
              ? sanitizeCloudSettings(Object.assign({}, curCs, {
                  gdriveBridgeToken: gdriveToken,
                  gdriveBridgeExpiresAt: gdriveTokenExpiresAt,
                  gdriveBridgeEmail: gdriveEmail
                }))
              : Object.assign({}, curCs, {
                  gdriveBridgeToken: gdriveToken,
                  gdriveBridgeExpiresAt: gdriveTokenExpiresAt,
                  gdriveBridgeEmail: gdriveEmail
                });
            if (typeof appState !== 'undefined' && appState) appState.cloudSettings = nextCs;
            saveLocalCloudSettings(nextCs);
            if (typeof saveState === 'function') saveState(true);
          }
        }
      } else {
        gdriveTokenAt = 0;
        gdriveTokenExpiresAt = 0;
        gdriveNeedsReauth = true;
      }
      updateHeaderBadges();
      renderSettingsUI();
      if (gdriveToken && !m.skipAutoSync) {
        void pullManifestAndMeta({ silent: true });
        if (cloudUploadQueue.length) void drainQueue();
      }
    }

    function clearGDriveAuth() {
      gdriveToken = '';
      gdriveTokenAt = 0;
      gdriveTokenExpiresAt = 0;
      gdriveEmail = '';
      gdriveNeedsReauth = false;
      folderIds = null;
      lastFolderVerifyAt = 0;
      driveFoldersJustRecreated = false;
      gdriveAssetSet = null;
      gdriveMetaSet = null;
      try { localStorage.removeItem(GDRIVE_TOKEN_KEY); } catch (_) {}
      try { localStorage.removeItem(GDRIVE_FOLDERS_KEY); } catch (_) {}
      try { sessionStorage.removeItem(GDRIVE_TOKEN_KEY); } catch (_) {}
      try {
        if (typeof appState !== 'undefined' && appState && appState.cloudSettings) {
          appState.cloudSettings.gdriveBridgeToken = '';
          appState.cloudSettings.gdriveBridgeExpiresAt = 0;
          appState.cloudSettings.gdriveBridgeEmail = '';
          saveLocalCloudSettings(appState.cloudSettings);
        }
      } catch (_) {}
      try {
        if (window.ElectronAuthStorage && typeof window.ElectronAuthStorage.clearGDriveAuth === 'function') {
          window.ElectronAuthStorage.clearGDriveAuth();
        }
      } catch (_) {}
      updateHeaderBadges();
      renderSettingsUI();
    }

    function isTokenUsable() {
      if (!gdriveToken) return false;
      if (gdriveTokenExpiresAt) return Date.now() < (gdriveTokenExpiresAt - 60 * 1000);
      if (gdriveTokenAt && Date.now() - gdriveTokenAt > 3500 * 1000) return false;
      return true;
    }

    async function ensureValidGDriveToken(opts) {
      const o = opts || {};
      const cs = getSettings();
      if (cs.syncGDriveAssets === false) return { ok: false, disabled: true };
      if (!o.force && isTokenUsable() && !gdriveNeedsReauth) {
        return { ok: true, token: gdriveToken };
      }
      if (isFileDirectOpen()) {
        return { ok: false, fileDirect: true };
      }
      const loginHint = gdriveEmail || (currentAuthUser && currentAuthUser.email) || '';
      if (!o.interactive && !currentAuthUser && !loginHint) {
        return { ok: false, noAccount: true };
      }
      if (tokenRefreshPromise) {
        const prev = await tokenRefreshPromise;
        if (prev && prev.ok && isTokenUsable()) return prev;
        if (!o.interactive) return prev || { ok: false };
      }
      const p = (async () => {
        if (typeof window.cloudReauthGDrive !== 'function') {
          return { ok: false, unavailable: true };
        }
        if (!o.skipSilent) {
          const silentOk = await window.cloudReauthGDrive({ silent: true, loginHint, quiet: true });
          if (silentOk && isTokenUsable()) {
            return { ok: true, token: gdriveToken };
          }
        }
        if (o.interactive) {
          const interOk = await window.cloudReauthGDrive({ silent: false, loginHint, quiet: true });
          if (interOk && isTokenUsable()) {
            return { ok: true, token: gdriveToken };
          }
        }
        return { ok: false, needsInteractive: true };
      })();
      tokenRefreshPromise = p;
      try { return await p; } finally { if (tokenRefreshPromise === p) tokenRefreshPromise = null; }
    }
    const restoredGDriveAuth = restoreToken();

    class DriveAuthError extends Error {
      constructor(msg) { super(msg || 'Googleドライブの認証が必要です'); this.name = 'DriveAuthError'; }
    }

    async function driveFetch(url, init, isRetry, fetchOpts) {
      if (!gdriveToken) throw new DriveAuthError('Googleドライブのアクセストークンがありません');
      const headers = new Headers((init && init.headers) || {});
      headers.set('Authorization', 'Bearer ' + gdriveToken);
      const fo = fetchOpts || {};
      const reqInit = Object.assign({}, init, { headers }, fo.signal ? { signal: fo.signal } : {});
      const res = await fetchRetry(url, reqInit, fo.signal ? 0 : 2, fo.timeoutMs || 60000);
      if (res.status === 401 || res.status === 403) {
        gdriveToken = '';
        gdriveNeedsReauth = true;
        updateHeaderBadges();
        renderSettingsUI();
        throw new DriveAuthError(`Googleドライブの認証エラー (${res.status})。再認証が必要です。`);
      }
      if (!res.ok) {
        if (res.status === 404 && !isRetry) {
          folderIds = null;
          lastFolderVerifyAt = 0;
        }
        const txt = await res.text().catch(() => '');
        const err = new Error(`Google Drive API エラー (${res.status}): ${txt.slice(0, 200)}`);
        err.status = res.status;
        throw err;
      }
      gdriveNeedsReauth = false;
      return res;
    }

    function resetDriveSyncCaches(opts) {
      const o = opts || {};
      if (!o.keepFolders) {
        folderIds = null;
        lastFolderVerifyAt = 0;
        try { localStorage.removeItem(GDRIVE_FOLDERS_KEY); } catch (_) {}
      }
      gdriveAssetSet = null;
      gdriveMetaSet = null;
      remoteManifest = {};
      refToSha = {};
      scenarioAssets = {};
      packManifest = {};
      remoteThumbsPackHash = '';
      unpackedThumbsPackSig = '';
      localThumbsInputHash = '';
      lastRemoteManifestSig = '';
      lastRemoteStateMetaSig = '';
      lastSyncedMetaHash = '';
      manifestDirty = true;
      lastCloudBackupAt = 0;
      lastCloudBackupCount = -1;
      try { localStorage.removeItem('taku_last_cloud_backup_at'); } catch (_) {}
      try { localStorage.removeItem('taku_last_cloud_backup_count'); } catch (_) {}
      try { localStorage.removeItem('taku_unpacked_thumbs_sig_v1'); } catch (_) {}
      try { localStorage.removeItem(LOCAL_THUMBS_HASH_KEY); } catch (_) {}
      try { localStorage.removeItem(REMOTE_MANIFEST_SIG_KEY); } catch (_) {}
      try { localStorage.removeItem(REMOTE_STATE_META_SIG_KEY); } catch (_) {}
      try { localStorage.removeItem(LAST_SYNCED_META_HASH_KEY); } catch (_) {}
    }

    async function verifyDriveFolderExists(fid) {
      if (!fid) return false;
      try {
        const res = await driveFetch(`${DRIVE_API}/${encodeURIComponent(fid)}?fields=id,name,trashed`, { method: 'GET' });
        const data = await res.json();
        return !!(data && data.id && data.trashed !== true);
      } catch (e) {
        if (e && e.name === 'DriveAuthError') throw e;
        if (e && e.status === 404) return false;
        throw e;
      }
    }

    async function findOrCreateFolder(name, parentId, returnMeta) {
      const q = `name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`;
      const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive&pageSize=10`;
      const res = await driveFetch(url, { method: 'GET' });
      const data = await res.json();
      if (data && Array.isArray(data.files) && data.files.length) {
        return returnMeta ? { id: data.files[0].id, created: false } : data.files[0].id;
      }
      const createRes = await driveFetch(`${DRIVE_API}?fields=id,name`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId]
        })
      });
      const created = await createRes.json();
      return returnMeta ? { id: created.id, created: true } : created.id;
    }

    async function ensureDriveFolders(forceVerify) {
      if (ensureFoldersPromise) {
        const prev = await ensureFoldersPromise;
        if (!forceVerify) return prev;
      }
      const run = (async () => {
        if (!folderIds) {
          try {
            const raw = localStorage.getItem(GDRIVE_FOLDERS_KEY);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && parsed.root && DRIVE_SUBS.every(s => parsed[s])) {
                folderIds = parsed;
                lastFolderVerifyAt = 0;
              }
            }
          } catch (_) {}
        }

        if (folderIds && folderIds.root && DRIVE_SUBS.every(s => folderIds[s])) {
          const needVerify = !!forceVerify || !lastFolderVerifyAt || (Date.now() - lastFolderVerifyAt > FOLDER_VERIFY_TTL_MS);
          if (!needVerify) return folderIds;
          const idsToCheck = [folderIds.root, ...DRIVE_SUBS.map(s => folderIds[s])];
          const checks = await Promise.all(idsToCheck.map(id => verifyDriveFolderExists(id)));
          if (checks.every(Boolean)) {
            lastFolderVerifyAt = Date.now();
            return folderIds;
          }
          console.warn('[CloudSync] キャッシュ済みGoogleドライブフォルダが削除またはゴミ箱移動されたため再作成します');
          resetDriveSyncCaches();
          driveFoldersJustRecreated = true;
        }

        const rootRes = await findOrCreateFolder(DRIVE_ROOT_NAME, 'root', true);
        const subs = {};
        let anyCreated = !!rootRes.created;
        for (const s of DRIVE_SUBS) {
          const subRes = await findOrCreateFolder(s, rootRes.id, true);
          subs[s] = subRes.id;
          if (subRes.created) anyCreated = true;
        }
        folderIds = Object.assign({ root: rootRes.id }, subs);
        lastFolderVerifyAt = Date.now();
        try { localStorage.setItem(GDRIVE_FOLDERS_KEY, JSON.stringify(folderIds)); } catch (_) {}
        if (anyCreated) {
          driveFoldersJustRecreated = true;
          resetDriveSyncCaches({ keepFolders: true });
        }
        return folderIds;
      })();
      ensureFoldersPromise = run;
      try { return await run; } finally { if (ensureFoldersPromise === run) ensureFoldersPromise = null; }
    }

    async function listDriveFolderFiles(fid) {
      const map = new Map();
      let pageToken = '';
      do {
        const q = `'${fid}' in parents and trashed=false`;
        const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,size,modifiedTime,appProperties)&pageSize=1000` + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
        const res = await driveFetch(url, { method: 'GET' });
        const data = await res.json();
        (data.files || []).forEach(f => { if (f && f.name) map.set(f.name, f); });
        pageToken = data.nextPageToken || '';
      } while (pageToken);
      return map;
    }

    async function uploadDriveResumable(fid, name, bytes, mime, existingId, appProps, opts) {
      const o = opts || {};
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      const meta = existingId
        ? { name, ...(appProps ? { appProperties: appProps } : {}) }
        : { name, parents: [fid], ...(appProps ? { appProperties: appProps } : {}) };
      const initUrl = existingId
        ? `${DRIVE_UPLOAD}/${encodeURIComponent(existingId)}?uploadType=resumable&fields=id,name,size,modifiedTime,appProperties`
        : `${DRIVE_UPLOAD}?uploadType=resumable&fields=id,name,size,modifiedTime,appProperties`;
      const initMethod = existingId ? 'PATCH' : 'POST';
      const initRes = await driveFetch(initUrl, {
        method: initMethod,
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mime || 'application/octet-stream',
          'X-Upload-Content-Length': String(u8.byteLength)
        },
        body: JSON.stringify(meta)
      }, false, { signal: o.signal, timeoutMs: o.timeoutMs || 60000 });
      const uploadUrl = initRes.headers.get('Location');
      if (!uploadUrl) throw new Error('Google Drive アップロードURLの取得に失敗しました');
      const putRes = await fetchRetry(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mime || 'application/octet-stream' },
        body: u8,
        ...(o.signal ? { signal: o.signal } : {})
      }, o.signal ? 0 : 2, o.timeoutMs || 120000);
      if (putRes.status === 401 || putRes.status === 403) {
        gdriveToken = '';
        gdriveNeedsReauth = true;
        updateHeaderBadges();
        renderSettingsUI();
        throw new DriveAuthError(`Google Drive アップロード認証エラー (${putRes.status})`);
      }
      if (!putRes.ok) throw new Error(`Google Drive アップロード失敗 (${putRes.status})`);
      return await putRes.json();
    }

    async function downloadDriveFile(fileId) {
      const res = await driveFetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media`, { method: 'GET' });
      return new Uint8Array(await res.arrayBuffer());
    }

    async function trashDriveFile(fileId) {
      await driveFetch(`${DRIVE_API}/${encodeURIComponent(fileId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true })
      });
    }

    async function deleteDriveFile(fileId, opts) {
      const o = opts || {};
      const fallbackToTrash = o.fallbackToTrash !== false;
      if (!fileId) return { deleted: false, permanent: false, trashed: false };
      if (!gdriveToken) throw new DriveAuthError('Googleドライブのアクセストークンがありません');
      const headers = new Headers();
      headers.set('Authorization', 'Bearer ' + gdriveToken);
      const res = await fetchRetry(`${DRIVE_API}/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        headers
      }, 1, 30000);
      if (res.status === 401) {
        gdriveToken = '';
        gdriveNeedsReauth = true;
        updateHeaderBadges();
        renderSettingsUI();
        throw new DriveAuthError('Googleドライブの認証エラー (401)。再認証が必要です。');
      }
      if (res.status === 404) {
        return { deleted: true, permanent: true, trashed: false, alreadyGone: true };
      }
      if (res.status === 403) {
        if (fallbackToTrash) {
          await trashDriveFile(fileId);
          return { deleted: true, permanent: false, trashed: true };
        }
        const txt = await res.text().catch(() => '');
        const err = new Error(`Google Drive 完全削除権限エラー (403): ${txt.slice(0, 200)}`);
        err.status = 403;
        throw err;
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const err = new Error(`Google Drive DELETE エラー (${res.status}): ${txt.slice(0, 200)}`);
        err.status = res.status;
        throw err;
      }
      gdriveNeedsReauth = false;
      return { deleted: true, permanent: true, trashed: false };
    }

    async function renameDriveFile(fileId, newName, appProps) {
      const body = { name: newName, ...(appProps ? { appProperties: appProps } : {}) };
      const res = await driveFetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?fields=id,name,size,modifiedTime,appProperties`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return await res.json();
    }

    // ---- 方式B：ローカル / Web File System Access API 同期フォルダ ----
    async function ensureFolderTargetReady(askWebPerm) {
      const cs = getSettings();
      if (!cs.folderSyncEnabled) return null;
      if (IS_ELECTRON) {
        const dir = cs.localSyncPath;
        if (!dir || !fs || !path) return null;
        for (const s of DRIVE_SUBS) await fs.promises.mkdir(path.join(dir, s), { recursive: true });
        return { kind: 'electron', dir };
      }
      if (!window.WebBridge) return null;
      const handle = await WebBridge.loadSyncDirHandle();
      if (!handle) return null;
      const ok = await WebBridge.ensureDirPermission(handle, !!askWebPerm);
      if (!ok) return { kind: 'web-needs-perm', handle };
      return { kind: 'web', handle };
    }

    async function listFolderSyncFiles(target, subDir) {
      const list = [];
      if (!target) return list;
      if (target.kind === 'electron') {
        try {
          const dir = path.join(target.dir, subDir);
          const names = await fs.promises.readdir(dir);
          for (const n of names) {
            try {
              const st = await fs.promises.stat(path.join(dir, n));
              if (st.isFile()) list.push({ name: n, size: st.size, mtime: st.mtimeMs });
            } catch (_) {}
          }
        } catch (_) {}
      } else if (target.kind === 'web') {
        const files = await WebBridge.listHandleFiles(target.handle, [subDir]);
        files.forEach(f => list.push(f));
      }
      return list;
    }

    async function listFolderSyncAssets(target) {
      const files = await listFolderSyncFiles(target, 'assets');
      return new Set(files.map(f => f.name));
    }

    async function listFolderSyncMeta(target) {
      const files = await listFolderSyncFiles(target, 'meta');
      return new Set(files.map(f => f.name));
    }

    function safeScenarioPackId(scId) {
      return String(scId || '').replace(/[^A-Za-z0-9_.-]/g, '_');
    }
    function getPackFileName(packType, scenarioId) {
      if (packType === 'thumbs') return 'thumbs_pack.zip';
      if (packType === 'common' || scenarioId === '_common' || scenarioId === '_settings') return 'common_library.zip';
      return `scenario_${safeScenarioPackId(scenarioId)}.zip`;
    }
    function getPackKey(packType, scenarioId) {
      if (packType === 'thumbs') return 'thumbs_pack';
      if (packType === 'common' || scenarioId === '_common' || scenarioId === '_settings') return 'common_library';
      return `scenario:${String(scenarioId || '')}`;
    }
    function extFromMimeOrName(mime, name) {
      const m = String(mime || '').toLowerCase().split(';')[0].trim();
      const byMime = {
        'image/webp': '.webp', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg',
        'image/gif': '.gif', 'image/bmp': '.bmp', 'image/svg+xml': '.svg',
        'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/ogg': '.ogg', 'audio/wav': '.wav',
        'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/flac': '.flac', 'audio/webm': '.weba',
        'application/pdf': '.pdf', 'application/zip': '.zip', 'application/json': '.json',
        'text/plain': '.txt', 'video/mp4': '.mp4', 'video/webm': '.webm'
      };
      if (byMime[m]) return byMime[m];
      const base = String(name || '').split(/[?#]/)[0];
      const dot = base.lastIndexOf('.');
      if (dot >= 0 && base.length - dot <= 8) {
        const ext = base.slice(dot).toLowerCase();
        if (/^\.[a-z0-9]+$/.test(ext)) return ext;
      }
      return '';
    }
    function isAlreadyCompressedEntry(entryName, mime) {
      const n = String(entryName || '').toLowerCase();
      const m = String(mime || '').toLowerCase();
      return /\.(webp|png|jpe?g|gif|mp3|ogg|m4a|aac|flac|mp4|webm|zip|7z|rar)$/i.test(n) ||
        /^(?:image\/(?:webp|png|jpeg|gif)|audio\/(?:mpeg|mp3|ogg|mp4|aac|flac)|video\/|application\/zip)/i.test(m);
    }
    async function yieldSyncMain(opts) {
      const sched = window.TakuBgScheduler;
      if (sched && typeof sched.yieldToMain === 'function') {
        await sched.yieldToMain(opts);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }

    function getElectronIpc() {
      if (!IS_ELECTRON || typeof require !== 'function') return null;
      try {
        const el = require('electron');
        return (el && el.ipcRenderer && typeof el.ipcRenderer.invoke === 'function') ? el.ipcRenderer : null;
      } catch (_) {
        return null;
      }
    }

    // GZIP 圧縮・展開のネイティブオフロード（Electron: mainプロセス zlib.gzip/gunzip IPC、Web: CompressionStream/DecompressionStream）
    (function upgradeCloudCodecGzip() {
      if (typeof window === 'undefined' || !window.CloudCodec) return;
      const cc = window.CloudCodec;
      const origCompress = cc.gzipCompress;
      const origDecompress = cc.gzipDecompress;

      cc.gzipCompress = async function gzipCompressOffload(input) {
        const te = new TextEncoder();
        const u8 = typeof input === 'string'
          ? te.encode(input)
          : (input instanceof Uint8Array ? input : new Uint8Array(input || []));
        const ipc = getElectronIpc();
        if (ipc) {
          try {
            const res = await ipc.invoke('taku:gzip-compress', u8);
            if (res) {
              const r = res instanceof Uint8Array ? res : new Uint8Array(res.buffer || res, res.byteOffset || 0, res.byteLength || res.length || 0);
              return r;
            }
          } catch (_) {}
        }
        if (typeof CompressionStream === 'function') {
          try {
            const cs = new CompressionStream('gzip');
            const w = cs.writable.getWriter();
            const writeP = w.write(u8).then(() => w.close());
            const readP = new Response(cs.readable).arrayBuffer();
            const [, buf] = await Promise.all([writeP, readP]);
            return new Uint8Array(buf);
          } catch (_) {}
        }
        return typeof origCompress === 'function' ? origCompress(u8) : u8;
      };

      cc.gzipDecompress = async function gzipDecompressOffload(input) {
        const u8 = input instanceof Uint8Array ? input : new Uint8Array(input || []);
        if (u8.length < 2 || u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;
        const ipc = getElectronIpc();
        if (ipc) {
          try {
            const res = await ipc.invoke('taku:gzip-decompress', u8);
            if (res) {
              return res instanceof Uint8Array ? res : new Uint8Array(res.buffer || res, res.byteOffset || 0, res.byteLength || res.length || 0);
            }
          } catch (_) {}
        }
        if (typeof DecompressionStream === 'function') {
          try {
            const ds = new DecompressionStream('gzip');
            const w = ds.writable.getWriter();
            const writeP = w.write(u8).then(() => w.close());
            const readP = new Response(ds.readable).arrayBuffer();
            const [, buf] = await Promise.all([writeP, readP]);
            return new Uint8Array(buf);
          } catch (_) {}
        }
        return typeof origDecompress === 'function' ? origDecompress(u8) : u8;
      };

      cc.gzipDecompressText = async function gzipDecompressTextOffload(input) {
        const u8 = await cc.gzipDecompress(input);
        return new TextDecoder('utf-8').decode(u8);
      };
    })();

    const SYNC_CRC_TABLE = (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
      }
      return t;
    })();

    async function crc32ChunkedAsync(u8, yieldOpts) {
      let c = 0xFFFFFFFF;
      const CHUNK = 1024 * 1024;
      for (let off = 0; off < u8.length; off += CHUNK) {
        const end = Math.min(u8.length, off + CHUNK);
        for (let i = off; i < end; i++) {
          c = SYNC_CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
        }
        if (end < u8.length) await yieldSyncMain(yieldOpts);
      }
      return (c ^ 0xFFFFFFFF) >>> 0;
    }

    async function buildZipBytesChunkedWeb(entries, opts) {
      const o = opts || {};
      const yieldOpts = { respectBusy: o.priority !== 'high', maxWaitMs: 350 };
      const list = Array.isArray(entries) ? entries : [];
      const te = new TextEncoder();
      const d = new Date();
      const dosTime = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
      const dosDate = (((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
      const parts = [], central = [], seen = new Set();
      let offset = 0;

      for (let idx = 0; idx < list.length; idx++) {
        const e = list[idx];
        const name = String(e.name == null ? '' : e.name).replace(/\\/g, '/').replace(/^\/+/, '');
        if (!name || name.split('/').some(p => p === '..')) throw new Error('ZIPに入れられないファイル名です: ' + e.name);
        const lk = name.toLowerCase();
        if (seen.has(lk)) throw new Error('ZIP内のファイル名が重複しています: ' + name);
        seen.add(lk);

        const raw = e.data instanceof Uint8Array
          ? e.data
          : (typeof e.data === 'string' ? te.encode(e.data) : new Uint8Array(e.data || []));
        const rawLen = raw.length;
        const crc = await crc32ChunkedAsync(raw, yieldOpts);
        let body = raw, method = 0;
        if (!e.store && rawLen >= 64 && typeof CompressionStream === 'function') {
          try {
            const cs = new CompressionStream('deflate-raw');
            const w = cs.writable.getWriter();
            const wp = w.write(raw).then(() => w.close());
            const rp = new Response(cs.readable).arrayBuffer();
            const [, zBuf] = await Promise.all([wp, rp]);
            const z = new Uint8Array(zBuf);
            if (z.length < rawLen) { body = z; method = 8; }
          } catch (_) {}
        }

        const nameBuf = te.encode(name);
        const h = new Uint8Array(30), dv = new DataView(h.buffer);
        dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, method, true);
        dv.setUint16(10, dosTime, true); dv.setUint16(12, dosDate, true); dv.setUint32(14, crc, true);
        dv.setUint32(18, body.length, true); dv.setUint32(22, rawLen, true); dv.setUint16(26, nameBuf.length, true); dv.setUint16(28, 0, true);
        parts.push(h, nameBuf);
        if (body.length) parts.push(body);
        e.data = null;
        central.push({ nameBuf, method, crc, csize: body.length, usize: rawLen, offset });
        offset += 30 + nameBuf.length + body.length;
        await yieldSyncMain(yieldOpts);
      }

      const cdStart = offset;
      let cdSize = 0;
      for (const c of central) {
        const h = new Uint8Array(46), dv = new DataView(h.buffer);
        dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 20, true); dv.setUint16(8, 0x0800, true); dv.setUint16(10, c.method, true);
        dv.setUint16(12, dosTime, true); dv.setUint16(14, dosDate, true); dv.setUint32(16, c.crc, true);
        dv.setUint32(20, c.csize, true); dv.setUint32(24, c.usize, true); dv.setUint16(28, c.nameBuf.length, true); dv.setUint32(42, c.offset, true);
        parts.push(h, c.nameBuf);
        cdSize += 46 + c.nameBuf.length;
      }
      const end = new Uint8Array(22), edv = new DataView(end.buffer);
      edv.setUint32(0, 0x06054b50, true); edv.setUint16(8, central.length, true); edv.setUint16(10, central.length, true);
      edv.setUint32(12, cdSize, true); edv.setUint32(16, cdStart, true);
      parts.push(end);
      const totalSize = cdStart + cdSize + 22;

      const out = new Uint8Array(totalSize);
      let pos = 0;
      for (let i = 0; i < parts.length; i++) {
        out.set(parts[i], pos);
        pos += parts[i].byteLength;
        parts[i] = null;
        if ((i & 31) === 31) await yieldSyncMain(yieldOpts);
      }
      parts.length = 0;
      return out;
    }

    async function zipBytesFromEntries(entries, opts) {
      const o = opts || {};
      const ipc = getElectronIpc();
      if (ipc) {
        try {
          const res = await ipc.invoke('taku:pack-zip-async', { entries });
          if (res && res.ok && res.buffer) {
            const b = res.buffer;
            return b instanceof Uint8Array ? b : new Uint8Array(b.buffer || b, b.byteOffset || 0, b.byteLength || b.length || 0);
          }
        } catch (_) {}
      }
      return await buildZipBytesChunkedWeb(entries, o);
    }

    async function readZipEntries(u8, opts) {
      const o = opts || {};
      const ipc = getElectronIpc();
      if (ipc && (u8 instanceof Uint8Array || u8 instanceof ArrayBuffer || ArrayBuffer.isView(u8))) {
        try {
          const src = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8.buffer || u8, u8.byteOffset || 0, u8.byteLength || u8.length || 0);
          const res = await ipc.invoke('taku:unpack-zip-async', { zipBytes: src });
          if (res && res.ok && Array.isArray(res.entries)) {
            return {
              entries: res.entries,
              readEntry: async (entry) => {
                if (!entry || entry.dir || !entry.data) return new Uint8Array(0);
                const d = entry.data;
                return d instanceof Uint8Array ? d : new Uint8Array(d.buffer || d, d.byteOffset || 0, d.byteLength || d.length || 0);
              }
            };
          }
        } catch (_) {}
      }
      if (!window.WebBridge || typeof window.WebBridge.readZip !== 'function') {
        throw new Error('ZIPリーダー (WebBridge.readZip) が利用できません');
      }
      const zr = await window.WebBridge.readZip(u8);
      const origReadEntry = zr && zr.readEntry;
      return {
        entries: zr.entries || [],
        readEntry: async (entry) => {
          const out = await origReadEntry(entry);
          await yieldSyncMain({ respectBusy: o.priority !== 'high', maxWaitMs: 300 });
          return out;
        }
      };
    }

    async function writeFolderSyncFile(target, relParts, bytes) {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      if (target.kind === 'electron') {
        const full = path.join(target.dir, ...relParts);
        await fs.promises.mkdir(path.dirname(full), { recursive: true });
        const tmp = full + '.tmp_' + Date.now();
        await fs.promises.writeFile(tmp, u8);
        await fs.promises.rename(tmp, full);
      } else if (target.kind === 'web') {
        await WebBridge.writeHandleFile(target.handle, relParts, u8);
      }
    }

    async function readFolderSyncFile(target, relParts) {
      if (!target) return null;
      if (target.kind === 'electron') {
        const full = path.join(target.dir, ...relParts);
        try { await fs.promises.access(full); } catch (_) { return null; }
        return await window.readCloudFileAsync(full);
      }
      if (target.kind === 'web') {
        return await WebBridge.readHandleFile(target.handle, relParts);
      }
      return null;
    }

    async function deleteFolderSyncFile(target, relParts) {
      if (!target) return false;
      if (target.kind === 'electron') {
        try {
          await fs.promises.unlink(path.join(target.dir, ...relParts));
          return true;
        } catch (_) { return false; }
      }
      if (target.kind === 'web' && target.handle) {
        try {
          let dir = target.handle;
          for (let i = 0; i < relParts.length - 1; i++) {
            dir = await dir.getDirectoryHandle(relParts[i], { create: false });
          }
          await dir.removeEntry(relParts[relParts.length - 1]);
          return true;
        } catch (_) { return false; }
      }
      return false;
    }

    // ---- cloud-asset:// 仮想参照 & ローカルキャッシュ管理 ----
    const CLOUD_ASSET_RE = /^cloud-asset:\/\/([0-9a-f]{64})(?:\/(.*))?$/i;
    function isCloudAssetRef(p) { return CLOUD_ASSET_RE.test(String(p || '').trim()); }
    function parseCloudAssetRef(p) {
      const m = String(p || '').trim().match(CLOUD_ASSET_RE);
      if (!m) return null;
      let name = m[2] || m[1];
      try { name = decodeURIComponent(name); } catch (_) {}
      return { sha256: m[1].toLowerCase(), name };
    }
    function cloudCacheDir() {
      if (!IS_ELECTRON || !DATA_ROOT || !path) return '';
      const d = path.join(DATA_ROOT, 'cloud_cache');
      try { fs.mkdirSync(d, { recursive: true }); } catch (_) {}
      return d;
    }
    function idbStoreKeyForAssetRef(ref) {
      const s = String(ref || '').trim();
      if (/^idb-asset:\/\//i.test(s)) return s.slice('idb-asset://'.length).split('/')[0];
      return s;
    }

    async function loadLocalCacheInventory() {
      const nextSet = new Set();
      try {
        if (typeof window.idbGetRaw === 'function') {
          const savedMeta = await window.idbGetRaw(IDB_ASSET_META_KV_KEY);
          if (savedMeta && typeof savedMeta === 'object') idbAssetMeta = savedMeta;
        }
      } catch (_) {}
      try {
        if (typeof idbOpen === 'function') {
          const db = await idbOpen();
          const keys = await new Promise((res, rej) => {
            const req = db.transaction('assets').objectStore('assets').getAllKeys();
            req.onsuccess = () => res(req.result || []);
            req.onerror = () => rej(req.error);
          });
          keys.forEach(k => {
            const ks = String(k || '');
            if (ks.startsWith('cloud_')) nextSet.add(ks.slice(6).toLowerCase());
            else if (/^[0-9a-f]{64}$/i.test(ks)) nextSet.add(ks.toLowerCase());
            else {
              nextSet.add('idb:' + ks);
              const meta = idbAssetMeta['idb-asset://' + ks] || idbAssetMeta[ks];
              if (meta && meta.sha256) nextSet.add(String(meta.sha256).toLowerCase());
            }
          });
        }
      } catch (_) {}
      if (IS_ELECTRON && fs && DATA_ROOT && path) {
        try {
          const dir = path.join(DATA_ROOT, 'cloud_cache');
          if (fs.existsSync(dir)) {
            const names = await fs.promises.readdir(dir);
            names.forEach(n => {
              if (/^[0-9a-f]{64}$/i.test(n)) nextSet.add(n.toLowerCase());
            });
          }
        } catch (_) {}
      }
      localCloudAssetSet = nextSet;
    }

    async function persistIdbAssetMeta() {
      if (typeof window.idbSetRaw === 'function') {
        try { await window.idbSetRaw(IDB_ASSET_META_KV_KEY, idbAssetMeta); } catch (_) {}
      }
    }

    async function writeLocalCloudCacheBytes(sha256, bytes, opts) {
      const sha = String(sha256 || '').toLowerCase();
      if (!sha || !bytes) return;
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      if (IS_ELECTRON && fs && DATA_ROOT && path) {
        const dir = cloudCacheDir();
        if (dir) {
          const full = path.join(dir, sha);
          const tmp = full + '.tmp_' + Date.now();
          await fs.promises.writeFile(tmp, u8);
          await fs.promises.rename(tmp, full);
        }
      } else if (typeof idbPut === 'function') {
        const o = opts || {};
        const mime = o.mime || (window.WebBridge ? WebBridge.mimeFromName(o.name || '') : 'application/octet-stream');
        const blob = new Blob([u8], { type: mime });
        await idbPut('assets', 'cloud_' + sha, { id: 'cloud_' + sha, name: o.name || sha, mime, size: u8.byteLength, mtime: Date.now(), blob, isCloudCache: true });
      }
      localCloudAssetSet.add(sha);
    }

    async function readLocalCloudCacheBytes(sha256) {
      const sha = String(sha256 || '').toLowerCase();
      if (!sha) return null;
      if (IS_ELECTRON && fs && DATA_ROOT && path) {
        const full = path.join(DATA_ROOT, 'cloud_cache', sha);
        try {
          await fs.promises.access(full);
          const buf = await fs.promises.readFile(full);
          localCloudAssetSet.add(sha);
          return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
        } catch (_) {}
      }
      if (typeof idbGet === 'function') {
        try {
          const rec = await idbGet('assets', 'cloud_' + sha);
          const blob = rec && (rec.blob || (rec instanceof Blob ? rec : null));
          if (blob && typeof blob.arrayBuffer === 'function') {
            localCloudAssetSet.add(sha);
            return new Uint8Array(await blob.arrayBuffer());
          }
        } catch (_) {}
      }
      return null;
    }

    async function deleteLocalCloudCacheBytes(sha256) {
      const sha = String(sha256 || '').toLowerCase();
      if (!sha) return false;
      let removed = false;
      if (IS_ELECTRON && fs && DATA_ROOT && path) {
        const full = path.join(DATA_ROOT, 'cloud_cache', sha);
        try {
          if (fs.existsSync(full)) { await fs.promises.unlink(full); removed = true; }
        } catch (_) {}
      }
      if (typeof idbDel === 'function') {
        try {
          const rec = await idbGet('assets', 'cloud_' + sha);
          if (rec) { await idbDel('assets', 'cloud_' + sha); removed = true; }
        } catch (_) {}
      }
      localCloudAssetSet.delete(sha);
      return removed;
    }

    // ---- SHA-256 キャッシュ & バイナリ解決（WebP軽量圧縮 / ZIP未解凍保管含む） ----
    async function ensureShaCache() {
      if (shaCache) return shaCache;
      shaCache = new Map();
      try {
        if (typeof window.idbGetRaw === 'function') {
          const saved = await window.idbGetRaw(SHA_CACHE_KV_KEY);
          if (saved && typeof saved === 'object') {
            Object.entries(saved).forEach(([k, v]) => {
              if (v && v.sha256) {
                shaCache.set(k, v);
                const refPart = k.split('|')[0];
                if (refPart) pathToShaMap.set(refPart, v);
              }
            });
          }
        }
      } catch (_) {}
      return shaCache;
    }
    async function persistShaCache() {
      if (!shaCache || typeof window.idbSetRaw !== 'function') return;
      try {
        if (shaCache.size > 30000) {
          const entries = [...shaCache.entries()].slice(-25000);
          shaCache = new Map(entries);
        }
        await window.idbSetRaw(SHA_CACHE_KV_KEY, Object.fromEntries(shaCache));
      } catch (_) {}
    }
    function lookupShaForRef(ref) {
      const s = String(ref || '').trim();
      if (!s) return null;
      if (isCloudAssetRef(s)) {
        const p = parseCloudAssetRef(s);
        return p ? { sha256: p.sha256, name: p.name } : null;
      }
      const rHit = refToSha[s];
      if (rHit && rHit.fullSha) return { sha256: rHit.fullSha, name: rHit.name, mime: rHit.mime, size: rHit.size };
      if (pathToShaMap.has(s)) return pathToShaMap.get(s);
      const idbKey = s.startsWith('idb-asset://') ? ('idbAsset|' + s) : '';
      if (idbKey && pathToShaMap.has(idbKey)) return pathToShaMap.get(idbKey);
      return null;
    }

    function getImageCompressMode(cs) {
      const c = cs || getSettings();
      if (c && (c.imageCompressMode === 'high_orig' || c.imageCompressMode === 'compact' || c.imageCompressMode === 'none')) {
        return c.imageCompressMode;
      }
      return (c && c.compressImagesWebp === false) ? 'none' : 'high_orig';
    }
    function getImageCompressProfile(modeOrBool) {
      let mode = modeOrBool;
      if (typeof mode === 'boolean') mode = mode ? 'high_orig' : 'none';
      if (mode === 'compact') {
        return {
          mode: 'compact',
          enabled: true,
          maxDim: 1600,
          quality: 0.82,
          sig: 'w2_1600_82',
          label: '超省容量（長辺1600px上限・WebP品質82%・透過維持）'
        };
      }
      if (mode === 'none') {
        return {
          mode: 'none',
          enabled: false,
          maxDim: 0,
          quality: 1,
          sig: 'raw0',
          label: '無劣化オリジナル（変換なし）'
        };
      }
      return {
        mode: 'high_orig',
        enabled: true,
        maxDim: 0,
        quality: 0.92,
        sig: 'w3_orig_92',
        label: '画質そのまま軽量化（原寸維持・WebP品質92%・透過維持）'
      };
    }
    function getPackPolicySig(cs) {
      const c = cs || getSettings();
      const imgMode = getImageCompressMode(c);
      const exZip = c.excludeRawDistributionZip === false ? 0 : 1;
      const exPdf = c.excludePdfFromCloudPack ? 1 : 0;
      const exAud = c.excludeAudioFromCloudPack ? 1 : 0;
      const limMb = Number(c.excludeLargePdfOverMB) > 0 ? Math.round(Number(c.excludeLargePdfOverMB)) : 0;
      return `im:${imgMode}|ez:${exZip}|ep:${exPdf}|ea:${exAud}|lm:${limMb}`;
    }

    async function resolveSourceBytes(item, compressModeOrBool, opts) {
      const codecPriority = (opts && opts.priority) || 'normal';
      const imgProf = getImageCompressProfile(compressModeOrBool);
      let rawBytes = null;
      let mime = item.mime || (window.WebBridge ? WebBridge.mimeFromName(item.name) : 'application/octet-stream');
      const origMime = mime;
      const canCompressImage = m => !!(imgProf.enabled && window.CloudCodec && /^image\//i.test(String(m || '')) && !/svg|gif/i.test(String(m || '')));
      const webpOpts = { maxDim: imgProf.maxDim, quality: imgProf.quality, priority: codecPriority };
      if (item.sourceType === 'idbImg') {
        const blob = window.idbImageBlob ? await window.idbImageBlob(item.sourceRef) : null;
        if (blob) {
          mime = blob.type || mime || 'image/png';
          if (canCompressImage(mime)) {
            const c = await window.CloudCodec.compressImageToWebp(blob, mime, webpOpts);
            rawBytes = c.bytes; mime = c.mime;
          } else {
            rawBytes = new Uint8Array(await blob.arrayBuffer());
          }
        } else if (item.sha256) {
          rawBytes = await readLocalCloudCacheBytes(item.sha256);
        }
      } else if (item.sourceType === 'thumbWebp') {
        let srcBlob = window.idbImageBlob ? await window.idbImageBlob(item.sourceRef) : null;
        if (!srcBlob) {
          srcBlob = window.idbThumbBlob ? await window.idbThumbBlob(item.sourceRef) : null;
        }
        if (!srcBlob && item.fallbackUrl && item.fallbackUrl.startsWith('data:image/')) {
          srcBlob = dataURLtoBlob(item.fallbackUrl);
        }
        if (!srcBlob) return null;
        if (window.CloudCodec) {
          const c = await window.CloudCodec.makeCardThumbWebp(srcBlob, srcBlob.type || 'image/png', { priority: codecPriority });
          rawBytes = c.bytes; mime = 'image/webp';
        } else {
          rawBytes = new Uint8Array(await srcBlob.arrayBuffer());
        }
      } else if (item.sourceType === 'thumbAsset') {
        if (!window.WebBridge) return null;
        const rec = await WebBridge.getAssetRecord(item.sourceRef);
        if (!rec || !rec.blob) return null;
        if (window.CloudCodec) {
          const c = await window.CloudCodec.makeCardThumbWebp(rec.blob, rec.mime || 'image/png', { priority: codecPriority });
          rawBytes = c.bytes; mime = 'image/webp';
        } else {
          rawBytes = new Uint8Array(await rec.blob.arrayBuffer());
          mime = rec.mime || mime;
        }
      } else if (item.sourceType === 'thumbFsPath') {
        if (!IS_ELECTRON || !fs) return null;
        const srcU8 = await window.readCloudFileAsync(item.sourceRef);
        if (!srcU8) return null;
        if (window.CloudCodec) {
          const c = await window.CloudCodec.makeCardThumbWebp(srcU8, mime || 'image/png', { priority: codecPriority });
          rawBytes = c.bytes; mime = 'image/webp';
        } else {
          rawBytes = srcU8;
        }
      } else if (item.sourceType === 'thumbCloudSha') {
        const srcU8 = await readLocalCloudCacheBytes(item.sourceRef);
        if (!srcU8) return null;
        if (window.CloudCodec) {
          const c = await window.CloudCodec.makeCardThumbWebp(srcU8, mime || 'image/png', { priority: codecPriority });
          rawBytes = c.bytes; mime = 'image/webp';
        } else {
          rawBytes = srcU8;
        }
      } else if (item.sourceType === 'idbAsset') {
        if (!window.WebBridge) return null;
        const rec = await WebBridge.getAssetRecord(item.sourceRef);
        if (rec && rec.blob) {
          mime = rec.mime || mime;
          if (canCompressImage(mime)) {
            const c = await window.CloudCodec.compressImageToWebp(rec.blob, mime, webpOpts);
            rawBytes = c.bytes; mime = c.mime;
          } else {
            rawBytes = new Uint8Array(await rec.blob.arrayBuffer());
          }
        } else if (item.sha256) {
          rawBytes = await readLocalCloudCacheBytes(item.sha256);
        }
      } else if (item.sourceType === 'fsPath') {
        if (!IS_ELECTRON || !fs) return null;
        rawBytes = await window.readCloudFileAsync(item.sourceRef);
        if (canCompressImage(mime)) {
          const c = await window.CloudCodec.compressImageToWebp(rawBytes, mime, webpOpts);
          rawBytes = c.bytes; mime = c.mime;
        }
      } else if (item.sourceType === 'dataUrl') {
        const blob = dataURLtoBlob(item.sourceRef);
        mime = blob.type || mime;
        if (canCompressImage(mime)) {
          const c = await window.CloudCodec.compressImageToWebp(blob, mime, webpOpts);
          rawBytes = c.bytes; mime = c.mime;
        } else {
          rawBytes = new Uint8Array(await blob.arrayBuffer());
        }
      }
      if (!rawBytes && item.sha256) {
        rawBytes = await readLocalCloudCacheBytes(item.sha256);
      }
      if (!rawBytes) return null;
      const sha256 = await window.CloudCodec.sha256Hex(rawBytes);
      return { bytes: rawBytes, mime, origMime, sha256 };
    }

    async function isItemLocallyAvailable(item, shaHint) {
      if (!item) return false;
      if (item.sourceType === 'idbImg') {
        if (typeof window.hasLocalImageHashAsync === 'function' && await window.hasLocalImageHashAsync(item.sourceRef)) return true;
        return !!(shaHint && localCloudAssetSet.has(String(shaHint).toLowerCase()));
      }
      if (item.sourceType === 'thumbWebp') {
        if (typeof window.hasLocalThumbHashAsync === 'function' && await window.hasLocalThumbHashAsync(item.sourceRef)) return true;
        if (typeof window.hasLocalImageHashAsync === 'function' && await window.hasLocalImageHashAsync(item.sourceRef)) return true;
        return !!(shaHint && (thumbsPackMemMap.has(item.sourceRef) || thumbsPackMemMap.has(String(shaHint).toLowerCase()) || localCloudAssetSet.has(String(shaHint).toLowerCase())));
      }
      if (item.sourceType === 'idbAsset' || item.sourceType === 'thumbAsset') {
        if (window.WebBridge && await WebBridge.hasAsset(item.sourceRef)) return true;
        return !!(shaHint && localCloudAssetSet.has(String(shaHint).toLowerCase()));
      }
      if (item.sourceType === 'fsPath' || item.sourceType === 'thumbFsPath') {
        if (IS_ELECTRON && fs && fs.existsSync(item.sourceRef)) return true;
        return !!(shaHint && localCloudAssetSet.has(String(shaHint).toLowerCase()));
      }
      if (item.sourceType === 'thumbCloudSha') {
        return localCloudAssetSet.has(String(item.sourceRef || '').toLowerCase());
      }
      if (item.sourceType === 'dataUrl') return true;
      return !!(shaHint && localCloudAssetSet.has(String(shaHint).toLowerCase()));
    }

    async function computeAssetFingerprint(item, compressModeOrBool, csOpt) {
      await ensureShaCache();
      let statSig = '';
      const isImgCandidate = !!(
        item.sourceType === 'idbImg' ||
        (item.mime && /^image\//i.test(item.mime)) ||
        /\.(png|jpe?g|webp|bmp)$/i.test(String(item.name || item.sourceRef || ''))
      );
      const imgProf = getImageCompressProfile(compressModeOrBool);
      const wTag = isImgCandidate ? imgProf.sig : '0';
      const pTag = item.isThumb ? '' : ('|p:' + getPackPolicySig(csOpt || getSettings()));
      if ((item.sourceType === 'fsPath' || item.sourceType === 'thumbFsPath') && IS_ELECTRON && fs) {
        try {
          const st = await fs.promises.stat(item.sourceRef);
          statSig = `${item.sourceType === 'thumbFsPath' ? 'tfs|' : ''}${item.sourceRef}|${st.size}|${Math.floor(st.mtimeMs)}|w:${wTag}${pTag}${item.sourceType === 'thumbFsPath' ? '|tv:2' : ''}`;
        } catch (_) { return null; }
      } else if (item.sourceType === 'idbImg') {
        statSig = `idbImg|${item.sourceRef}|w:${wTag}${pTag}`;
      } else if (item.sourceType === 'thumbWebp') {
        statSig = `thumb|${item.sourceRef}|tv:2`;
      } else if (item.sourceType === 'thumbCloudSha') {
        statSig = `thumbCloud|${item.sourceRef}|tv:2`;
      } else if ((item.sourceType === 'idbAsset' || item.sourceType === 'thumbAsset') && window.WebBridge) {
        const rec = await WebBridge.getAssetRecord(item.sourceRef).catch(() => null);
        if (!rec) return null;
        statSig = `${item.sourceType === 'thumbAsset' ? 'ta|' : 'idbAsset|'}|${rec.id}|${rec.size}|${rec.mtime}|w:${wTag}${pTag}${item.sourceType === 'thumbAsset' ? '|tv:2' : ''}`;
      }
      if (statSig && shaCache.has(statSig)) {
        const cached = shaCache.get(statSig);
        if (item.sourceRef) pathToShaMap.set(item.sourceRef, { ...cached, name: item.name });
        return { ...cached, cacheKey: statSig };
      }
      let res = null;
      try {
        res = await resolveSourceBytes(item, imgProf.mode);
      } catch (e) {
        console.warn('[CloudSync] computeAssetFingerprint skip:', item.name, e);
        return null;
      }
      if (!res) return null;
      const entry = { sha256: res.sha256, mime: res.mime, origMime: res.origMime || res.mime, size: res.bytes.byteLength };
      if (statSig) shaCache.set(statSig, entry);
      if (item.sourceRef) pathToShaMap.set(item.sourceRef, { ...entry, name: item.name });
      return { ...entry, bytes: res.bytes, cacheKey: statSig };
    }

    function invalidateThumbFingerprintCache() {
      if (shaCache instanceof Map) {
        for (const k of [...shaCache.keys()]) {
          if (k.startsWith('thumb|') || k.startsWith('thumbCloud|') || k.startsWith('tfs|') || k.startsWith('ta|')) {
            shaCache.delete(k);
          }
        }
      }
      localThumbsInputHash = '';
      try { localStorage.removeItem(LOCAL_THUMBS_HASH_KEY); } catch (_) {}
    }

    // ---- スマート同期・アップロード範囲判定 ----
    function _hasNonEmptyRoomValue(v) {
      if (!v) return false;
      if (typeof v === 'string') return v.trim().length > 0;
      if (Array.isArray(v)) return v.length > 0;
      if (typeof v === 'object') {
        return !!(
          (typeof v.path === 'string' && v.path.trim()) ||
          (typeof v.url === 'string' && v.url.trim()) ||
          (typeof v.dataUrl === 'string' && v.dataUrl.trim()) ||
          (typeof v.ref === 'string' && v.ref.trim()) ||
          (typeof v.src === 'string' && v.src.trim()) ||
          (typeof v.cloudSha === 'string' && v.cloudSha.trim()) ||
          (typeof v.name === 'string' && v.name.trim())
        );
      }
      return false;
    }
    function isSceneSubstantive(s) {
      if (!s || typeof s !== 'object') return false;
      if (_hasNonEmptyRoomValue(s.bg) || _hasNonEmptyRoomValue(s.background) || _hasNonEmptyRoomValue(s.bgPath) || _hasNonEmptyRoomValue(s.bgUrl) || _hasNonEmptyRoomValue(s.bgRef)) return true;
      if (_hasNonEmptyRoomValue(s.fg) || _hasNonEmptyRoomValue(s.foreground) || _hasNonEmptyRoomValue(s.fgPath) || _hasNonEmptyRoomValue(s.fgUrl) || _hasNonEmptyRoomValue(s.fgRef)) return true;
      if (_hasNonEmptyRoomValue(s.bgm) || _hasNonEmptyRoomValue(s.bgms) || _hasNonEmptyRoomValue(s.bgmPath) || _hasNonEmptyRoomValue(s.bgmUrl) || _hasNonEmptyRoomValue(s.bgmName)) return true;
      if ((Array.isArray(s.screens) && s.screens.length > 0) || (Array.isArray(s.markers) && s.markers.length > 0) || (Array.isArray(s.panels) && s.panels.length > 0)) return true;
      if (
        (typeof s.text === 'string' && s.text.trim().length > 0) ||
        (typeof s.body === 'string' && s.body.trim().length > 0) ||
        (typeof s.script === 'string' && s.script.trim().length > 0) ||
        (typeof s.memo === 'string' && s.memo.trim().length > 0) ||
        (typeof s.notes === 'string' && s.notes.trim().length > 0) ||
        (typeof s.content === 'string' && s.content.trim().length > 0) ||
        (Array.isArray(s.blocks) && s.blocks.some(b => b && (typeof b === 'string' ? b.trim().length > 0 : String(b.text || b.val || b.body || b.content || '').trim().length > 0)))
      ) return true;
      return false;
    }
    function hasPreparedCcfoliaRoom(sc) {
      if (!sc || !Array.isArray(sc.ccfRooms) || !sc.ccfRooms.length) return false;
      if (sc.ccfRooms.length > 1) return true;
      return sc.ccfRooms.some(r => {
        const p = r && r.project;
        if (!p || typeof p !== 'object') return false;
        const hasBoardPieces = !!(p.board && Array.isArray(p.board.pieces) && p.board.pieces.length > 0);
        const gd = p.globalDecor;
        const hasDecor = !!(gd && (
          _hasNonEmptyRoomValue(gd.bg) ||
          _hasNonEmptyRoomValue(gd.fg) ||
          (Array.isArray(gd.screens) && gd.screens.length > 0) ||
          (Array.isArray(gd.markers) && gd.markers.length > 0)
        ));
        const scenes = Array.isArray(p.scenes) ? p.scenes : [];
        const hasSubstantiveScenes = scenes.length >= 2 || scenes.some(isSceneSubstantive);
        return !!(
          (Array.isArray(p.stocks) && p.stocks.length > 0) ||
          (Array.isArray(p.npcs) && p.npcs.length > 0) ||
          hasSubstantiveScenes ||
          (Array.isArray(p.cutins) && p.cutins.length > 0) ||
          (Array.isArray(p.bookmarks) && p.bookmarks.length > 0) ||
          hasBoardPieces ||
          hasDecor
        );
      });
    }
    const preparedRoomCache = new Map(); // scId -> { updatedAt, prepared }
    let eligibleCountRefreshInFlight = null;
    function getPreparedRoomFlagCached(sc) {
      if (!sc || sc.id == null) return false;
      const sid = String(sc.id);
      const upd = Number(sc.updatedAt || 0);
      if (sc._detailHydrated !== false) {
        const prepared = hasPreparedCcfoliaRoom(sc);
        preparedRoomCache.set(sid, { updatedAt: upd, prepared });
        return prepared;
      }
      const hit = preparedRoomCache.get(sid);
      if (hit && hit.updatedAt === upd) return hit.prepared;
      return null;
    }
    function computeEligibleScenarioSummarySync(cs) {
      const c = cs || getSettings();
      const scenarios = (typeof appState !== 'undefined' && Array.isArray(appState.scenarios))
        ? appState.scenarios.filter(s => s && s.id && String(s.id) !== '_default')
        : [];
      const total = scenarios.length;
      if (c.uploadScope === 'all') {
        return { eligible: total, total, pending: 0 };
      }
      let eligible = 0;
      let pending = 0;
      for (let i = 0; i < scenarios.length; i++) {
        const sc = scenarios[i];
        if (sc.cloudKeepAssets || sc.pinnedOffline || isScenarioPinned(sc.id)) {
          eligible++;
          continue;
        }
        const prep = getPreparedRoomFlagCached(sc);
        if (prep === true) eligible++;
        else if (prep === null) pending++;
      }
      return { eligible, total, pending };
    }
    async function refreshEligibleScenarioCountAsync() {
      const cs = getSettings();
      const snap = computeEligibleScenarioSummarySync(cs);
      const updateDom = s => {
        const el = document.getElementById('cloudEligibleScopeCount');
        if (el) el.textContent = `${s.eligible} / ${s.total} 件`;
      };
      if (!snap.pending) {
        updateDom(snap);
        return snap;
      }
      if (eligibleCountRefreshInFlight) return await eligibleCountRefreshInFlight;
      const run = (async () => {
        const scenarios = (typeof appState !== 'undefined' && Array.isArray(appState.scenarios))
          ? appState.scenarios.filter(s => s && s.id && String(s.id) !== '_default')
          : [];
        const need = scenarios.filter(sc => {
          if (sc.cloudKeepAssets || sc.pinnedOffline || isScenarioPinned(sc.id)) return false;
          return getPreparedRoomFlagCached(sc) === null;
        });
        if (need.length) {
          const CONC = 16;
          let idx = 0;
          await Promise.all(Array.from({ length: Math.min(CONC, need.length) }, async () => {
            while (idx < need.length) {
              const sc = need[idx++];
              const sid = String(sc.id);
              const det = await readScenarioDetailAsync(sid).catch(() => null);
              const prepared = det ? hasPreparedCcfoliaRoom(Object.assign({}, sc, det)) : false;
              preparedRoomCache.set(sid, { updatedAt: Number(sc.updatedAt || 0), prepared });
            }
          }));
        }
        const finalSnap = computeEligibleScenarioSummarySync(getSettings());
        updateDom(finalSnap);
        return finalSnap;
      })();
      eligibleCountRefreshInFlight = run;
      try { return await run; } finally { if (eligibleCountRefreshInFlight === run) eligibleCountRefreshInFlight = null; }
    }
    function isScenarioAssetsEligible(sc, cs) {
      if (!sc || typeof sc !== 'object') return false;
      if (cs && cs.uploadScope === 'all') return true;
      return !!(
        sc.cloudKeepAssets ||
        sc.pinnedOffline ||
        isScenarioPinned(sc.id) ||
        hasPreparedCcfoliaRoom(sc)
      );
    }
    function isDistributionZipExcluded(item, cs) {
      if (!item || item.isThumb) return false;
      if (cs && cs.excludeRawDistributionZip === false) return false;
      const nm = String(item.name || item.sourceRef || item.rel || '');
      return item.kind === 'zip' || /\.zip$/i.test(nm);
    }
    function isPdfItem(item) {
      if (!item || item.isThumb) return false;
      const nm = String(item.name || item.sourceRef || item.rel || '');
      const mime = String(item.mime || item.origMime || '');
      return item.kind === 'pdf' || /\.pdf$/i.test(nm) || /^application\/pdf$/i.test(mime);
    }
    function isAudioItem(item) {
      if (!item || item.isThumb) return false;
      const nm = String(item.name || item.sourceRef || item.rel || '');
      const mime = String(item.mime || item.origMime || '');
      return item.kind === 'audio' || /\.(mp3|wav|ogg|m4a|flac|aac|weba)$/i.test(nm) || /^audio\//i.test(mime);
    }
    function isPdfOrAudioIndividuallyExcluded(item, cs) {
      if (!item || item.isThumb || !cs) return false;
      if (cs.excludePdfFromCloudPack && isPdfItem(item)) return true;
      if (cs.excludeAudioFromCloudPack && isAudioItem(item)) return true;
      return false;
    }
    function isLargePdfOrAudioExcluded(item, byteSize, cs) {
      if (!item || item.isThumb) return false;
      const limMB = Number(cs && cs.excludeLargePdfOverMB);
      if (!(limMB > 0)) return false;
      const sz = Number(byteSize) || 0;
      if (sz <= limMB * 1024 * 1024) return false;
      return isPdfItem(item) || isAudioItem(item);
    }

    function computeCommonAssetUsage(srcState) {
      const st = srcState || appState;
      const commonList = Array.isArray(st.imageAssets) ? st.imageAssets : [];
      const byRef = new Map();
      commonList.forEach(a => {
        if (!a || typeof a !== 'object') return;
        const keys = [a.id, a.dataUrl, a.path, a.rel, a.ref, a.name].filter(Boolean).map(String);
        keys.forEach(k => {
          if (!byRef.has(k)) byRef.set(k, new Set());
          byRef.get(k).add(a.id || k);
        });
      });
      const usageMap = new Map(); // commonId -> Set<scenarioId>
      const addHit = (val, scId) => {
        if (!val || typeof val !== 'string') return;
        const hits = byRef.get(val);
        if (!hits) return;
        hits.forEach(cid => {
          if (!usageMap.has(cid)) usageMap.set(cid, new Set());
          usageMap.get(cid).add(scId);
        });
      };
      const scanRoomTree = (node, scId) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(x => scanRoomTree(x, scId)); return; }
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (typeof v === 'string') addHit(v, scId);
          else if (v && typeof v === 'object') scanRoomTree(v, scId);
        }
      };
      (st.scenarios || []).forEach(sc => {
        if (!sc || !sc.id) return;
        if (sc._detailHydrated === false && Array.isArray(sc.usedAssetIds)) {
          sc.usedAssetIds.forEach(cid => {
            if (!cid) return;
            if (!usageMap.has(cid)) usageMap.set(cid, new Set());
            usageMap.get(cid).add(sc.id);
          });
          return;
        }
        if (Array.isArray(sc.ccfRooms)) scanRoomTree(sc.ccfRooms, sc.id);
        if (Array.isArray(sc.images)) scanRoomTree(sc.images, sc.id);
      });
      if (Array.isArray(st.unlinkedCcfRooms)) scanRoomTree(st.unlinkedCcfRooms, '_default');
      return usageMap;
    }

    function pushCandidate(candidates, seenKeys, item) {
      if (!item || !item.sourceRef) return;
      const k = `${item.sourceType}:${item.sourceRef}:${item.isThumb ? 'T' : 'F'}`;
      if (seenKeys.has(k)) return;
      seenKeys.add(k);
      candidates.push(item);
    }

    function refToCandidate(val, nameHint, scenarioId, isThumb, extra) {
      if (!val || typeof val !== 'string') return null;
      const ex = extra || {};
      if (val.startsWith('@img:')) {
        const h = val.slice(5);
        return { sourceType: isThumb ? 'thumbWebp' : 'idbImg', sourceRef: h, refKey: val, name: nameHint || (h + '.webp'), scenarioId, isThumb: !!isThumb, kind: ex.kind || 'image', rel: ex.rel || '' };
      }
      if (val.startsWith('blob:')) {
        const h = typeof imgUrlToHash !== 'undefined' ? imgUrlToHash.get(val) : '';
        if (h) return { sourceType: isThumb ? 'thumbWebp' : 'idbImg', sourceRef: h, refKey: '@img:' + h, name: nameHint || (h + '.webp'), scenarioId, isThumb: !!isThumb, kind: ex.kind || 'image', rel: ex.rel || '' };
      }
      if (val.startsWith('data:image/')) {
        if (typeof hashStr === 'function') {
          const h = typeof urlToRef === 'function' ? urlToRef(val) : '';
          if (h && h.startsWith('@img:')) {
            return { sourceType: isThumb ? 'thumbWebp' : 'idbImg', sourceRef: h.slice(5), refKey: h, name: nameHint || 'image.webp', scenarioId, isThumb: !!isThumb, kind: ex.kind || 'image', rel: ex.rel || '' };
          }
        }
        return { sourceType: 'dataUrl', sourceRef: val, refKey: '', name: nameHint || 'image.png', scenarioId, isThumb: !!isThumb, kind: ex.kind || 'image', rel: ex.rel || '' };
      }
      if (window.WebBridge && WebBridge.isAssetRef(val)) {
        return { sourceType: isThumb ? 'thumbAsset' : 'idbAsset', sourceRef: val, refKey: val, name: nameHint || WebBridge.assetBasename(val), scenarioId, isThumb: !!isThumb, kind: ex.kind || 'asset', rel: ex.rel || '' };
      }
      if (isThumb && isCloudAssetRef(val)) {
        const p = parseCloudAssetRef(val);
        if (p) return { sourceType: 'thumbCloudSha', sourceRef: p.sha256, refKey: val, name: nameHint || p.name, scenarioId, isThumb: true, kind: 'thumb', rel: ex.rel || '' };
      }
      if (IS_ELECTRON && path && /^([A-Za-z]:[\\/]|\\\\|\/)/.test(val) && !/^zipview:/i.test(val)) {
        return { sourceType: isThumb ? 'thumbFsPath' : 'fsPath', sourceRef: val, refKey: val, name: nameHint || path.basename(val), scenarioId, isThumb: !!isThumb, kind: ex.kind || 'file', rel: ex.rel || '' };
      }
      return null;
    }

    function collectSyncCandidates(cs, skipScenarioIds, fullState) {
      const st = fullState || appState;
      const candidates = [];
      const seenKeys = new Set();
      const usageMap = computeCommonAssetUsage(st);

      if (st.botAvatarData) {
        pushCandidate(candidates, seenKeys, refToCandidate(st.botAvatarData, 'bot_avatar.webp', '_common', false, { kind: 'image' }));
      }

      // 1) 全シナリオの表紙・ホバーサムネイルは常に軽量WebP同期 (meta/thumbs_pack.zip)
      (st.scenarios || []).forEach(sc => {
        if (!sc) return;
        const thumbList = [sc.imageUrl, ...(Array.isArray(sc.hoverImages) ? sc.hoverImages : [])].filter(Boolean);
        thumbList.forEach((srcUrl, idx) => {
          const suffix = idx === 0 ? 'thumb.webp' : `hover_${idx}_thumb.webp`;
          const c = refToCandidate(srcUrl, `${sc.title || sc.id}_${suffix}`, sc.id, true, { kind: 'thumb' });
          if (c) pushCandidate(candidates, seenKeys, c);
        });
        if (!isScenarioAssetsEligible(sc, cs)) return;
        if (skipScenarioIds && sc.id != null && skipScenarioIds.has(String(sc.id))) return;

        const excludeZip = !(cs && cs.excludeRawDistributionZip === false);
        const pushScenarioCand = cand => {
          if (!cand) return;
          if (excludeZip && isDistributionZipExcluded(cand, cs)) return;
          if (isPdfOrAudioIndividuallyExcluded(cand, cs)) return;
          pushCandidate(candidates, seenKeys, cand);
        };
        // 2) 対象シナリオの実体ファイル（画像・資料・ZIP未解凍・部屋素材）
        if (sc.imageUrl) pushScenarioCand(refToCandidate(sc.imageUrl, 'cover.png', sc.id, false, { kind: 'image' }));
        (sc.hoverImages || []).forEach((u, idx) => pushScenarioCand(refToCandidate(u, `hover_${idx}.png`, sc.id, false, { kind: 'image' })));
        (sc.images || []).forEach(im => {
          if (!im) return;
          pushScenarioCand(refToCandidate(im.dataUrl || im.path || im.rel, im.name || 'asset', sc.id, false, { kind: 'image' }));
          if (IS_ELECTRON && im.rel && DATA_ROOT && path) {
            pushScenarioCand(refToCandidate(path.resolve(DATA_ROOT, im.rel), im.name, sc.id, false, { kind: 'image', rel: im.rel }));
          }
        });
        const _docBase = s => (typeof path !== 'undefined' && path && typeof path.basename === 'function') ? path.basename(s) : String(s || '').split(/[\\/]/).pop();
        (sc.docs || []).forEach(d => {
          if (!d) return;
          const docNameHint = d.origName || (d.path ? _docBase(d.path) : '') || (d.rel ? _docBase(d.rel) : '') || d.name;
          if (d.ref) pushScenarioCand(refToCandidate(d.ref, docNameHint, sc.id, false, { kind: 'doc', rel: d.rel || '' }));
          if (d.path) pushScenarioCand(refToCandidate(d.path, docNameHint, sc.id, false, { kind: 'doc', rel: d.rel || '' }));
          if (IS_ELECTRON && d.rel && DATA_ROOT && path) {
            pushScenarioCand(refToCandidate(path.resolve(DATA_ROOT, d.rel), docNameHint, sc.id, false, { kind: 'doc', rel: d.rel }));
          }
        });
        if (!excludeZip && sc.sourcePath && /\.zip$/i.test(sc.sourcePath)) {
          pushScenarioCand(refToCandidate(sc.sourcePath, path ? path.basename(sc.sourcePath) : 'archive.zip', sc.id, false, { kind: 'zip' }));
        }
        const scanAnyRefs = obj => {
          if (!obj || typeof obj !== 'object') return;
          if (Array.isArray(obj)) { obj.forEach(scanAnyRefs); return; }
          for (const k of Object.keys(obj)) {
            const v = obj[k];
            if (typeof v === 'string') {
              const kindHint = (k === 'sePath' || k === 'seDataUrl' || obj.type === 'audio') ? 'audio'
                : (obj.type === 'pdf' ? 'pdf' : (obj.type === 'zip' ? 'zip' : 'asset'));
              if (v.startsWith('@img:') || v.startsWith('blob:') || v.startsWith('data:image/') || v.startsWith('idb-asset://')) {
                pushScenarioCand(refToCandidate(v, obj.name || obj.seName || k, sc.id, false, { kind: kindHint }));
              } else if (IS_ELECTRON && (k === 'path' || k === 'filePath' || k === 'sePath' || k === 'imgPath') && /^([A-Za-z]:[\\/]|\\\\|\/)/.test(v)) {
                pushScenarioCand(refToCandidate(v, obj.name || obj.seName || '', sc.id, false, { kind: kindHint }));
              }
            } else if (v && typeof v === 'object') {
              scanAnyRefs(v);
            }
          }
        };
        if (Array.isArray(sc.fullBlockData)) scanAnyRefs(sc.fullBlockData);
        if (Array.isArray(sc.secretHOs)) scanAnyRefs(sc.secretHOs);
        if (Array.isArray(sc.ccfRooms)) scanAnyRefs(sc.ccfRooms);
      });

      // 3) マイライブラリ（共通素材）：部屋割当済み または 「☁️常時持ち歩く」のみ実体アップロード
      (appState.imageAssets || []).forEach(a => {
        if (!a || typeof a !== 'object') return;
        const usedSc = usageMap.get(a.id);
        a._usedInScenarios = usedSc ? [...usedSc] : [];
        const isAssigned = !!(usedSc && usedSc.size > 0);
        if (!isAssigned && !a.cloudAlwaysCarry) return;
        const src = a.dataUrl || a.ref || a.path || (IS_ELECTRON && a.rel && DATA_ROOT && path ? path.resolve(DATA_ROOT, a.rel) : '');
        const cand = refToCandidate(src, a.name || 'common_asset', '_common', false, { kind: a.type || 'common' });
        if (cand && !isDistributionZipExcluded(cand, cs) && !isPdfOrAudioIndividuallyExcluded(cand, cs)) {
          pushCandidate(candidates, seenKeys, cand);
        }
      });

      return { candidates, usageMap };
    }

    // ---- 差分キュー永続化 & ワーカー（ZIPパック単位） ----
    async function loadPersistedQueue() {
      if (queueLoaded) return cloudUploadQueue;
      queueLoaded = true;
      try {
        if (typeof window.idbGetRaw === 'function') {
          const arr = await window.idbGetRaw(QUEUE_KV_KEY);
          if (Array.isArray(arr)) {
            cloudUploadQueue = arr.filter(q => q && q.packType && q.packKey);
          }
        }
      } catch (_) {}
      updateHeaderBadges();
      return cloudUploadQueue;
    }
    async function savePersistedQueue() {
      try { localStorage.setItem('taku_cloud_queue_len', String(cloudUploadQueue.length)); } catch (_) {}
      if (typeof window.idbSetRaw === 'function') {
        try { await window.idbSetRaw(QUEUE_KV_KEY, cloudUploadQueue); } catch (_) {}
      }
      updateHeaderBadges();
      updateExitModalProgress();
    }
    async function purgeUploadQueue(opts) {
      await loadPersistedQueue();
      if (!cloudUploadQueue.length) return 0;
      if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return 0;
      const cs = getSettings();
      const scById = new Map();
      (appState.scenarios || []).forEach(s => { if (s && s.id != null) scById.set(String(s.id), s); });
      const liveScIds = new Set(scById.keys());
      const eligibleScIds = new Set();
      if (cs.uploadScope === 'all') {
        liveScIds.forEach(id => eligibleScIds.add(id));
      } else {
        const queuedSids = new Set(cloudUploadQueue.filter(q => q && q.packType === 'scenario' && q.scenarioId).map(q => String(q.scenarioId)));
        for (const sid of queuedSids) {
          const sc = scById.get(sid);
          if (!sc) continue;
          if (isScenarioAssetsEligible(sc, cs)) {
            eligibleScIds.add(sid);
            continue;
          }
          if (sc._detailHydrated === false) {
            const det = await readScenarioDetailAsync(sid).catch(() => null);
            const mergedSc = det ? Object.assign({}, sc, det) : sc;
            if (isScenarioAssetsEligible(mergedSc, cs)) eligibleScIds.add(sid);
          }
        }
      }
      const before = cloudUploadQueue.length;
      const seenPack = new Set();

      cloudUploadQueue = cloudUploadQueue.filter(q => {
        if (!q || !q.packType || !q.packKey) return false;
        if (q.packType === 'scenario') {
          const sid = String(q.scenarioId || '');
          if (!sid || !liveScIds.has(sid)) return false;
          if (cs.uploadScope !== 'all' && !eligibleScIds.has(sid)) return false;
        }
        if (seenPack.has(q.packKey)) return false;
        seenPack.add(q.packKey);
        return true;
      });
      const removed = before - cloudUploadQueue.length;
      if (removed > 0) {
        if (opts && opts.skipSave) {
          try { localStorage.setItem('taku_cloud_queue_len', String(cloudUploadQueue.length)); } catch (_) {}
          updateHeaderBadges();
          updateExitModalProgress();
        } else {
          await savePersistedQueue();
        }
      }
      return removed;
    }

    async function resetUploadQueue() {
      queueResetGen++;
      cloudUploadQueue = [];
      queueLoaded = true;
      try { localStorage.setItem('taku_cloud_queue_len', '0'); } catch (_) {}
      if (typeof window.idbSetRaw === 'function') {
        try { await window.idbSetRaw(QUEUE_KV_KEY, []); } catch (_) {}
      }
      updateHeaderBadges();
      updateExitModalProgress();
      renderSettingsUI();
      if (typeof toast === 'function') toast('🧹 未送信の同期キューをリセットしました（0件）');
      return 0;
    }

    async function buildCloudMetadataPayload(usageMap, fullState) {
      const srcFull = fullState || (typeof buildFullExportState === 'function' ? await buildFullExportState() : appState);
      const stateCopy = sanitizeForCloudSync(srcFull);
      if (stateCopy && Array.isArray(stateCopy.scenarios)) {
        stateCopy.scenarios.forEach(sc => {
          if (sc && typeof sc === 'object' && 'docTexts' in sc) delete sc.docTexts;
        });
      }
      const libUsage = {};
      if (usageMap) usageMap.forEach((set, id) => { libUsage[id] = [...set]; });
      const payload = {
        schemaVersion: 2,
        exportedAt: Date.now(),
        appVersion: typeof APP_VERSION !== 'undefined' ? APP_VERSION : 'test49',
        state: stateCopy,
        libraryMeta: {
          categories: appState.imageCategories || [],
          assets: (appState.imageAssets || []).map(a => ({
            id: a.id,
            name: a.name,
            category: a.category,
            tags: a.tags || [],
            cloudAlwaysCarry: !!a.cloudAlwaysCarry,
            usedInScenarios: libUsage[a.id] || []
          })),
          cutinPackages: appState.ccfCutinPackages || []
        }
      };
      return payload;
    }

    async function loadManifestCache() {
      try {
        if (typeof window.idbGetRaw === 'function') {
          const cached = await window.idbGetRaw(MANIFEST_KV_KEY);
          if (cached && typeof cached === 'object') {
            if (cached.files) Object.assign(remoteManifest, cached.files);
            if (cached.refToSha) Object.assign(refToSha, cached.refToSha);
            if (cached.scenarioAssets) Object.assign(scenarioAssets, cached.scenarioAssets);
            if (cached.packs) Object.assign(packManifest, cached.packs);
            if (cached.thumbsPackHash) remoteThumbsPackHash = String(cached.thumbsPackHash);
          }
        }
      } catch (_) {}
    }
    async function saveManifestCache() {
      if (typeof window.idbSetRaw === 'function') {
        try {
          await window.idbSetRaw(MANIFEST_KV_KEY, {
            updatedAt: Date.now(),
            files: remoteManifest,
            refToSha,
            scenarioAssets,
            packs: packManifest,
            thumbsPackHash: remoteThumbsPackHash
          });
        } catch (_) {}
      }
    }

    // ---- クラウド側 3世代ローテーションバックアップ ----
    function countTotalRooms(st) {
      let n = Array.isArray(st && st.unlinkedCcfRooms) ? st.unlinkedCcfRooms.length : 0;
      ((st && st.scenarios) || []).forEach(sc => { if (sc && Array.isArray(sc.ccfRooms)) n += sc.ccfRooms.length; });
      return n;
    }
    function sameDayYmd(tsA, tsB) {
      if (!tsA || !tsB) return false;
      const a = new Date(tsA), b = new Date(tsB);
      return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }
    async function saveCloudBackupRotation(targets, payload, force) {
      const now = Date.now();
      const scCount = Array.isArray(payload && payload.state && payload.state.scenarios) ? payload.state.scenarios.length : 0;
      if (lastCloudBackupAt) {
        const elapsed = now - lastCloudBackupAt;
        if (!force && elapsed < BACKUP_ROTATE_THROTTLE_MS) return;
        if (force && elapsed < BACKUP_FORCE_MIN_INTERVAL_MS && lastCloudBackupCount === scCount) return;
      }
      const roomCount = countTotalRooms(payload && payload.state);
      const snapObj = {
        schemaVersion: 2,
        savedAt: now,
        scenarioCount: scCount,
        roomCount,
        state: payload.state,
        libraryMeta: payload.libraryMeta
      };
      const gz = await window.CloudCodec.gzipCompress(JSON.stringify(snapObj));

      const updateTargetBackups = async (readFn, writeFn, readIndexFn, writeIndexFn) => {
        let idx = (await readIndexFn()) || { gens: {} };
        if (!idx.gens || typeof idx.gens !== 'object') idx.gens = {};
        const g1 = idx.gens['1'];
        if (scCount <= 2 && g1 && Number(g1.scenarioCount) >= 10) {
          console.warn(`[CloudSync] saveCloudBackupRotation skipped: scenarioCount dropped (${g1.scenarioCount} -> ${scCount})`);
          return;
        }
        const g2 = idx.gens['2'];
        const g3 = idx.gens['3'];

        // 2 -> 3（前日分または過去世代を残す。3が無い場合や2が別日/12h超の場合は3へ繰り下げ）
        if (g2) {
          const shouldRotate3 = !g3 || !sameDayYmd(g2.savedAt, now) || (now - (g3.savedAt || 0) >= 12 * 3600 * 1000);
          if (shouldRotate3) {
            const b2 = await readFn('backup_2.json.gz');
            if (b2) {
              await writeFn('backup_3.json.gz', b2, { savedAt: String(g2.savedAt || 0), scenarioCount: String(g2.scenarioCount || 0) });
              idx.gens['3'] = { ...g2, gen: 3 };
            }
          }
        }
        // 1 -> 2
        if (g1) {
          const b1 = await readFn('backup_1.json.gz');
          if (b1) {
            await writeFn('backup_2.json.gz', b1, { savedAt: String(g1.savedAt || 0), scenarioCount: String(g1.scenarioCount || 0) });
            idx.gens['2'] = { ...g1, gen: 2 };
          }
        }
        // new -> 1
        await writeFn('backup_1.json.gz', gz, { savedAt: String(now), scenarioCount: String(scCount), roomCount: String(roomCount) });
        idx.gens['1'] = { gen: 1, savedAt: now, scenarioCount: scCount, roomCount, size: gz.byteLength };
        await writeIndexFn(idx);
      };

      const updateGDriveBackupsByRename = async () => {
        const fIds = await ensureDriveFolders();
        const bFiles = await listDriveFolderFiles(fIds.backups);
        let idx = { gens: {} };
        const idxFile = bFiles.get('backups_index.json');
        if (idxFile) {
          try {
            const parsed = JSON.parse(new TextDecoder().decode(await downloadDriveFile(idxFile.id)));
            if (parsed && typeof parsed === 'object') idx = parsed;
          } catch (_) {}
        }
        if (!idx.gens || typeof idx.gens !== 'object') idx.gens = {};
        const g1 = idx.gens['1'];
        if (scCount <= 2 && g1 && Number(g1.scenarioCount) >= 10) {
          console.warn(`[CloudSync] saveCloudBackupRotation skipped: scenarioCount dropped (${g1.scenarioCount} -> ${scCount})`);
          return;
        }
        const g2 = idx.gens['2'];
        const g3 = idx.gens['3'];
        const f1 = bFiles.get('backup_1.json.gz');
        const f2 = bFiles.get('backup_2.json.gz');
        const f3 = bFiles.get('backup_3.json.gz');

        // Google Drive上でリネームのみでローテーション（PCへのダウンロード＆再アップロードを廃止）
        let rotated2To3 = false;
        if (f2) {
          const g2SavedAt = (g2 && g2.savedAt) || (f2.appProperties && Number(f2.appProperties.savedAt)) || 0;
          const g3SavedAt = (g3 && g3.savedAt) || (f3 && f3.appProperties && Number(f3.appProperties.savedAt)) || 0;
          const shouldRotate3 = !f3 || !g3 || !sameDayYmd(g2SavedAt, now) || (now - g3SavedAt >= 12 * 3600 * 1000);
          if (shouldRotate3) {
            if (f3) {
              try { await trashDriveFile(f3.id); } catch (e) { logSoft('trashOldB3', e); }
              bFiles.delete('backup_3.json.gz');
            }
            const renamed3 = await renameDriveFile(f2.id, 'backup_3.json.gz', {
              savedAt: String(g2SavedAt || 0),
              scenarioCount: String((g2 && g2.scenarioCount) || (f2.appProperties && f2.appProperties.scenarioCount) || 0)
            });
            bFiles.set('backup_3.json.gz', renamed3);
            bFiles.delete('backup_2.json.gz');
            if (g2) idx.gens['3'] = { ...g2, gen: 3 };
            rotated2To3 = true;
          }
        }
        if (f1) {
          if (f2 && !rotated2To3) {
            try { await trashDriveFile(f2.id); } catch (e) { logSoft('trashOldB2', e); }
            bFiles.delete('backup_2.json.gz');
          }
          const g1SavedAt = (g1 && g1.savedAt) || (f1.appProperties && Number(f1.appProperties.savedAt)) || 0;
          const renamed2 = await renameDriveFile(f1.id, 'backup_2.json.gz', {
            savedAt: String(g1SavedAt || 0),
            scenarioCount: String((g1 && g1.scenarioCount) || (f1.appProperties && f1.appProperties.scenarioCount) || 0)
          });
          bFiles.set('backup_2.json.gz', renamed2);
          bFiles.delete('backup_1.json.gz');
          if (g1) idx.gens['2'] = { ...g1, gen: 2 };
        }
        const cur1 = bFiles.get('backup_1.json.gz');
        const up1 = await uploadDriveResumable(
          fIds.backups,
          'backup_1.json.gz',
          gz,
          'application/gzip',
          cur1 ? cur1.id : null,
          { savedAt: String(now), scenarioCount: String(scCount), roomCount: String(roomCount) }
        );
        bFiles.set('backup_1.json.gz', up1);
        idx.gens['1'] = { gen: 1, savedAt: now, scenarioCount: scCount, roomCount, size: gz.byteLength };
        const idxBytes = new TextEncoder().encode(JSON.stringify(idx));
        const upIdx = await uploadDriveResumable(fIds.backups, 'backups_index.json', idxBytes, 'application/json', idxFile ? idxFile.id : null);
        bFiles.set('backups_index.json', upIdx);
      };

      try {
        const ops = [];
        if (targets.gdrive && gdriveToken && !gdriveNeedsReauth) {
          ops.push(updateGDriveBackupsByRename());
        }
        if (targets.folder) {
          ops.push(updateTargetBackups(
            async name => await readFolderSyncFile(targets.folder, ['backups', name]),
            async (name, bytes) => { await writeFolderSyncFile(targets.folder, ['backups', name], bytes); },
            async () => {
              const u8 = await readFolderSyncFile(targets.folder, ['backups', 'backups_index.json']);
              if (!u8) return null;
              try { return JSON.parse(new TextDecoder().decode(u8)); } catch (_) { return null; }
            },
            async idx => {
              await writeFolderSyncFile(targets.folder, ['backups', 'backups_index.json'], new TextEncoder().encode(JSON.stringify(idx)));
            }
          ));
        }
        await Promise.all(ops);
        lastCloudBackupAt = now;
        lastCloudBackupCount = scCount;
        try { localStorage.setItem('taku_last_cloud_backup_at', String(now)); } catch (_) {}
        try { localStorage.setItem('taku_last_cloud_backup_count', String(scCount)); } catch (_) {}
      } catch (e) {
        console.warn('[CloudSync] backup rotation skipped:', e);
      }
    }

    function pruneManifestData() {
      if (typeof appState === 'undefined' || !appState || !Array.isArray(appState.scenarios)) return false;
      const scenarios = appState.scenarios;
      if (scenarios.length === 0 && Object.keys(scenarioAssets).length >= 5) return false;

      let changed = false;
      const liveScIds = new Set(scenarios.filter(s => s && s.id).map(s => String(s.id)));

      // 1) 削除済みシナリオIDの scenarioAssets / packManifest を削除
      for (const sid of Object.keys(scenarioAssets)) {
        if (!liveScIds.has(String(sid))) { delete scenarioAssets[sid]; changed = true; }
      }
      for (const pk of Object.keys(packManifest)) {
        if (pk.startsWith('scenario:') && !liveScIds.has(pk.slice('scenario:'.length))) {
          delete packManifest[pk];
          changed = true;
        }
      }

      // 2) 現行シナリオ・共通素材・送信待ちキューで使われている参照キー／SHAを収集（docTextsは除外して高速化）
      const liveRefs = new Set();
      const liveShas = new Set();
      const addRefStr = v => {
        if (typeof v !== 'string' || !v) return;
        liveRefs.add(v);
        if (v.startsWith('blob:') && typeof imgUrlToHash !== 'undefined') {
          const h = imgUrlToHash.get(v);
          if (h) liveRefs.add('@img:' + h);
        } else if (isCloudAssetRef(v)) {
          const p = parseCloudAssetRef(v);
          if (p && p.sha256) liveShas.add(p.sha256.toLowerCase());
        }
      };
      const walkLive = node => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i++) walkLive(node[i]);
          return;
        }
        for (const k of Object.keys(node)) {
          if (k === 'docTexts') continue;
          const v = node[k];
          if (typeof v === 'string') {
            if (k === 'cloudSha' && /^[0-9a-f]{64}$/i.test(v)) {
              liveShas.add(v.toLowerCase());
            } else if (k === 'rel' && IS_ELECTRON && typeof DATA_ROOT !== 'undefined' && DATA_ROOT && typeof path !== 'undefined' && v) {
              try { liveRefs.add(path.resolve(DATA_ROOT, v)); } catch (_) {}
            } else if (
              v.startsWith('@img:') || v.startsWith('blob:') ||
              v.startsWith('idb-asset://') || v.startsWith('cloud-asset://') ||
              /^[A-Za-z]:[\\/]/.test(v)
            ) {
              addRefStr(v);
            }
          } else if (v && typeof v === 'object') {
            walkLive(v);
          }
        }
      };
      for (const sc of scenarios) {
        if (sc) walkLive(sc);
      }
      if (appState.imageAssets) walkLive(appState.imageAssets);
      if (appState.unlinkedCcfRooms) walkLive(appState.unlinkedCcfRooms);
      if (appState.ccfCutinPackages) walkLive(appState.ccfCutinPackages);
      if (typeof appState.botAvatarData === 'string') addRefStr(appState.botAvatarData);
      for (const q of cloudUploadQueue) {
        if (!q || !Array.isArray(q.items)) continue;
        for (const it of q.items) {
          if (!it) continue;
          if (it.refKey) liveRefs.add(String(it.refKey));
          if (it.sha256) liveShas.add(String(it.sha256).toLowerCase());
        }
      }

      // 3) refToSha のうち未使用ローカル絶対パス（^[A-Za-z]:[\\/]）および削除済みシナリオ専用エントリを剪定
      const ABS_WIN_RE = /^[A-Za-z]:[\\/]/;
      for (const [rKey, info] of Object.entries(refToSha)) {
        if (ABS_WIN_RE.test(rKey) && !liveRefs.has(rKey)) {
          delete refToSha[rKey];
          changed = true;
          continue;
        }
        const sid = info && info.scenarioId ? String(info.scenarioId) : '';
        if (sid && sid !== '_common' && sid !== '_settings' && sid !== '_thumbs' && !liveScIds.has(sid) && !liveRefs.has(rKey)) {
          delete refToSha[rKey];
          changed = true;
        }
      }

      // 4) 残存 scenarioAssets / refToSha / 現行シナリオから参照されているSHA集合を作成し、remoteManifest の孤立SHAおよび不要フルパスを剪定
      const referencedShas = new Set(liveShas);
      for (const list of Object.values(scenarioAssets)) {
        if (!Array.isArray(list)) continue;
        for (const ent of list) {
          if (!ent || typeof ent !== 'object') continue;
          if (ent.sha256) referencedShas.add(String(ent.sha256).toLowerCase());
          if (typeof ent.refKey === 'string' && ABS_WIN_RE.test(ent.refKey)) {
            delete ent.refKey;
            changed = true;
          }
        }
      }
      for (const info of Object.values(refToSha)) {
        if (!info || typeof info !== 'object') continue;
        if (info.fullSha) referencedShas.add(String(info.fullSha).toLowerCase());
        if (info.thumbSha) referencedShas.add(String(info.thumbSha).toLowerCase());
      }
      for (const sha of Object.keys(remoteManifest)) {
        if (!referencedShas.has(String(sha).toLowerCase())) {
          delete remoteManifest[sha];
          changed = true;
          continue;
        }
        const ent = remoteManifest[sha];
        if (ent && typeof ent === 'object' && typeof ent.refKey === 'string' && ABS_WIN_RE.test(ent.refKey)) {
          delete ent.refKey;
          changed = true;
        }
      }
      return changed;
    }

    async function syncMetadataToTargets(targets, usageMap, opts) {
      const o = opts || {};
      if (pruneManifestData()) manifestDirty = true;
      const fullState = await buildFullExportState();
      const effectiveUsage = usageMap || computeCommonAssetUsage(fullState);
      const payload = await buildCloudMetadataPayload(effectiveUsage, fullState);

      let currentMetaHash = '';
      try {
        const stateSigStr = JSON.stringify({ state: payload.state, libraryMeta: payload.libraryMeta });
        const manifestSigStr = JSON.stringify({
          thumbsPackHash: remoteThumbsPackHash || '',
          packs: packManifest,
          filesCount: Object.keys(remoteManifest).length,
          refCount: Object.keys(refToSha).length,
          scAssetsCount: Object.keys(scenarioAssets).length
        });
        if (window.CloudCodec && typeof window.CloudCodec.sha256Hex === 'function') {
          currentMetaHash = await window.CloudCodec.sha256Hex(new TextEncoder().encode(stateSigStr + '|' + manifestSigStr));
        }
      } catch (_) {}

      const hasRemoteMetaG = !targets.gdrive || !!(gdriveMetaSet && gdriveMetaSet.has('state_meta.json.gz') && gdriveMetaSet.has('manifest.json.gz'));
      const hasRemoteMetaF = !targets.folder || !!(folderMetaSet && folderMetaSet.has('state_meta.json.gz') && folderMetaSet.has('manifest.json.gz'));
      if (
        o.allowNoOpSkip &&
        !o.hadUploads &&
        cloudUploadQueue.length === 0 &&
        !o.remoteStateChanged &&
        !manifestDirty &&
        currentMetaHash &&
        lastSyncedMetaHash &&
        currentMetaHash === lastSyncedMetaHash &&
        hasRemoteMetaG &&
        hasRemoteMetaF
      ) {
        return { skipped: true };
      }

      const manifestObj = {
        schemaVersion: 3,
        updatedAt: Date.now(),
        files: remoteManifest,
        refToSha,
        scenarioAssets,
        packs: packManifest,
        thumbsPackHash: remoteThumbsPackHash || ''
      };
      const [stateGz, manifestGz] = await Promise.all([
        window.CloudCodec.gzipCompress(JSON.stringify(payload)),
        window.CloudCodec.gzipCompress(JSON.stringify(manifestObj))
      ]);

      if (targets.gdrive && gdriveToken && !gdriveNeedsReauth) {
        await ensureDriveFolders();
      }
      const tasks = [];
      if (targets.gdrive && gdriveToken && !gdriveNeedsReauth) {
        tasks.push((async () => {
          const fIds = await ensureDriveFolders();
          const metaFiles = (o.reuseMetaSet && gdriveMetaSet) ? gdriveMetaSet : await listDriveFolderFiles(fIds.meta);
          gdriveMetaSet = metaFiles;
          const curState = metaFiles.get('state_meta.json.gz');
          const curManifest = metaFiles.get('manifest.json.gz');
          const [upState, upManifest] = await Promise.all([
            uploadDriveResumable(fIds.meta, 'state_meta.json.gz', stateGz, 'application/gzip', curState ? curState.id : null),
            uploadDriveResumable(fIds.meta, 'manifest.json.gz', manifestGz, 'application/gzip', curManifest ? curManifest.id : null)
          ]);
          if (upState) {
            metaFiles.set('state_meta.json.gz', upState);
            const sSig = `${upState.modifiedTime || ''}:${upState.size || ''}`;
            if (sSig !== ':') {
              lastRemoteStateMetaSig = sSig;
              try { localStorage.setItem(REMOTE_STATE_META_SIG_KEY, sSig); } catch (_) {}
            }
          }
          if (upManifest) {
            metaFiles.set('manifest.json.gz', upManifest);
            const mSig = `${upManifest.modifiedTime || ''}:${upManifest.size || ''}`;
            if (mSig !== ':') {
              lastRemoteManifestSig = mSig;
              try { localStorage.setItem(REMOTE_MANIFEST_SIG_KEY, mSig); } catch (_) {}
            }
          }
        })());
      }
      if (targets.folder) {
        tasks.push(Promise.all([
          writeFolderSyncFile(targets.folder, ['meta', 'state_meta.json.gz'], stateGz),
          writeFolderSyncFile(targets.folder, ['meta', 'manifest.json.gz'], manifestGz)
        ]));
      }
      tasks.push(saveManifestCache());
      tasks.push(saveCloudBackupRotation(targets, payload, !!o.forceBackup));
      await Promise.all(tasks);
      if (currentMetaHash) {
        lastSyncedMetaHash = currentMetaHash;
        try { localStorage.setItem(LAST_SYNCED_META_HASH_KEY, lastSyncedMetaHash); } catch (_) {}
      }
      manifestDirty = false;
      return { skipped: false };
    }

    async function getActiveTargets(askWebPerm) {
      const cs = getSettings();
      const hasDriveAccount = !!(currentAuthUser || gdriveEmail || gdriveToken);
      const useGDrive = !!(cs.syncGDriveAssets && hasDriveAccount && isTokenUsable() && !gdriveNeedsReauth);
      const folderTarget = cs.folderSyncEnabled ? await ensureFolderTargetReady(askWebPerm) : null;
      const useFolder = !!(folderTarget && (folderTarget.kind === 'electron' || folderTarget.kind === 'web'));
      return { cs, gdrive: useGDrive, folder: useFolder ? folderTarget : null, folderPendingPerm: folderTarget && folderTarget.kind === 'web-needs-perm' };
    }

    function canDownloadFromCloud() {
      const cs = getSettings();
      const hasDriveAccount = !!(currentAuthUser || gdriveEmail || gdriveToken);
      return !!(cs.folderSyncEnabled || (cs.syncGDriveAssets && hasDriveAccount && isTokenUsable() && !gdriveNeedsReauth));
    }

    // ---- 第1段階：サムネイル一括パック (meta/thumbs_pack.zip) 展開 ----
    async function unpackThumbsPackBytes(zipBytes, sig) {
      if (!zipBytes || !zipBytes.byteLength) return 0;
      const zr = await readZipEntries(zipBytes);
      const entryMap = new Map();
      zr.entries.forEach(e => { if (e && !e.dir) entryMap.set(e.name, e); });

      let idxObj = null;
      const idxEnt = entryMap.get('index.json');
      if (idxEnt) {
        try {
          const idxU8 = await zr.readEntry(idxEnt);
          idxObj = JSON.parse(new TextDecoder().decode(idxU8));
        } catch (_) {}
      }

      const list = (idxObj && Array.isArray(idxObj.thumbs)) ? idxObj.thumbs : [];
      const handledEntries = new Set(['index.json']);
      let unpacked = 0;
      const THUMB_IDB_BATCH = 40;
      const thumbBatch = [];
      const flushThumbBatch = async () => {
        if (!thumbBatch.length) return;
        const batch = thumbBatch.splice(0, thumbBatch.length);
        if (typeof idbOpen === 'function') {
          try {
            const db = await idbOpen();
            await new Promise((resolve, reject) => {
              const tx = db.transaction('thumbs', 'readwrite');
              const store = tx.objectStore('thumbs');
              for (const { key, blob } of batch) store.put(blob, key);
              tx.oncomplete = () => resolve();
              tx.onerror = tx.onabort = () => reject(tx.error);
            });
            for (const { key, blob } of batch) {
              if (typeof setThumbUrl === 'function') setThumbUrl(key, blob);
            }
            return;
          } catch (batchErr) {
            console.warn('[CloudSync] thumb batch IDB write fallback:', batchErr);
          }
        }
        for (const { key, blob } of batch) {
          if (typeof window.putIdbThumbBlob === 'function') await window.putIdbThumbBlob(key, blob);
          else if (typeof idbPut === 'function') await idbPut('thumbs', key, blob);
        }
      };

      for (const info of list) {
        if (!info || !info.entry) continue;
        const ent = entryMap.get(info.entry);
        if (!ent) continue;
        handledEntries.add(info.entry);
        try {
          const u8 = await zr.readEntry(ent);
          const mime = info.mime || 'image/webp';
          const blob = new Blob([u8], { type: mime });
          const imgHash = info.imgHash || (info.refKey && info.refKey.startsWith('@img:') ? info.refKey.slice(5) : '');
          if (imgHash) {
            thumbsPackMemMap.set(imgHash, { bytes: u8, mime });
            thumbBatch.push({ key: imgHash, blob });
            if (thumbBatch.length >= THUMB_IDB_BATCH) await flushThumbBatch();
          }
          if (info.sha256) {
            const sha = String(info.sha256).toLowerCase();
            thumbsPackMemMap.set(sha, { bytes: u8, mime });
            remoteManifest[sha] = Object.assign({}, remoteManifest[sha] || {}, {
              name: info.name || ent.name,
              mime,
              size: u8.byteLength,
              isThumb: true,
              scenarioId: info.scenarioId || '',
              refKey: info.refKey || ''
            });
          }
          if (info.refKey) {
            thumbsPackMemMap.set(info.refKey, { bytes: u8, mime });
            const prev = refToSha[info.refKey] || {};
            if (info.sha256) prev.thumbSha = String(info.sha256).toLowerCase();
            if (info.scenarioId && !prev.scenarioId) prev.scenarioId = info.scenarioId;
            refToSha[info.refKey] = prev;
          }
          unpacked++;
          if ((unpacked & 7) === 0) await yieldSyncMain({ respectBusy: true, maxWaitMs: 250 });
        } catch (e) {
          console.warn('[CloudSync] unpack thumb entry failed:', info.entry, e);
        }
      }

      // index.json に記載のないサムネイルエントリのフォールバック展開
      for (const ent of zr.entries) {
        if (!ent || ent.dir || handledEntries.has(ent.name)) continue;
        try {
          const u8 = await zr.readEntry(ent);
          const base = ent.name.split('/').pop().replace(/\.webp$/i, '');
          if (base) {
            const blob = new Blob([u8], { type: 'image/webp' });
            thumbsPackMemMap.set(base, { bytes: u8, mime: 'image/webp' });
            thumbBatch.push({ key: base, blob });
            if (thumbBatch.length >= THUMB_IDB_BATCH) await flushThumbBatch();
            unpacked++;
            if ((unpacked & 7) === 0) await yieldSyncMain({ respectBusy: true, maxWaitMs: 250 });
          }
        } catch (_) {}
      }
      await flushThumbBatch();

      if (sig) {
        unpackedThumbsPackSig = String(sig);
        try { localStorage.setItem('taku_unpacked_thumbs_sig_v1', unpackedThumbsPackSig); } catch (_) {}
      }
      if (thumbsPackMemMap.size > 120) thumbsPackMemMap.clear();
      if (typeof window.refreshThumbDomAll === 'function') window.refreshThumbDomAll();
      return unpacked;
    }

    async function ensureThumbsPackUnpacked(opts) {
      const o = opts || {};
      if (thumbsPackInFlight) return await thumbsPackInFlight;
      const run = (async () => {
        const targets = o.targets || await getActiveTargets(false);
        if (!targets.gdrive && !targets.folder) return 0;

        let metaFiles = o.metaFiles || null;
        let tf = metaFiles ? metaFiles.get('thumbs_pack.zip') : null;
        if (!tf && targets.gdrive && !metaFiles) {
          try {
            const fIds = await ensureDriveFolders();
            metaFiles = await listDriveFolderFiles(fIds.meta);
            gdriveMetaSet = metaFiles;
            tf = metaFiles.get('thumbs_pack.zip') || null;
          } catch (_) {}
        }

        const sig = remoteThumbsPackHash
          || (tf && tf.appProperties && tf.appProperties.packHash)
          || (tf ? `${tf.modifiedTime || ''}:${tf.size || ''}` : '');

        // 最新パックを展開済みなら即スキップ（破損削除等で元々パックに無い@img:による毎回の再ダウンロードを防止）
        if (!o.force && sig && unpackedThumbsPackSig === sig) return 0;
        let needUnpack = !!o.force || !unpackedThumbsPackSig || (sig && sig !== unpackedThumbsPackSig);
        if (!needUnpack && !sig && typeof window.hasLocalThumbHashAsync === 'function' && typeof appState !== 'undefined') {
          for (const sc of (appState.scenarios || [])) {
            const u = sc && sc.imageUrl;
            if (typeof u === 'string' && u.startsWith('@img:')) {
              if (!(await window.hasLocalThumbHashAsync(u.slice(5)))) {
                needUnpack = true;
                break;
              }
            }
          }
        }
        if (!needUnpack) return 0;

        let zipBytes = null;
        if (targets.folder) {
          zipBytes = await readFolderSyncFile(targets.folder, ['meta', 'thumbs_pack.zip']);
        }
        if (!zipBytes && targets.gdrive && tf && tf.id) {
          zipBytes = await downloadDriveFile(tf.id);
        }
        if (!zipBytes || !zipBytes.byteLength) return 0;
        const count = await unpackThumbsPackBytes(zipBytes, sig || ('len:' + zipBytes.byteLength));
        if (count > 0 && typeof renderDBView === 'function') renderDBView();
        return count;
      })();
      thumbsPackInFlight = run;
      try { return await run; } finally { if (thumbsPackInFlight === run) thumbsPackInFlight = null; notifySyncIdleIfReady(); }
    }

    // ---- 第1段階：クラウドメタデータ & 軽量マニフェスト取得 ----
    let pullManifestInFlight = null;
    async function pullManifestAndMeta(opts) {
      if (pullManifestInFlight) return pullManifestInFlight;
      const run = (async () => {
        const o = opts || {};
        pullMetaRunning++;
        lastPullMergedState = false;
        try {
          const targets = await getActiveTargets(false);
          if (!targets.gdrive && !targets.folder) return false;

          if (!Object.keys(packManifest).length && !Object.keys(remoteManifest).length) {
            await loadManifestCache();
          }

          let manifestBytes = null;
          let stateMetaBytes = null;
          let metaFiles = null;
          let downloadedManifestSig = '';
          let downloadedStateMetaSig = '';
          if (targets.folder) {
            manifestBytes = await readFolderSyncFile(targets.folder, ['meta', 'manifest.json.gz']);
            if (o.includeState || targets.cs.syncFirestoreText === false || !currentAuthUser) {
              stateMetaBytes = await readFolderSyncFile(targets.folder, ['meta', 'state_meta.json.gz']);
            }
          }
          if (targets.gdrive) {
            const fIds = await ensureDriveFolders(!!o.forceVerify);
            metaFiles = o.prefetchedMetaFiles || await listDriveFolderFiles(fIds.meta);
            gdriveMetaSet = metaFiles;
            if (!manifestBytes) {
              const mf = metaFiles.get('manifest.json.gz');
              const mfSig = mf ? `${mf.modifiedTime || ''}:${mf.size || ''}` : '';
              const hasLoadedManifest = Object.keys(packManifest).length > 0 || Object.keys(remoteManifest).length > 0;
              if (mf && mf.id && (o.forceDownload || !hasLoadedManifest || !mfSig || mfSig !== lastRemoteManifestSig)) {
                manifestBytes = await downloadDriveFile(mf.id);
                downloadedManifestSig = mfSig;
              }
            }
            if (!stateMetaBytes && (o.includeState || targets.cs.syncFirestoreText === false || !currentAuthUser)) {
              const sf = metaFiles.get('state_meta.json.gz');
              const sfSig = sf ? `${sf.modifiedTime || ''}:${sf.size || ''}` : '';
              if (sf && sf.id && (o.forceDownload || !sfSig || sfSig !== lastRemoteStateMetaSig)) {
                stateMetaBytes = await downloadDriveFile(sf.id);
                downloadedStateMetaSig = sfSig;
              }
            }
          }

          if (manifestBytes && window.CloudCodec) {
            const jsonStr = await window.CloudCodec.gzipDecompressText(manifestBytes);
            const parsed = JSON.parse(jsonStr);
            if (parsed && typeof parsed === 'object') {
              if (parsed.files) Object.assign(remoteManifest, parsed.files);
              if (parsed.refToSha) Object.assign(refToSha, parsed.refToSha);
              if (parsed.scenarioAssets) Object.assign(scenarioAssets, parsed.scenarioAssets);
              if (parsed.packs) Object.assign(packManifest, parsed.packs);
              if (parsed.thumbsPackHash) remoteThumbsPackHash = String(parsed.thumbsPackHash);
              await saveManifestCache();
              if (downloadedManifestSig && downloadedManifestSig !== ':') {
                lastRemoteManifestSig = downloadedManifestSig;
                try { localStorage.setItem(REMOTE_MANIFEST_SIG_KEY, lastRemoteManifestSig); } catch (_) {}
              }
            }
          }

          // サムネイル一括パック (meta/thumbs_pack.zip) を1回の通信で展開
          let unpackedThumbs = 0;
          try {
            unpackedThumbs = await ensureThumbsPackUnpacked({ targets, metaFiles, force: !!o.forceThumbs }) || 0;
          } catch (te) {
            if (!o.silent) console.warn('[CloudSync] pull thumbs_pack.zip skipped:', te);
          }

          if (stateMetaBytes && window.CloudCodec && typeof window.mergeCloudStates === 'function' && typeof window.applyMergedState === 'function') {
            const metaJson = await window.CloudCodec.gzipDecompressText(stateMetaBytes);
            const remotePayload = JSON.parse(metaJson);
            if (remotePayload && remotePayload.state) {
              const lastSyncAt = getLastCloudSyncAt();
              if (!lastSyncAt || Number(remotePayload.exportedAt || 0) > lastSyncAt) {
                const fullLocal = await buildFullExportState();
                const local = sanitizeForCloudSync(fullLocal);
                window._lastCloudConflictCount = 0;
                const merged = window.mergeCloudStates(local, remotePayload.state);
                await window.applyMergedState(merged, { fromCloud: true });
                lastPullMergedState = true;
                if (window._lastCloudConflictCount > 0 && typeof toast === 'function') {
                  toast(`🛡️ 別端末との競合を検出し、${window._lastCloudConflictCount}件の古いデータを別名バックアップとして退避しました`);
                }
                try {
                  const uidStr = currentAuthUser ? currentAuthUser.uid : '';
                  const v = String(Date.now());
                  if (uidStr) localStorage.setItem('taku_last_cloud_sync_at_' + uidStr, v);
                  localStorage.setItem('taku_last_cloud_sync_at', v);
                } catch (_) {}
              }
            }
            if (downloadedStateMetaSig && downloadedStateMetaSig !== ':') {
              lastRemoteStateMetaSig = downloadedStateMetaSig;
              try { localStorage.setItem(REMOTE_STATE_META_SIG_KEY, lastRemoteStateMetaSig); } catch (_) {}
            }
          }
          if (manifestBytes || stateMetaBytes || unpackedThumbs > 0) {
            if (typeof window.fetchMissingImages === 'function') window.fetchMissingImages();
            if (typeof renderDBView === 'function') renderDBView();
          }
          // ピン留め済みシナリオの未キャッシュ素材があればバックグラウンドで優先取得
          for (const scId of offlinePinnedIds) {
            void ensureScenarioAssetsCached(scId, { silent: true, priority: true });
          }
          return true;
        } catch (e) {
          if (!o.silent) console.warn('[CloudSync] pullManifestAndMeta error:', e);
          return false;
        } finally {
          pullMetaRunning = Math.max(0, pullMetaRunning - 1);
          notifySyncIdleIfReady();
        }
      })();
      pullManifestInFlight = run;
      try { return await run; } finally { if (pullManifestInFlight === run) pullManifestInFlight = null; }
    }

    async function computePackHash(items, policySig) {
      const sigList = items.map(it => ({
        sha256: it.sha256 || '',
        name: it.name || '',
        kind: it.kind || '',
        isThumb: !!it.isThumb
      }));
      sigList.sort((a, b) => (a.sha256 + '|' + a.name + '|' + a.kind + '|' + (a.isThumb ? '1' : '0')).localeCompare(b.sha256 + '|' + b.name + '|' + b.kind + '|' + (b.isThumb ? '1' : '0')));
      const payloadStr = policySig ? (policySig + '|' + JSON.stringify(sigList)) : JSON.stringify(sigList);
      return await window.CloudCodec.sha256Hex(new TextEncoder().encode(payloadStr));
    }

    function toQueueItemMetadata(it) {
      return {
        sha256: it.sha256 || '',
        name: it.name || '',
        mime: it.mime || '',
        origMime: it.origMime || it.mime || '',
        size: it.size || 0,
        isThumb: !!it.isThumb,
        scenarioId: it.scenarioId || '',
        refKey: it.refKey || '',
        kind: it.kind || '',
        rel: it.rel || '',
        sourceType: it.sourceType,
        sourceRef: (it.sourceType === 'dataUrl' && String(it.sourceRef || '').length > 4096) ? '' : it.sourceRef,
        fallbackUrl: ''
      };
    }

    async function prepareAndEnqueueSync(opts) {
      prepareSyncRunning++;
      try {
        return await _prepareAndEnqueueSyncBody(opts);
      } finally {
        prepareSyncRunning = Math.max(0, prepareSyncRunning - 1);
        notifySyncIdleIfReady();
      }
    }
    async function _prepareAndEnqueueSyncBody(opts) {
      const o = opts || {};
      const csNow = getSettings();
      if (csNow.syncGDriveAssets !== false && (currentAuthUser || gdriveEmail) && (!isTokenUsable() || gdriveNeedsReauth)) {
        await ensureValidGDriveToken({ interactive: !!o.interactive });
      }
      const targets = await getActiveTargets(!!o.interactive);
      if (!targets.gdrive && !targets.folder) {
        if (o.manual && targets.cs.syncGDriveAssets && !isTokenUsable() && (currentAuthUser || gdriveEmail)) {
          gdriveNeedsReauth = true;
          updateHeaderBadges();
        } else if (o.manual && targets.folderPendingPerm) {
          if (typeof toast === 'function') toast('📂 保存先フォルダへのアクセス許可が必要です。設定から再度許可してください。');
        }
        return { enqueued: 0, targets };
      }

      if (typeof window.imgFlush === 'function') await window.imgFlush();

      let wasDriveRecreated = !!driveFoldersJustRecreated;
      if (targets.gdrive) {
        const loadDriveSets = async () => {
          const fIds = await ensureDriveFolders(!!o.forceVerify);
          const freshAssets = await listDriveFolderFiles(fIds.assets);
          const freshMeta = o.prefetchedMetaFiles || await listDriveFolderFiles(fIds.meta);
          if (driveFoldersJustRecreated || !freshMeta.has('manifest.json.gz')) {
            wasDriveRecreated = true;
            driveFoldersJustRecreated = false;
            resetDriveSyncCaches({ keepFolders: true });
            await saveManifestCache();
          }
          gdriveAssetSet = freshAssets;
          gdriveMetaSet = freshMeta;
        };
        try {
          await loadDriveSets();
        } catch (err) {
          if (err && err.name === 'DriveAuthError') {
            const refRes = await ensureValidGDriveToken({ interactive: !!o.interactive, force: true });
            if (refRes && refRes.ok) {
              await loadDriveSets();
            } else {
              return { enqueued: 0, targets: await getActiveTargets(false) };
            }
          } else {
            throw err;
          }
        }
      }
      if (targets.folder) {
        folderAssetSet = await listFolderSyncAssets(targets.folder);
        folderMetaSet = await listFolderSyncMeta(targets.folder);
      }

      await purgeUploadQueue({ skipSave: true });
      const imgMode = getImageCompressMode(targets.cs);
      const policySig = getPackPolicySig(targets.cs);
      const queuedPackKeys = new Set(cloudUploadQueue.map(q => q && q.packKey).filter(Boolean));
      const skipScenarioIds = new Set();
      if (!wasDriveRecreated && !o.forceRescan && typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) {
        for (const sc of appState.scenarios) {
          if (!sc || sc.id == null) continue;
          const sid = String(sc.id);
          const packKey = getPackKey('scenario', sid);
          if (queuedPackKeys.has(packKey)) continue;
          const packName = getPackFileName('scenario', sid);
          const hasG = !targets.gdrive || !!(gdriveAssetSet && gdriveAssetSet.has(packName));
          const hasF = !targets.folder || !!(folderAssetSet && folderAssetSet.has(packName));
          if (!hasG || !hasF) continue;
          const pm = packManifest[packKey];
          const pmUpdated = Number(pm && pm.updatedAt || 0);
          const scUpdated = Math.max(Number(sc.updatedAt || 0), Number(sc.detailEditedAt || 0), lastPackPolicyChangedAt);
          const policyUnchanged = !pm || !pm.policySig || pm.policySig === policySig;
          if (pm && pm.packHash && policyUnchanged && pmUpdated > scUpdated) {
            skipScenarioIds.add(sid);
          }
        }
      }
      const fullForCandidates = await buildFullExportState();
      const { candidates, usageMap } = collectSyncCandidates(targets.cs, skipScenarioIds, fullForCandidates);
      const compressWebp = imgMode !== 'none';

      const nextScenarioAssets = {};
      const packBuckets = new Map(); // packKey -> { packType, packKey, packName, folderSub, scenarioId, items: [], missingLocal: 0 }
      const getBucket = (packType, scenarioId) => {
        const packKey = getPackKey(packType, scenarioId);
        let b = packBuckets.get(packKey);
        if (!b) {
          b = {
            packType,
            packKey,
            packName: getPackFileName(packType, scenarioId),
            folderSub: packType === 'thumbs' ? 'meta' : 'assets',
            scenarioId: packType === 'thumbs' ? '_thumbs' : (packType === 'common' ? '_common' : String(scenarioId || '')),
            items: [],
            missingLocal: 0
          };
          packBuckets.set(packKey, b);
        }
        return b;
      };

      const FINGERPRINT_CONCURRENCY = 8;
      const fpResults = new Array(candidates.length);
      let nextCandIdx = 0;
      let doneCandCount = 0;
      const fpWorker = async () => {
        while (true) {
          const myIdx = nextCandIdx++;
          if (myIdx >= candidates.length) break;
          const item = candidates[myIdx];
          if (isDistributionZipExcluded(item, targets.cs) || isPdfOrAudioIndividuallyExcluded(item, targets.cs)) {
            fpResults[myIdx] = { item, excluded: true };
            doneCandCount++;
            continue;
          }
          // 巨大PDF/音声は読み込み前にサイズ検査して除外（メモリ節約）
          if (!item.isThumb && Number(targets.cs.excludeLargePdfOverMB) > 0) {
            let preSize = 0;
            if (item.sourceType === 'fsPath' && IS_ELECTRON && fs && item.sourceRef) {
              try { const st = await fs.promises.stat(item.sourceRef); if (st && st.isFile()) preSize = st.size; } catch (_) {}
            } else if (item.sourceType === 'idbAsset' && window.WebBridge && item.sourceRef) {
              try { const rec = await WebBridge.getAssetRecord(item.sourceRef); if (rec && rec.size) preSize = Number(rec.size) || 0; } catch (_) {}
            }
            if (preSize > 0 && isLargePdfOrAudioExcluded(item, preSize, targets.cs)) {
              fpResults[myIdx] = { item, excluded: true };
              doneCandCount++;
              continue;
            }
          }
          const fp = await computeAssetFingerprint(item, item.isThumb ? 'none' : imgMode, targets.cs);
          if (fp && (isPdfOrAudioIndividuallyExcluded(Object.assign({}, item, { mime: fp.mime || item.mime, origMime: fp.origMime || item.origMime }), targets.cs) || isLargePdfOrAudioExcluded(item, fp.size, targets.cs))) {
            fpResults[myIdx] = { item, excluded: true };
            doneCandCount++;
            continue;
          }
          const localAvail = (fp && fp.sha256) ? await isItemLocallyAvailable(item, fp.sha256) : false;
          fpResults[myIdx] = { item, fp, localAvail };
          doneCandCount++;
          if (doneCandCount % 40 === 0) await new Promise(r => setTimeout(r, 0));
        }
      };
      const workerCount = Math.min(FINGERPRINT_CONCURRENCY, candidates.length);
      if (workerCount > 0) {
        await Promise.all(Array.from({ length: workerCount }, () => fpWorker()));
      }

      const ABS_WIN_RE = /^[A-Za-z]:[\\/]/;
      for (let i = 0; i < fpResults.length; i++) {
        const resEntry = fpResults[i];
        if (!resEntry || resEntry.excluded) continue;
        const { item, fp, localAvail } = resEntry;

        const pType = item.isThumb ? 'thumbs' : ((item.scenarioId && item.scenarioId !== '_common' && item.scenarioId !== '_settings') ? 'scenario' : 'common');
        const bucket = getBucket(pType, item.scenarioId);

        if (!fp || !fp.sha256) {
          bucket.missingLocal++;
          continue;
        }
        if (!localAvail) {
          bucket.missingLocal++;
        }

        const safeRefKey = (item.refKey && !ABS_WIN_RE.test(item.refKey)) ? item.refKey : '';
        const prevRm = remoteManifest[fp.sha256];
        const nextRm = {
          name: item.name || fp.sha256,
          mime: fp.mime,
          size: fp.size,
          isThumb: !!item.isThumb,
          scenarioId: item.scenarioId || '',
          ...(safeRefKey ? { refKey: safeRefKey } : {}),
          kind: item.kind || ''
        };
        if (
          !prevRm ||
          prevRm.name !== nextRm.name ||
          prevRm.mime !== nextRm.mime ||
          prevRm.size !== nextRm.size ||
          !!prevRm.isThumb !== nextRm.isThumb ||
          (prevRm.scenarioId || '') !== nextRm.scenarioId ||
          (prevRm.refKey || '') !== (nextRm.refKey || '') ||
          (prevRm.kind || '') !== nextRm.kind
        ) {
          remoteManifest[fp.sha256] = nextRm;
          manifestDirty = true;
        }
        if (item.refKey) {
          const prev = refToSha[item.refKey];
          const nextRef = Object.assign({}, prev || {});
          if (item.isThumb) nextRef.thumbSha = fp.sha256;
          else nextRef.fullSha = fp.sha256;
          nextRef.name = item.name || nextRef.name || fp.sha256;
          nextRef.mime = fp.mime || nextRef.mime;
          nextRef.size = fp.size || nextRef.size;
          if (item.scenarioId && !nextRef.scenarioId) nextRef.scenarioId = String(item.scenarioId);
          if (
            !prev ||
            prev.fullSha !== nextRef.fullSha ||
            prev.thumbSha !== nextRef.thumbSha ||
            prev.name !== nextRef.name ||
            prev.mime !== nextRef.mime ||
            prev.size !== nextRef.size ||
            prev.scenarioId !== nextRef.scenarioId
          ) {
            refToSha[item.refKey] = nextRef;
            manifestDirty = true;
          }
        }
        if (item.scenarioId && item.scenarioId !== '_common' && item.scenarioId !== '_settings') {
          const sid = String(item.scenarioId);
          if (!nextScenarioAssets[sid]) nextScenarioAssets[sid] = [];
          if (!nextScenarioAssets[sid].some(x => x.sha256 === fp.sha256 && (x.refKey || '') === safeRefKey)) {
            nextScenarioAssets[sid].push({
              sha256: fp.sha256,
              name: item.name || fp.sha256,
              mime: fp.mime,
              size: fp.size,
              kind: item.kind || '',
              ...(safeRefKey ? { refKey: safeRefKey } : {}),
              rel: item.rel || '',
              isThumb: !!item.isThumb
            });
          }
        }
        if (localAvail) {
          bucket.items.push(Object.assign({}, item, {
            sha256: fp.sha256,
            mime: fp.mime,
            origMime: fp.origMime || fp.mime,
            size: fp.size
          }));
        }
      }

      // 既存のクラウド側シナリオ素材一覧をマージ（この端末がクラウドのみ表示で実体を持たないシナリオの情報を失わないため）
      for (const [sid, list] of Object.entries(nextScenarioAssets)) {
        const mergedList = Array.isArray(scenarioAssets[sid]) ? [...scenarioAssets[sid]] : [];
        let listChanged = !Array.isArray(scenarioAssets[sid]);
        list.forEach(ent => {
          const idx = mergedList.findIndex(x => x.sha256 === ent.sha256 || (ent.refKey && x.refKey === ent.refKey));
          if (idx >= 0) {
            const oldEnt = mergedList[idx];
            if (oldEnt.sha256 !== ent.sha256 || oldEnt.name !== ent.name || oldEnt.size !== ent.size || (oldEnt.rel || '') !== (ent.rel || '') || !!oldEnt.isThumb !== !!ent.isThumb) {
              mergedList[idx] = Object.assign({}, oldEnt, ent);
              listChanged = true;
            }
          } else {
            mergedList.push(ent);
            listChanged = true;
          }
        });
        if (listChanged) {
          scenarioAssets[sid] = mergedList;
          manifestDirty = true;
        }
      }

      // パック単位（1シナリオ = 1件、サムネ一括 = 1件、共通ライブラリ = 1件）でキューへ積む
      let added = 0;
      for (const bucket of packBuckets.values()) {
        if (!bucket.items.length) continue;

        const gSet = bucket.folderSub === 'meta' ? gdriveMetaSet : gdriveAssetSet;
        const fSet = bucket.folderSub === 'meta' ? folderMetaSet : folderAssetSet;
        const gFile = gSet ? gSet.get(bucket.packName) : null;
        const fHas = !!(fSet && fSet.has(bucket.packName));
        const existsRemote = !!(gFile || fHas || packManifest[bucket.packKey]);

        // この端末に一部または全実体が未ダウンロードのクラウド専用シナリオは、既存の完全ZIPを上書きしない
        if (bucket.packType === 'scenario' && bucket.missingLocal > 0 && existsRemote) {
          continue;
        }

        const packHash = await computePackHash(bucket.items, bucket.packType === 'thumbs' ? '' : policySig);
        const remoteMeta = packManifest[bucket.packKey];
        const remoteHash = (remoteMeta && remoteMeta.packHash) || (bucket.packType === 'thumbs' ? remoteThumbsPackHash : '') || '';
        const gPropHash = (gFile && gFile.appProperties && gFile.appProperties.packHash) || '';
        const gLocalThumbHash = (gFile && gFile.appProperties && gFile.appProperties.localThumbsInputHash) || '';

        if (bucket.packType === 'thumbs' && gFile && ((gPropHash && gPropHash === packHash) || (gLocalThumbHash && gLocalThumbHash === packHash))) {
          if (localThumbsInputHash !== packHash) {
            localThumbsInputHash = packHash;
            try { localStorage.setItem(LOCAL_THUMBS_HASH_KEY, localThumbsInputHash); } catch (_) {}
          }
        }

        const forceRepackThis = !!(o.forceRepack && bucket.packType !== 'thumbs');
        const cleanReplaceThis = !!(o.cleanReplace && bucket.packType !== 'thumbs');
        const needTargets = [];
        if (targets.gdrive) {
          const thumbsUnchangedG = bucket.packType === 'thumbs' && !!(gdriveMetaSet && gdriveMetaSet.has('thumbs_pack.zip')) && (
            (localThumbsInputHash && localThumbsInputHash === packHash) ||
            (gLocalThumbHash && gLocalThumbHash === packHash)
          );
          if (forceRepackThis || (!thumbsUnchangedG && (!gFile || (gPropHash ? gPropHash !== packHash : remoteHash !== packHash)))) {
            needTargets.push('gdrive');
          }
        }
        if (targets.folder) {
          const thumbsUnchangedF = bucket.packType === 'thumbs' && fHas && !!localThumbsInputHash && localThumbsInputHash === packHash;
          if (forceRepackThis || (!thumbsUnchangedF && (!fHas || remoteHash !== packHash))) {
            needTargets.push('folder');
          }
        }
        if (!needTargets.length) continue;

        const existingIdx = cloudUploadQueue.findIndex(q => q.packKey === bucket.packKey);
        if (existingIdx >= 0) {
          const ex = cloudUploadQueue[existingIdx];
          if (!forceRepackThis && !cleanReplaceThis && ex.packHash === packHash && needTargets.every(t => Array.isArray(ex.targets) && ex.targets.includes(t))) {
            continue;
          }
          cloudUploadQueue.splice(existingIdx, 1);
        }

        cloudUploadQueue.push({
          id: uid(),
          packType: bucket.packType,
          packKey: bucket.packKey,
          packName: bucket.packName,
          folderSub: bucket.folderSub,
          scenarioId: bucket.scenarioId,
          packHash,
          policySig: bucket.packType !== 'thumbs' ? policySig : '',
          imageCompressMode: bucket.packType !== 'thumbs' ? imgMode : 'none',
          compressWebp: bucket.packType !== 'thumbs' && compressWebp,
          cleanReplace: cleanReplaceThis,
          items: bucket.items.map(toQueueItemMetadata),
          targets: needTargets,
          createdAt: Date.now()
        });
        added++;
        manifestDirty = true;
      }

      await persistShaCache();
      await savePersistedQueue();
      if (!cloudUploadQueue.length) {
        if (!o.skipFinalMetaSync) await syncMetadataToTargets(targets, usageMap);
      } else if (!o.skipAutoDrain) {
        void drainQueue(usageMap, { interactive: !!o.interactive, skipFinalMetaSync: !!o.skipFinalMetaSync });
      }
      return { enqueued: added, targets };
    }

    async function buildPackZipBytes(packItem, targets, opts) {
      const o = opts || {};
      const isUrgent = !!(o.manual || o.priority === 'high') || exitFlowActive;
      const prio = isUrgent ? 'high' : 'low';
      const yieldOpts = { respectBusy: !isUrgent, maxWaitMs: 350 };
      const MAX_SINGLE_PACK_FILE_BYTES = 64 * 1024 * 1024;
      const MAX_TOTAL_PACK_BYTES = 160 * 1024 * 1024;
      const zipEntries = [];
      const usedEntryPaths = new Set();
      const shaEntryMap = new Map(); // sha256 -> entryPath

      try {
        if (packItem.packType === 'thumbs') {
          const thumbsIndex = [];
          const coveredImgHashes = new Set();
          const coveredRefKeys = new Set();

          for (const sub of (packItem.items || [])) {
            let res = null;
            try {
              res = await resolveSourceBytes(sub, false, { priority: prio });
            } catch (_) {}
            if (!res || !res.bytes) continue;

            const imgHash = (sub.refKey && sub.refKey.startsWith('@img:')) ? sub.refKey.slice(5) : (sub.sourceType === 'thumbWebp' ? sub.sourceRef : '');
            const baseKey = imgHash ? safeScenarioPackId(imgHash) : res.sha256;
            let entryPath = `thumbs/${baseKey}.webp`;
            let suffix = 2;
            while (usedEntryPaths.has(entryPath.toLowerCase()) && !shaEntryMap.has(res.sha256)) {
              entryPath = `thumbs/${baseKey}_${suffix++}.webp`;
            }
            if (!shaEntryMap.has(res.sha256)) {
              usedEntryPaths.add(entryPath.toLowerCase());
              shaEntryMap.set(res.sha256, entryPath);
              zipEntries.push({ name: entryPath, data: res.bytes, store: true });
            } else {
              entryPath = shaEntryMap.get(res.sha256);
            }
            if (imgHash) coveredImgHashes.add(imgHash);
            if (sub.refKey) coveredRefKeys.add(sub.refKey);
            thumbsIndex.push({
              entry: entryPath,
              sha256: res.sha256,
              imgHash,
              refKey: sub.refKey || '',
              scenarioId: sub.scenarioId || '',
              name: sub.name || '',
              mime: 'image/webp',
              size: res.bytes.byteLength
            });
            if ((thumbsIndex.length & 3) === 0) await yieldSyncMain(yieldOpts);
          }

          // 既存 thumbs_pack.zip があれば、この端末にローカル実体が無い他端末サムネイルを保全マージ
          try {
            let prevZip = null;
            if (targets.folder) prevZip = await readFolderSyncFile(targets.folder, ['meta', 'thumbs_pack.zip']);
            if (!prevZip && targets.gdrive && gdriveMetaSet) {
              const tf = gdriveMetaSet.get('thumbs_pack.zip');
              if (tf && tf.id) prevZip = await downloadDriveFile(tf.id);
            }
            if (prevZip && prevZip.byteLength) {
              const zr = await readZipEntries(prevZip, { priority: prio });
              const eMap = new Map();
              zr.entries.forEach(e => { if (e && !e.dir) eMap.set(e.name, e); });
              const idxEnt = eMap.get('index.json');
              if (idxEnt) {
                const prevIdx = JSON.parse(new TextDecoder().decode(await zr.readEntry(idxEnt)));
                const liveScIds = new Set((appState.scenarios || []).filter(Boolean).map(s => String(s.id)));
                let mergeCount = 0;
                for (const pi of (prevIdx && Array.isArray(prevIdx.thumbs) ? prevIdx.thumbs : [])) {
                  if (!pi || !pi.entry) continue;
                  if (pi.scenarioId && !liveScIds.has(String(pi.scenarioId))) continue;
                  if ((pi.imgHash && coveredImgHashes.has(pi.imgHash)) || (pi.refKey && coveredRefKeys.has(pi.refKey))) continue;
                  const ent = eMap.get(pi.entry);
                  if (!ent) continue;
                  const u8 = await zr.readEntry(ent);
                  let ep = pi.entry;
                  if (!shaEntryMap.has(pi.sha256) && !usedEntryPaths.has(ep.toLowerCase())) {
                    usedEntryPaths.add(ep.toLowerCase());
                    if (pi.sha256) shaEntryMap.set(pi.sha256, ep);
                    zipEntries.push({ name: ep, data: u8, store: true });
                  } else if (pi.sha256 && shaEntryMap.has(pi.sha256)) {
                    ep = shaEntryMap.get(pi.sha256);
                  } else {
                    continue;
                  }
                  if (pi.imgHash) coveredImgHashes.add(pi.imgHash);
                  if (pi.refKey) coveredRefKeys.add(pi.refKey);
                  thumbsIndex.push(Object.assign({}, pi, { entry: ep }));
                  if ((++mergeCount & 7) === 0) await yieldSyncMain(yieldOpts);
                }
              }
            }
          } catch (_) {}

          const indexJson = JSON.stringify({
            schemaVersion: 1,
            packType: 'thumbs',
            packHash: packItem.packHash || '',
            updatedAt: Date.now(),
            thumbs: thumbsIndex
          });
          zipEntries.push({ name: 'index.json', data: indexJson, store: false });
          const bytes = (window.TakuBgScheduler && typeof window.TakuBgScheduler.enqueue === 'function')
            ? await window.TakuBgScheduler.enqueue(() => zipBytesFromEntries(zipEntries, { priority: prio }), { priority: prio, key: 'pack-zip:' + (packItem.packKey || 'thumbs') })
            : await zipBytesFromEntries(zipEntries, { priority: prio });
          return { bytes, itemCount: thumbsIndex.length };
        }

        // シナリオ単位パック (assets/scenario_<id>.zip) または 共通マイライブラリ (assets/common_library.zip)
        const assetsIndex = [];
        const packCs = (targets && targets.cs) || getSettings();
        const packImgMode = packItem.imageCompressMode || (packItem.compressWebp ? 'high_orig' : 'none');
        let totalPackBytes = 0;
        for (const sub of (packItem.items || [])) {
          if (isDistributionZipExcluded(sub, packCs) || isPdfOrAudioIndividuallyExcluded(sub, packCs)) {
            continue;
          }
          if (totalPackBytes >= MAX_TOTAL_PACK_BYTES) {
            console.warn('[CloudSync] 1パック累計160MB上限に達したためエントリをスキップ:', packItem.packName, sub && sub.name);
            continue;
          }
          if (sub && sub.sourceType === 'fsPath' && IS_ELECTRON && fs && sub.sourceRef) {
            try {
              const st = await fs.promises.stat(sub.sourceRef);
              if (st && isLargePdfOrAudioExcluded(sub, st.size, packCs)) {
                console.warn('[CloudSync] 容量上限超のPDF/音声のためパック同期から除外:', sub.name || sub.sourceRef, `${(st.size / (1024 * 1024)).toFixed(1)}MB`);
                continue;
              }
              if (st && st.size > MAX_SINGLE_PACK_FILE_BYTES) {
                console.warn('[CloudSync] 64MB超の巨大ファイルのためパック同期をスキップ:', sub.name || sub.sourceRef, `${(st.size / (1024 * 1024)).toFixed(1)}MB`);
                continue;
              }
            } catch (_) {}
          }
          let res = null;
          try {
            res = await resolveSourceBytes(sub, packImgMode, { priority: prio });
          } catch (readErr) {
            console.warn('[CloudSync] ZIPパッキング読み取り/変換エラー（スキップ）:', sub.name, readErr);
            continue;
          }
          if (!res || !res.bytes) continue;

          if (isPdfOrAudioIndividuallyExcluded(Object.assign({}, sub, { mime: res.mime || sub.mime, origMime: res.origMime || sub.origMime }), packCs)) {
            res.bytes = null;
            continue;
          }
          if (isLargePdfOrAudioExcluded(Object.assign({}, sub, { mime: res.mime || sub.mime }), res.bytes.byteLength, packCs)) {
            console.warn('[CloudSync] 容量上限超のPDF/音声のためパック同期から除外:', sub.name || sub.sourceRef, `${(res.bytes.byteLength / (1024 * 1024)).toFixed(1)}MB`);
            res.bytes = null;
            continue;
          }
          if (res.bytes.byteLength > MAX_SINGLE_PACK_FILE_BYTES) {
            console.warn('[CloudSync] 64MB超の巨大ファイルのためパック同期をスキップ:', sub.name || sub.sourceRef, `${(res.bytes.byteLength / (1024 * 1024)).toFixed(1)}MB`);
            res.bytes = null;
            continue;
          }

          const sha = res.sha256;
          const mime = res.mime || sub.mime || 'application/octet-stream';
          let entryPath = shaEntryMap.get(sha);
          if (!entryPath) {
            if (totalPackBytes + res.bytes.byteLength > MAX_TOTAL_PACK_BYTES) {
              console.warn('[CloudSync] 1パック累計160MB上限超過のため追加エントリをスキップ:', packItem.packName, sub.name, `${(res.bytes.byteLength / (1024 * 1024)).toFixed(1)}MB`);
              res.bytes = null;
              continue;
            }
            const ext = extFromMimeOrName(mime, sub.name);
            entryPath = `files/${sha}${ext}`;
            let n = 2;
            while (usedEntryPaths.has(entryPath.toLowerCase())) {
              entryPath = `files/${sha}_${n++}${ext}`;
            }
            usedEntryPaths.add(entryPath.toLowerCase());
            shaEntryMap.set(sha, entryPath);
            totalPackBytes += res.bytes.byteLength;
            zipEntries.push({ name: entryPath, data: res.bytes, store: isAlreadyCompressedEntry(entryPath, mime) });
          }

          // remoteManifest / refToSha も最新MIME/SHAに同期
          remoteManifest[sha] = {
            name: sub.name || sha,
            mime,
            size: res.bytes.byteLength,
            isThumb: false,
            scenarioId: sub.scenarioId || packItem.scenarioId || '',
            refKey: sub.refKey || '',
            kind: sub.kind || ''
          };
          if (sub.refKey) {
            const prev = refToSha[sub.refKey] || {};
            prev.fullSha = sha;
            prev.name = sub.name || prev.name || sha;
            prev.mime = mime;
            prev.size = res.bytes.byteLength;
            prev.scenarioId = String(sub.scenarioId || packItem.scenarioId || prev.scenarioId || '');
            refToSha[sub.refKey] = prev;
          }

          assetsIndex.push({
            entry: entryPath,
            sha256: sha,
            name: sub.name || sha,
            origName: sub.name || sha,
            category: sub.kind || 'asset',
            kind: sub.kind || 'asset',
            mime,
            origMime: res.origMime || sub.origMime || mime,
            size: res.bytes.byteLength,
            refKey: sub.refKey || '',
            rel: sub.rel || '',
            scenarioId: sub.scenarioId || packItem.scenarioId || ''
          });
          await yieldSyncMain(yieldOpts);
        }

        const indexJson = JSON.stringify({
          schemaVersion: 2,
          packType: packItem.packType,
          packName: packItem.packName,
          scenarioId: packItem.scenarioId || '',
          packHash: packItem.packHash || '',
          updatedAt: Date.now(),
          assets: assetsIndex
        });
        zipEntries.push({ name: 'index.json', data: indexJson, store: false });
        const bytes = (window.TakuBgScheduler && typeof window.TakuBgScheduler.enqueue === 'function')
          ? await window.TakuBgScheduler.enqueue(() => zipBytesFromEntries(zipEntries, { priority: prio }), { priority: prio, key: 'pack-zip:' + (packItem.packKey || packItem.packName || 'pack') })
          : await zipBytesFromEntries(zipEntries, { priority: prio });
        return { bytes, itemCount: assetsIndex.length };
      } finally {
        zipEntries.length = 0;
        usedEntryPaths.clear();
        shaEntryMap.clear();
      }
    }

    async function drainQueue(usageMap, opts) {
      if (draining && drainPromise) return drainPromise;
      const o = opts || {};
      const myGen = queueResetGen;
      if (!exitFlowActive) exitSkipped = false;
      const run = (async () => {
        await loadPersistedQueue();
        if (!cloudUploadQueue.length || myGen !== queueResetGen) return;
        draining = true;
        updateHeaderBadges();
        updateExitModalProgress();
        let authRefreshedInDrain = false;
        let processedSinceSave = 0;
        const BATCH_SIZE = 2;
        const IDB_SAVE_INTERVAL = 5;

        try {
          const cs = getSettings();
          if (cs.syncGDriveAssets !== false && (!isTokenUsable() || gdriveNeedsReauth) && (currentAuthUser || gdriveEmail)) {
            await ensureValidGDriveToken({ interactive: !!o.interactive });
          }
          let targets = await getActiveTargets(false);
          if (!targets.gdrive && !targets.folder) return;

          let fIds = null;
          if (targets.gdrive) {
            try {
              fIds = await ensureDriveFolders();
              if (!gdriveAssetSet) gdriveAssetSet = await listDriveFolderFiles(fIds.assets);
              if (!gdriveMetaSet) gdriveMetaSet = await listDriveFolderFiles(fIds.meta);
            } catch (err) {
              if (err && err.name === 'DriveAuthError' && !authRefreshedInDrain) {
                authRefreshedInDrain = true;
                const refRes = await ensureValidGDriveToken({ interactive: !!o.interactive, force: true });
                if (refRes && refRes.ok) {
                  targets = await getActiveTargets(false);
                  fIds = await ensureDriveFolders();
                  if (!gdriveAssetSet) gdriveAssetSet = await listDriveFolderFiles(fIds.assets);
                  if (!gdriveMetaSet) gdriveMetaSet = await listDriveFolderFiles(fIds.meta);
                } else {
                  return;
                }
              } else {
                throw err;
              }
            }
          }
          if (targets.folder) {
            if (!folderAssetSet) folderAssetSet = await listFolderSyncAssets(targets.folder);
            if (!folderMetaSet) folderMetaSet = await listFolderSyncMeta(targets.folder);
          }

          const uploadOnePack = async (item) => {
            const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            let timeoutId = null;
            try {
              const itemTargets = Array.isArray(item.targets) ? item.targets : ['gdrive', 'folder'];
              const needG = targets.gdrive && itemTargets.includes('gdrive');
              const needF = targets.folder && itemTargets.includes('folder');
              if (!needG && !needF) return { item, status: 'done' };

              const built = await buildPackZipBytes(item, targets, {
                manual: !!(o.manual || o.priority || exitFlowActive),
                priority: (o.manual || o.priority || exitFlowActive) ? 'high' : 'low'
              });
              if (!built || !built.bytes || !built.bytes.byteLength) {
                console.warn('[CloudSync] ZIPパック生成対象が空のためスキップ:', item.packName);
                return { item, status: 'skip' };
              }
              const zipBytes = built.bytes;
              const uploadTimeoutMs = Math.max(60000, Math.min(600000, Math.round(zipBytes.byteLength / (50 * 1024)) * 1000 + 30000));

              const doUpload = async () => {
                if (needG) {
                  const activeFIds = fIds || await ensureDriveFolders();
                  fIds = activeFIds;
                  const isMeta = item.folderSub === 'meta';
                  const targetFid = isMeta ? activeFIds.meta : activeFIds.assets;
                  const targetMap = isMeta ? gdriveMetaSet : gdriveAssetSet;
                  const existing = targetMap ? targetMap.get(item.packName) : null;
                  const isCleanReplace = !!(item.cleanReplace || o.cleanReplace) && !isMeta;
                  const oldFileId = (existing && existing.id) ? existing.id : null;
                  const uploadAppProps = {
                    packType: String(item.packType || ''),
                    packHash: String(item.packHash || ''),
                    scenarioId: String(item.scenarioId || '').slice(0, 80)
                  };
                  if (item.packType === 'thumbs') {
                    uploadAppProps.localThumbsInputHash = String(item.packHash || '');
                  }
                  // 再圧縮クリーン差し替え時は旧ファイルIDへPATCHせず新規POST作成→成功直後に旧IDを完全削除（旧リビジョン残存による容量圧迫を防止）
                  const uploaded = await uploadDriveResumable(
                    targetFid,
                    item.packName,
                    zipBytes,
                    'application/zip',
                    isCleanReplace ? null : oldFileId,
                    uploadAppProps,
                    { signal: ctl ? ctl.signal : undefined, timeoutMs: uploadTimeoutMs }
                  );
                  if (isCleanReplace && oldFileId && uploaded && uploaded.id && uploaded.id !== oldFileId) {
                    try {
                      await deleteDriveFile(oldFileId, { fallbackToTrash: true });
                    } catch (delErr) {
                      console.warn('[CloudSync] クリーン差し替え後の旧ファイル削除に失敗（新ファイルは保存済み）:', item.packName, oldFileId, delErr);
                    }
                  }
                  if (targetMap) targetMap.set(item.packName, uploaded);
                }
                if (needF) {
                  await writeFolderSyncFile(targets.folder, [item.folderSub || 'assets', item.packName], zipBytes);
                  if (item.folderSub === 'meta' && folderMetaSet) folderMetaSet.add(item.packName);
                  else if (folderAssetSet) folderAssetSet.add(item.packName);
                }

                packManifest[item.packKey] = {
                  packName: item.packName,
                  packHash: item.packHash || '',
                  policySig: item.policySig || '',
                  packType: item.packType,
                  scenarioId: item.scenarioId || '',
                  updatedAt: Date.now(),
                  itemCount: built.itemCount,
                  totalSize: zipBytes.byteLength
                };
                manifestDirty = true;
                if (item.packType === 'thumbs') {
                  remoteThumbsPackHash = item.packHash || '';
                  unpackedThumbsPackSig = remoteThumbsPackHash;
                  localThumbsInputHash = item.packHash || '';
                  try { localStorage.setItem('taku_unpacked_thumbs_sig_v1', unpackedThumbsPackSig); } catch (_) {}
                  try { localStorage.setItem(LOCAL_THUMBS_HASH_KEY, localThumbsInputHash); } catch (_) {}
                } else {
                  extractedPackCache.set(item.packKey, item.packHash || '');
                }
                return { item, status: 'done' };
              };

              const timeoutPromise = new Promise((_, rej) => {
                timeoutId = setTimeout(() => {
                  if (ctl) ctl.abort();
                  rej(new Error(`ZIPアップロードタイムアウト (${Math.round(uploadTimeoutMs / 1000)}秒): ${item.packName}`));
                }, uploadTimeoutMs);
              });
              return await Promise.race([doUpload(), timeoutPromise]);
            } catch (err) {
              if (err && err.name === 'DriveAuthError') {
                return { item, status: 'auth_error', err };
              }
              console.warn('[CloudSync] パックアップロード失敗（スキップして継続）:', item.packName, err);
              return { item, status: 'skip', err };
            } finally {
              if (timeoutId) clearTimeout(timeoutId);
            }
          };

          while (cloudUploadQueue.length && !exitSkipped && myGen === queueResetGen) {
            if (!o.manual && !o.priority && !exitFlowActive && window.TakuBgScheduler && window.TakuBgScheduler.isUserBusy()) {
              await window.TakuBgScheduler.waitUntilIdle(600);
              if (exitSkipped || myGen !== queueResetGen) break;
            }
            const batch = cloudUploadQueue.slice(0, BATCH_SIZE);
            const results = await Promise.all(batch.map(uploadOnePack));
            if (myGen !== queueResetGen) break;

            const removeSet = new Set();
            let hasAuthError = false;
            for (const r of results) {
              if (r.status === 'auth_error') hasAuthError = true;
              else removeSet.add(r.item);
            }

            if (removeSet.size > 0) {
              cloudUploadQueue = cloudUploadQueue.filter(q => !removeSet.has(q));
              processedSinceSave += removeSet.size;
            }
            try { localStorage.setItem('taku_cloud_queue_len', String(cloudUploadQueue.length)); } catch (_) {}
            updateHeaderBadges();
            updateExitModalProgress();

            if (hasAuthError) {
              if (!authRefreshedInDrain) {
                authRefreshedInDrain = true;
                const refRes = await ensureValidGDriveToken({ interactive: !!o.interactive, force: true });
                if (refRes && refRes.ok) {
                  try {
                    fIds = await ensureDriveFolders();
                  } catch (_) {}
                  continue;
                }
              }
              break;
            }

            if (processedSinceSave >= IDB_SAVE_INTERVAL || cloudUploadQueue.length === 0) {
              processedSinceSave = 0;
              await savePersistedQueue();
            }
            await new Promise(r => setTimeout(r, 50));
          }

          await savePersistedQueue();
          if (!cloudUploadQueue.length && myGen === queueResetGen && !o.skipFinalMetaSync) {
            await syncMetadataToTargets(targets, usageMap || computeCommonAssetUsage());
          }
        } catch (e) {
          console.error('[CloudSync] drainQueue error', e);
          await savePersistedQueue();
        } finally {
          draining = false;
          updateHeaderBadges();
          updateExitModalProgress();
          notifySyncIdleIfReady();
        }
      })();
      drainPromise = run;
      try { return await run; } finally { if (drainPromise === run) drainPromise = null; }
    }

    // ---- ヘッダー統合状態バッジ・終了ダイアログ更新 ----
    function updateHeaderBadges() {
      const badge = document.getElementById('cloudStatusBadge');
      if (!badge) return;
      const fileDirect = isFileDirectOpen();
      const cs = getSettings();
      const fbSt = (typeof window.getFirebaseSyncStatus === 'function')
        ? window.getFirebaseSyncStatus()
        : { loggedIn: !!currentAuthUser, email: (currentAuthUser && (currentAuthUser.email || currentAuthUser.displayName)) || '', syncing: false, syncBlocked: false, syncError: false, dirty: false };
      const folderOn = !!(cs.folderSyncEnabled && (cs.localSyncPath || cs.webDirName));
      const hasUsableDrive = isTokenUsable() && !gdriveNeedsReauth;
      const n = (fileDirect && !hasUsableDrive && !folderOn) ? 0 : cloudUploadQueue.length;
      const isSyncing = !!(fbSt.syncing || draining || manualSyncRunning);
      const mail = fbSt.email || gdriveEmail || '';

      if (!fbSt.loggedIn && !folderOn && !isSyncing) {
        badge.textContent = '未ログイン';
        badge.className = 'cloud-status-pill';
        badge.title = '';
      } else if (isSyncing) {
        badge.textContent = n > 0 ? `🔄 同期中 (残り${n}件)` : '🔄 同期中…';
        badge.className = 'cloud-status-pill syncing';
        badge.title = '';
      } else if (fbSt.syncBlocked) {
        badge.textContent = n > 0 ? `⚠️ 未同期（他端末で更新あり・残り${n}件）` : '⚠️ 未同期（他端末で更新あり）';
        badge.className = 'cloud-status-pill err';
        badge.title = fbSt.lastError || '';
      } else if (fbSt.syncError) {
        badge.textContent = '⚠️ 同期エラー';
        badge.className = 'cloud-status-pill err';
        badge.title = fbSt.lastError || 'クラウド同期エラー';
      } else if (n > 0 || fbSt.dirty) {
        badge.textContent = n > 0 ? `● 未同期 (残り${n}件)` : '● 未同期';
        badge.className = 'cloud-status-pill dirty';
        badge.title = '';
      } else if (fileDirect && !hasUsableDrive) {
        badge.textContent = '● 同期完了（Firebase同期）';
        badge.className = 'cloud-status-pill ok';
        badge.title = '';
      } else {
        badge.textContent = mail ? `● 同期完了 (${mail})` : '● 同期完了';
        badge.className = 'cloud-status-pill ok';
        badge.title = '';
      }
      if (!isSyncActive() && syncIdleListeners.size) notifySyncIdleIfReady();
    }
    window.updateUnifiedSyncBadge = updateHeaderBadges;

    function updateExitModalProgress() {
      const modal = document.getElementById('cloudExitModal');
      if (!modal || modal.style.display !== 'flex') return;
      const msg = document.getElementById('cloudExitMsg');
      const bar = document.getElementById('cloudExitBar');
      const n = cloudUploadQueue.length;
      if (msg) msg.textContent = `☁️ クラウドへ同期して終了しています...（残り ${n} 件）`;
      if (bar) {
        const tot = Math.max(1, exitInitialTotal || n || 1);
        const pct = n === 0 ? 100 : Math.min(95, Math.round(((tot - n) / tot) * 100));
        bar.style.width = pct + '%';
      }
    }

    function scheduleSync(reason, opts) {
      const o = opts || {};
      if (!o.force && saveBatchDepth > 0) {
        saveBatchRequested = true;
        saveBatchSkipCloud = false;
        return;
      }
      clearTimeout(syncScheduleTimer);
      syncScheduleTimer = null;
      if (o.force) {
        return prepareAndEnqueueSync({
          interactive: o.interactive !== undefined ? !!o.interactive : false,
          manual: !!o.manual,
          forceVerify: o.forceVerify !== undefined ? !!o.forceVerify : true,
          prefetchedMetaFiles: o.prefetchedMetaFiles || null,
          reason,
          skipAutoDrain: !!o.skipAutoDrain,
          skipFinalMetaSync: !!o.skipFinalMetaSync
        });
      }
      syncScheduleTimer = setTimeout(async () => {
        syncScheduleTimer = null;
        if (isSyncActive()) {
          onSyncIdle(() => { if (!syncScheduleTimer) scheduleSync(reason); });
          return;
        }
        try { await prepareAndEnqueueSync({ interactive: false, reason }); }
        catch (e) { console.warn('[CloudSync] scheduleSync', e); }
      }, 1500);
    }

    async function syncNowForce() {
      if (manualSyncRunning) return;
      manualSyncRunning = true;
      updateHeaderBadges();
      let fbRes = null;
      let driveTargets = { gdrive: false, folder: false };
      try {
        const fileDirect = isFileDirectOpen();
        const cs = getSettings();
        const wantGDrive = cs.syncGDriveAssets !== false;

        // ① 非file://環境では、クリック直後にGoogle認証を開いてトークンを確保する
        if (!fileDirect && wantGDrive && (!isTokenUsable() || gdriveNeedsReauth)) {
          const tokRes = await ensureValidGDriveToken({ interactive: true, skipSilent: true, force: true });
          if (!tokRes || !tokRes.ok || !isTokenUsable()) {
            const reason = (typeof window !== 'undefined' && window._lastGDriveAuthError)
              || (tokRes && tokRes.unavailable ? 'Google認証機能が利用できません' : 'Googleドライブの認証を完了できませんでした');
            if (typeof toast === 'function') toast('❌ Googleドライブ認証に失敗しました: ' + reason);
            return;
          }
        }

        if (typeof window.deduplicateScenariosInPlace === 'function') window.deduplicateScenariosInPlace();
        await purgeUploadQueue();

        if (typeof window.cloudSyncNow === 'function' && cs.syncFirestoreText !== false && currentAuthUser) {
          fbRes = await window.cloudSyncNow({ silentToast: true });
        }

        // file:// 直開き環境：有効な中継トークンがあればドライブ同期も行い、期限切れならエラーを出さずFirebase同期のみで完了する
        if (fileDirect) {
          let bridgedDriveOk = false;
          if (wantGDrive && isTokenUsable() && !gdriveNeedsReauth) {
            try {
              await pullManifestAndMeta({ includeState: true, silent: true, forceVerify: true });
              bridgedDriveOk = true;
            } catch (err) {
              if (err && err.name === 'DriveAuthError') {
                gdriveToken = '';
                gdriveNeedsReauth = true;
              } else {
                logSoft('fileDirectDrivePull', err);
              }
            }
          }
          if (cs.folderSyncEnabled) {
            await pullManifestAndMeta({ includeState: true, silent: true, forceVerify: true });
          }
          if (typeof window.fetchMissingImages === 'function') window.fetchMissingImages();
          if (typeof toast === 'function') {
            if (fbRes && fbRes.ok === false) {
              toast('❌ クラウド同期に失敗しました: ' + (fbRes.error && fbRes.error.message ? fbRes.error.message : '同期エラー'));
            } else if (!currentAuthUser && !bridgedDriveOk && !cs.folderSyncEnabled) {
              toast('ℹ️ クラウド連携が有効になっていません。ログインしてください。');
            } else if (bridgedDriveOk) {
              toast('✅ クラウド同期が完了しました（Firebase＋Googleドライブ中継）');
            } else {
              toast('✅ 同期完了（Firebase同期）');
            }
          }
          return;
        }

        let prefetchedMetaFiles = null;
        if (wantGDrive) {
          // ② フォルダ実在確認（直近5分以内に確認済みなら再利用し、404や初回時のみ再検索）
          const ensureFoldersSmart = async (forceReset) => {
            if (forceReset) {
              folderIds = null;
              lastFolderVerifyAt = 0;
              try { localStorage.removeItem(GDRIVE_FOLDERS_KEY); } catch (_) {}
              return await ensureDriveFolders(true);
            }
            const recentlyVerified = !!(folderIds && folderIds.root && DRIVE_SUBS.every(s => folderIds[s]) && lastFolderVerifyAt && (Date.now() - lastFolderVerifyAt < FOLDER_VERIFY_TTL_MS));
            return await ensureDriveFolders(!recentlyVerified && !folderIds);
          };
          const fetchFoldersAndMeta = async (forceReset) => {
            const activeFIds = await ensureFoldersSmart(forceReset);
            const mf = await listDriveFolderFiles(activeFIds.meta);
            return { fIds: activeFIds, metaFiles: mf };
          };
          let metaFiles = null;
          try {
            const pair = await fetchFoldersAndMeta(false);
            metaFiles = pair.metaFiles;
          } catch (err) {
            if (err && err.name === 'DriveAuthError') {
              const refRes = await ensureValidGDriveToken({ interactive: true, skipSilent: true, force: true });
              if (!refRes || !refRes.ok || !isTokenUsable()) {
                const reason = (typeof window !== 'undefined' && window._lastGDriveAuthError) || err.message || '再認証が必要です';
                if (typeof toast === 'function') toast('❌ Googleドライブ認証に失敗しました: ' + reason);
                return;
              }
              const pair = await fetchFoldersAndMeta(false);
              metaFiles = pair.metaFiles;
            } else if (err && err.status === 404) {
              const pair = await fetchFoldersAndMeta(true);
              metaFiles = pair.metaFiles;
            } else {
              throw err;
            }
          }

          // ③ ドライブ上に meta/manifest.json.gz が無い場合はキャッシュをリセットして全サムネイル・対象素材を再キューイング
          prefetchedMetaFiles = metaFiles;
          gdriveMetaSet = metaFiles;
          if (!metaFiles.has('manifest.json.gz')) {
            resetDriveSyncCaches({ keepFolders: true });
            extractedPackCache.clear();
            gdriveMetaSet = metaFiles;
            lastCloudBackupAt = 0;
            lastCloudBackupCount = -1;
            try { localStorage.removeItem('taku_last_cloud_backup_at'); } catch (_) {}
            try { localStorage.removeItem('taku_last_cloud_backup_count'); } catch (_) {}
            await saveManifestCache();
          } else {
            await pullManifestAndMeta({ includeState: true, silent: true, forceVerify: false, prefetchedMetaFiles: metaFiles });
          }
        } else if (cs.folderSyncEnabled) {
          await pullManifestAndMeta({ includeState: true, silent: true, forceVerify: false });
        }

        const drivePulledState = !!lastPullMergedState;
        const fbChanged = !!(fbRes && !fbRes.skipped && !fbRes.noChange);

        const res = await scheduleSync('manual_sync_force', {
          force: true,
          interactive: true,
          manual: true,
          forceVerify: false,
          prefetchedMetaFiles,
          skipAutoDrain: true,
          skipFinalMetaSync: true
        });
        driveTargets = (res && res.targets) || driveTargets;

        const hadQueueUploads = !!((res && res.enqueued > 0) || cloudUploadQueue.length > 0);
        // ④ キュー排出とマニフェスト・バックアップの1回アップロード（変更なし時は完全スキップ）
        if (cloudUploadQueue.length > 0) {
          await drainQueue(null, { interactive: true, skipFinalMetaSync: true });
        } else if (draining && drainPromise) {
          await drainPromise;
        }

        const finalTargets = await getActiveTargets(true);
        let metaRes = null;
        if (finalTargets.gdrive || finalTargets.folder) {
          metaRes = await syncMetadataToTargets(finalTargets, computeCommonAssetUsage(), {
            forceBackup: true,
            allowNoOpSkip: true,
            hadUploads: hadQueueUploads,
            remoteStateChanged: drivePulledState || fbChanged,
            reuseMetaSet: true
          });
        }

        if (typeof window.deduplicateScenariosInPlace === 'function') window.deduplicateScenariosInPlace();

        if (typeof toast === 'function') {
          const hasAnySync = !!(finalTargets.gdrive || finalTargets.folder || (currentAuthUser && cs.syncFirestoreText !== false));
          const isNoChange = !!(
            !hadQueueUploads &&
            !drivePulledState &&
            !fbChanged &&
            cloudUploadQueue.length === 0 &&
            (!fbRes || fbRes.ok !== false) &&
            ((finalTargets.gdrive || finalTargets.folder) ? (metaRes && metaRes.skipped) : !!(fbRes && fbRes.noChange))
          );
          if (!hasAnySync) {
            toast('ℹ️ クラウド連携が有効になっていません。ログインまたは保存先フォルダを指定してください。');
          } else if (fbRes && fbRes.ok === false) {
            toast('❌ クラウド同期に失敗しました: ' + (fbRes.error && fbRes.error.message ? fbRes.error.message : '同期エラー'));
          } else if (cloudUploadQueue.length > 0) {
            toast(`⚠️ 同期が一部完了しませんでした（未送信 残り${cloudUploadQueue.length}件）`);
          } else if (isNoChange) {
            toast('✅ 最新の状態です（変更なし）');
          } else if (finalTargets.gdrive) {
            toast('✅ Googleドライブ（卓倉庫_クラウド同期）への同期・バックアップが完了しました');
          } else {
            toast('✅ クラウド同期が完了しました');
          }
        }
      } catch (e) {
        console.error('[CloudSync] syncNowForce error', e);
        if (typeof toast === 'function') toast('❌ 同期中にエラーが発生しました: ' + (e.message || e));
      } finally {
        manualSyncRunning = false;
        updateHeaderBadges();
        renderSettingsUI();
        notifySyncIdleIfReady();
      }
    }
    const syncNow = syncNowForce;

    const autoWebSyncTimers = new Map();
    const WEB_ASSET_DAILY_QUOTA_KEY = 'taku_web_img_daily_quota_v1';
    const WEB_ASSET_DAILY_QUOTA_LIMIT = 2500;
    let bgWebAssetSyncRunning = false;
    let bgWebAssetSyncResumeTimer = null;

    function _todayLocalDateStr() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    function getDailyWebImgQuota() {
      const today = _todayLocalDateStr();
      try {
        const raw = localStorage.getItem(WEB_ASSET_DAILY_QUOTA_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.date === today) {
            return { date: today, count: Math.max(0, Number(parsed.count) || 0), limit: WEB_ASSET_DAILY_QUOTA_LIMIT };
          }
        }
      } catch (_) {}
      return { date: today, count: 0, limit: WEB_ASSET_DAILY_QUOTA_LIMIT };
    }
    function addDailyWebImgQuota(delta) {
      const q = getDailyWebImgQuota();
      q.count = Math.max(0, q.count + (Number(delta) || 0));
      try { localStorage.setItem(WEB_ASSET_DAILY_QUOTA_KEY, JSON.stringify({ date: q.date, count: q.count })); } catch (_) {}
      return q;
    }
    function isDailyWebImgQuotaReached() {
      return getDailyWebImgQuota().count >= WEB_ASSET_DAILY_QUOTA_LIMIT;
    }
    function isHomePcEnv() {
      if (isFileDirectOpen()) return false;
      if (IS_ELECTRON) return true;
      try {
        const h = String(location.hostname || '').toLowerCase();
        if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return true;
      } catch (_) {}
      return !!(window.WebBridge && typeof WebBridge.isAssetRef === 'function');
    }

    const DOC_TEXT_MAX_CHARS = 600000;
    const DOC_TEXT_EXT_RE = /\.(pdf|txt|md|markdown|html?|docx)$/i;
    const extractingDocTextIds = new Set();
    let knownDocTextScIds = null;
    let autoDocTextTimer = null;
    const pendingDocTextIds = new Set();

    function isCorruptedDocText(text) {
      const s = String(text || '');
      if (!s.trim()) return true;
      if (/^PK[\x03\x04\uFFFD]/.test(s)) return true;
      if (/[\uFF61-\uFF9F]{3,}/.test(s)) return true;
      if (window.CCFScan && typeof CCFScan.isMojibakeText === 'function') {
        if (CCFScan.isMojibakeText(s, { checkHiragana: false })) return true;
      } else if (/\uFFFD/.test(s) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(s)) {
        return true;
      }
      return false;
    }

    function collectLocalDocSources(sc) {
      const out = [], seenIdx = new Map();
      if (!sc || typeof sc !== 'object') return out;
      const key = String(sc.id || '');
      const norm = s => String(s || '').normalize('NFKC').trim().toLowerCase();
      const isAccessible = p => {
        if (!p) return false;
        if (window.WebBridge && WebBridge.isAssetRef && WebBridge.isAssetRef(p)) return true;
        return !!(IS_ELECTRON && fs && fs.existsSync && fs.existsSync(p));
      };
      const resolveLocalDoc = (hintName, hintPath) => {
        if (!IS_ELECTRON || !fs || !fs.existsSync || !window.CCF || !CCF.assets || typeof CCF.assets.resolveScenarioLocalDocPath !== 'function') return '';
        const fn = CCF.assets.resolveScenarioLocalDocPath;
        const tries = [
          () => fn(sc, hintName || hintPath),
          () => fn(sc, hintPath || hintName),
          () => fn(key, hintName || hintPath)
        ];
        for (const t of tries) {
          try {
            const res = t();
            if (typeof res === 'string' && res && fs.existsSync(res)) return res;
          } catch (_) {}
        }
        return '';
      };
      const _isOldDir = name => {
        if (typeof isOldFolderName === 'function') { try { return !!isOldFolderName(name); } catch (_) {} }
        if (window.CCF && CCF.dnd && typeof CCF.dnd.isOldFolderName === 'function') { try { return !!CCF.dnd.isOldFolderName(name); } catch (_) {} }
        if (window.CCFScan && typeof CCFScan.isOldFolderName === 'function') { try { return !!CCFScan.isOldFolderName(name); } catch (_) {} }
        return /^(?:old|旧|backup|bk|bak|過去|旧版|archive|_old|\.__)/i.test(String(name || '').trim()) || /(?:旧版|旧ver|old版|_old)$/i.test(String(name || '').trim());
      };
      const _filterLatest = entries => {
        if (!Array.isArray(entries) || !entries.length) return entries || [];
        if (typeof filterLatestVersionEntries === 'function') { try { const r = filterLatestVersionEntries(entries); if (Array.isArray(r)) return r; } catch (_) {} }
        if (window.CCF && CCF.dnd && typeof CCF.dnd.filterLatestVersionEntries === 'function') { try { const r = CCF.dnd.filterLatestVersionEntries(entries); if (Array.isArray(r)) return r; } catch (_) {} }
        if (window.CCFScan && typeof CCFScan.filterLatestVersionEntries === 'function') { try { const r = CCFScan.filterLatestVersionEntries(entries); if (Array.isArray(r)) return r; } catch (_) {} }
        return entries;
      };
      const add = (p, nm) => {
        if (!p || /^cloud-asset:|^doc-text:/i.test(String(p))) return;
        const ps = String(p);
        const name = String(nm || ps.split(/[\\/]/).pop() || '');
        if (!DOC_TEXT_EXT_RE.test(name) && !DOC_TEXT_EXT_RE.test(ps)) return;
        const nk = norm(name);
        if (!nk) return;
        if (seenIdx.has(nk)) {
          const idx = seenIdx.get(nk);
          if (isAccessible(ps) && !isAccessible(out[idx].path)) {
            out[idx] = { path: ps, name };
          }
          return;
        }
        seenIdx.set(nk, out.length);
        out.push({ path: ps, name });
      };
      (Array.isArray(sc.docs) ? sc.docs : []).forEach(d => {
        if (!d || typeof d !== 'object') return;
        const nm = d.origName || d.name || '';
        let found = '';
        if (IS_ELECTRON && typeof path !== 'undefined' && typeof DATA_ROOT !== 'undefined' && DATA_ROOT && d.rel) {
          try {
            const abs = path.resolve(DATA_ROOT, d.rel);
            if (fs && fs.existsSync && fs.existsSync(abs)) found = abs;
          } catch (_) {}
        }
        if (!found && d.path && isAccessible(d.path)) found = d.path;
        if (!found && d.ref && isAccessible(d.ref)) found = d.ref;
        if (!found) {
          const resolved = resolveLocalDoc(nm, d.path || d.rel || '');
          if (resolved) found = resolved;
        }
        if (found) add(found, nm);
        else if (d.path) add(d.path, nm);
        else if (d.ref) add(d.ref, nm);
      });
      let proj = null;
      try {
        if (window.CCF && typeof CCF.readProject === 'function') proj = CCF.readProject(key);
        else if (Array.isArray(sc.ccfRooms) && sc.ccfRooms[0]) proj = sc.ccfRooms[0].project;
      } catch (_) {}
      const addRefs = list => {
        (Array.isArray(list) ? list : []).forEach(r => {
          if (!r || (!r.path && !r.name && !r.origName)) return;
          const nm = r.origName || r.name || '';
          if (r.type !== 'pdf' && r.type !== 'doc' && !DOC_TEXT_EXT_RE.test(nm || r.path || '')) return;
          if (r.path && isAccessible(r.path)) {
            add(r.path, nm);
          } else {
            const resolved = resolveLocalDoc(nm, r.path || '');
            if (resolved) add(resolved, nm);
            else if (r.path) add(r.path, nm);
          }
        });
      };
      if (proj) addRefs(proj.refs);
      (Array.isArray(sc.ccfRooms) ? sc.ccfRooms : []).forEach(rm => { if (rm && rm.project) addRefs(rm.project.refs); });
      (Array.isArray(sc.assetCatalog) ? sc.assetCatalog : []).forEach(it => {
        if (!it || typeof it !== 'object') return;
        const nm = it.origName || it.name || '';
        if (it.type !== 'pdf' && it.type !== 'doc' && !DOC_TEXT_EXT_RE.test(nm)) return;
        const resolved = resolveLocalDoc(nm, it.path || '');
        if (resolved) add(resolved, nm);
      });
      if (IS_ELECTRON && fs && path && sc.sourcePath) {
        try {
          if (fs.existsSync(sc.sourcePath)) {
            const st = fs.statSync(sc.sourcePath);
            if (st.isFile()) {
              add(sc.sourcePath, path.basename(sc.sourcePath));
            } else if (st.isDirectory()) {
              const walkDir = (dir, depth) => {
                if (depth > 6) return;
                let ents;
                try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
                const filtered = _filterLatest(ents);
                const subDirs = [];
                for (const ent of filtered) {
                  if (!ent || !ent.name || ent.name.startsWith('.')) continue;
                  const full = path.join(dir, ent.name);
                  if (ent.isFile()) {
                    if (DOC_TEXT_EXT_RE.test(ent.name)) add(full, ent.name);
                  } else if (ent.isDirectory()) {
                    if (_isOldDir(ent.name)) continue;
                    subDirs.push(full);
                  }
                }
                for (const sub of subDirs) walkDir(sub, depth + 1);
              };
              walkDir(sc.sourcePath, 0);
            }
          }
        } catch (_) {}
      }
      return out;
    }

    function hasUnextractedLocalDocs(sc) {
      if (!sc || (!IS_ELECTRON && !window.WebBridge)) return false;
      const normDocNm = s => String(s || '').replace(/\.docx\.txt$/i, '.docx').normalize('NFKC').trim().toLowerCase();
      const existing = new Set((Array.isArray(sc.docTexts) ? sc.docTexts : []).filter(d => d && d.text && !isCorruptedDocText(d.text)).map(d => normDocNm(d.name)));
      const totalChars = (Array.isArray(sc.docTexts) ? sc.docTexts : []).reduce((s, d) => s + (d && d.text && !isCorruptedDocText(d.text) ? d.text.length : 0), 0);
      if (totalChars >= DOC_TEXT_MAX_CHARS) return false;
      const sources = collectLocalDocSources(sc);
      return sources.some(src => {
        if (existing.has(normDocNm(src.name))) return false;
        if (window.WebBridge && WebBridge.isAssetRef && WebBridge.isAssetRef(src.path)) return WebBridge.hasAssetSync ? WebBridge.hasAssetSync(src.path) : true;
        return !!(IS_ELECTRON && fs && fs.existsSync && fs.existsSync(src.path));
      });
    }

    async function extractScenarioDocTexts(scId, opts) {
      const o = opts || {};
      const key = String(scId || '');
      if (!key || key === '_default' || typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return { extracted: 0, total: 0 };
      if (!IS_ELECTRON && !window.WebBridge) return { extracted: 0, total: 0 };
      if (extractingDocTextIds.has(key)) return { extracted: 0, total: 0, busy: true };
      const sc = appState.scenarios.find(s => s && String(s.id) === key);
      if (!sc) return { extracted: 0, total: 0 };
      if (sc._detailHydrated === false) {
        await ensureScenarioHydrated(key);
      }
      const extractor = (window.CCFScan && window.CCFScan.extractFullTextFromDoc) || (window.CCF && CCF.pdfText && CCF.pdfText.extractFullTextFromDoc);
      if (typeof extractor !== 'function') return { extracted: 0, total: 0 };

      extractingDocTextIds.add(key);
      let extracted = 0, total = 0;
      try {
        if (!Array.isArray(sc.docTexts)) sc.docTexts = [];
        const normDocNm = s => String(s || '').replace(/\.docx\.txt$/i, '.docx').normalize('NFKC').trim().toLowerCase();
        const byName = new Map();
        let curChars = 0;
        sc.docTexts.forEach(dt => {
          if (!dt || !dt.text) return;
          if (!isCorruptedDocText(dt.text)) {
            byName.set(normDocNm(dt.name), dt);
          }
          curChars += dt.text.length;
        });
        const sources = collectLocalDocSources(sc);
        for (const src of sources) {
          total++;
          const cleanName = String(src.name || '').replace(/\.docx\.txt$/i, '.docx');
          const nk = normDocNm(cleanName);
          if (!o.force && byName.has(nk)) continue;
          const prevIdx = sc.docTexts.findIndex(d => d && normDocNm(d.name) === nk);
          const prevLen = (prevIdx >= 0 && sc.docTexts[prevIdx] && sc.docTexts[prevIdx].text) ? sc.docTexts[prevIdx].text.length : 0;
          const remain = DOC_TEXT_MAX_CHARS - Math.max(0, curChars - prevLen);
          if (remain < 500) break;
          const isWebAsset = !!(window.WebBridge && WebBridge.isAssetRef && WebBridge.isAssetRef(src.path));
          const accessible = isWebAsset ? (await WebBridge.hasAsset(src.path)) : !!(IS_ELECTRON && fs && fs.existsSync && fs.existsSync(src.path));
          if (!accessible) continue;
          try {
            const res = await extractor(src.path, { name: cleanName, maxPages: 400, maxChars: remain });
            if (res && !res.isBinaryError && res.text && res.text.trim()) {
              const entry = {
                id: (window.CCFModel && typeof CCFModel.newId === 'function') ? CCFModel.newId() : uid(),
                name: cleanName,
                text: res.text,
                pageCount: Number(res.pageCount) || 1,
                extractedAt: Date.now()
              };
              if (prevIdx >= 0) {
                curChars = Math.max(0, curChars - prevLen);
                sc.docTexts[prevIdx] = entry;
              } else {
                sc.docTexts.push(entry);
              }
              byName.set(nk, entry);
              curChars += entry.text.length;
              extracted++;
            }
          } catch (e) {
            console.warn('[docTexts] テキスト抽出失敗:', src.name, e);
          }
          await new Promise(r => setTimeout(r, 0));
        }
        trimScenarioDocTextsToBudget(sc, DOC_TEXT_MAX_CHARS);
        if (extracted > 0) {
          sc.detailEdited = true;
          if (!o.skipSave && typeof saveState === 'function') saveState(false, { skipDetailEdited: false });
          try { window.dispatchEvent(new CustomEvent('ccf-refs-changed')); } catch (_) {}
        }
      } finally {
        extractingDocTextIds.delete(key);
      }
      return { extracted, total };
    }
    window.extractScenarioDocTexts = extractScenarioDocTexts;

    function scheduleAutoDocTextExtraction(scId) {
      if (!IS_ELECTRON && !window.WebBridge) return;
      if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return;
      if (!knownDocTextScIds) {
        knownDocTextScIds = new Set(appState.scenarios.filter(s => s && s.id).map(s => String(s.id)));
      }
      if (scId) {
        pendingDocTextIds.add(String(scId));
      } else {
        appState.scenarios.forEach(sc => {
          if (!sc || !sc.id || String(sc.id) === '_default') return;
          const sid = String(sc.id);
          if (!knownDocTextScIds.has(sid)) {
            knownDocTextScIds.add(sid);
            pendingDocTextIds.add(sid);
          }
        });
      }
      if (!pendingDocTextIds.size) return;
      if (autoDocTextTimer) clearTimeout(autoDocTextTimer);
      autoDocTextTimer = setTimeout(async () => {
        autoDocTextTimer = null;
        const ids = [...pendingDocTextIds];
        pendingDocTextIds.clear();
        for (const id of ids) {
          await extractScenarioDocTexts(id, { silent: true });
        }
      }, 2000);
    }
    window.scheduleAutoDocTextExtraction = scheduleAutoDocTextExtraction;
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('ccf-refs-changed', () => {
        const sid = (window.CCF && CCF.S && CCF.S.key) || (typeof currentScenarioId !== 'undefined' ? currentScenarioId : '');
        if (sid && sid !== '_default') scheduleAutoDocTextExtraction(sid);
      });
    }

    async function syncScenarioAssetsToWeb(scId, opts) {
      const o = opts || {};
      const key = String(scId || '');
      if (!key || typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) return { converted: 0, total: 0 };
      const sc = appState.scenarios.find(s => s && String(s.id) === key);
      if (!sc) return { converted: 0, total: 0 };
      if (sc._detailHydrated === false) {
        await ensureScenarioHydrated(key);
      }
      if (typeof window.convertSourceToWebpRef !== 'function') {
        if (!o.silent && typeof toast === 'function') toast('⚠️ 画像変換機能が利用できません');
        return { converted: 0, total: 0 };
      }

      if (!o.silent && typeof toast === 'function') toast(`☁️ 「${sc.title || 'シナリオ'}」の登録素材画像をWebP化・同期しています…`);

      let proj = null;
      try {
        if (window.CCF && typeof CCF.readProject === 'function') proj = CCF.readProject(key);
        else if (Array.isArray(sc.ccfRooms) && sc.ccfRooms[0]) proj = sc.ccfRooms[0].project;
      } catch (_) {}
      const refs = (proj && Array.isArray(proj.refs)) ? proj.refs : [];
      if (!Array.isArray(sc.images)) sc.images = [];
      const isImgFile = n => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(String(n || ''));
      const normKey = (name, origName) => String(origName || name || '').normalize('NFKC').trim().toLowerCase();

      const catBefore = syncScenarioAssetCatalog(sc);
      const byName = new Map();
      sc.images.forEach(im => {
        if (!im || typeof im !== 'object') return;
        const k = normKey(im.name, im.origName);
        if (k) byName.set(k, im);
      });

      let converted = 0, skipped = 0, total = 0;
      const tasks = [];
      const seenKeys = new Set();

      refs.forEach(r => {
        if (!r || typeof r !== 'object') return;
        const nm = r.name || (r.path ? String(r.path).split(/[\\/]/).pop() : '');
        if (r.type !== 'image' && !isImgFile(nm || r.path)) return;
        const k = normKey(nm, r.origName);
        if (k && seenKeys.has(k)) return;
        if (k) seenKeys.add(k);
        const exImg = k ? byName.get(k) : null;
        const exCat = catBefore.find(c => c.type === 'image' && normKey(c.name, c.origName) === k);
        tasks.push({
          name: nm || 'image.webp',
          origName: r.origName || nm || 'image.webp',
          category: r.category || (exImg && exImg.category) || (exCat && exCat.category) || '',
          tags: Array.isArray(r.tags) ? r.tags : ((exImg && exImg.tags) || []),
          path: r.path || '',
          cloudSha: r.cloudSha || (exCat && exCat.cloudSha) || '',
          existingImg: exImg,
          existingThumbRef: (exCat && exCat.thumbRef) || (exImg && (exImg.thumbRef || exImg.dataUrl)) || ''
        });
      });

      sc.images.forEach(im => {
        if (!im || typeof im !== 'object') return;
        const nm = im.name || 'image.webp';
        const k = normKey(nm, im.origName);
        if (k && seenKeys.has(k)) return;
        if (k) seenKeys.add(k);
        tasks.push({
          name: nm,
          origName: im.origName || nm,
          category: im.category || '',
          tags: Array.isArray(im.tags) ? im.tags : [],
          path: im.path || '',
          cloudSha: im.cloudSha || '',
          existingImg: im,
          existingThumbRef: im.thumbRef || im.dataUrl || ''
        });
      });

      let quotaReached = false;
      for (const t of tasks) {
        total++;
        if (o.respectQuota && isDailyWebImgQuotaReached()) {
          quotaReached = true;
          break;
        }
        const curRef = String(t.existingThumbRef || '');
        if (o.onlyMissing && curRef.startsWith('@img:') && typeof window.hasLocalImageHashAsync === 'function') {
          if (await window.hasLocalImageHashAsync(curRef.slice(5))) {
            skipped++;
            continue;
          }
        }
        let source = null;
        if (t.existingImg && t.existingImg.dataUrl) {
          source = t.existingImg.dataUrl;
        } else if (t.path) {
          if (IS_ELECTRON && fs && fs.existsSync && fs.existsSync(t.path)) {
            source = t.path;
          } else if (window.WebBridge && WebBridge.isAssetRef && WebBridge.isAssetRef(t.path)) {
            source = t.path;
          }
        }
        if (!source && t.cloudSha) {
          const u8 = await readCloudAssetBytes(t.cloudSha, { download: !o.silent, name: t.name, scenarioId: key });
          if (u8) source = u8;
        }
        if (!source && curRef.startsWith('@img:')) {
          source = curRef;
        }
        if (!source) { skipped++; continue; }

        const res = await window.convertSourceToWebpRef(source, { maxDim: 800, quality: 0.80 });
        if (!res || !res.ref) { skipped++; continue; }

        if (t.existingImg) {
          t.existingImg.dataUrl = res.ref;
          t.existingImg.thumbRef = res.ref;
          if (!t.existingImg.category && t.category) t.existingImg.category = t.category;
        } else {
          const nid = (window.CCFModel && typeof CCFModel.newId === 'function') ? CCFModel.newId() : uid();
          const newEntry = {
            id: nid,
            name: t.name,
            origName: t.origName,
            dataUrl: res.ref,
            thumbRef: res.ref,
            category: _normCatName(t.category),
            tags: t.tags || [],
            addedAt: Date.now()
          };
          sc.images.push(newEntry);
          const k = normKey(newEntry.name, newEntry.origName);
          if (k) byName.set(k, newEntry);
        }
        converted++;
        addDailyWebImgQuota(1);
        if (converted % 5 === 0) await new Promise(r => setTimeout(r, 0));
      }

      syncScenarioAssetCatalog(sc);
      const textRes = await extractScenarioDocTexts(key, { silent: true, skipSave: true, force: !o.silent });
      const textExtracted = (textRes && textRes.extracted) || 0;
      if (!quotaReached) {
        sc.webAssetsSyncedAt = Date.now();
        sc.webAssetsSyncedCount = total;
      }
      const hasExistingData = (Array.isArray(sc.docTexts) && sc.docTexts.length > 0) || (Array.isArray(sc.images) && sc.images.length > 0);
      const shouldPush = (converted > 0 || textExtracted > 0) || (!o.silent && hasExistingData);
      let syncRes = null;
      if (shouldPush) {
        if (converted > 0 || textExtracted > 0) {
          sc.detailEdited = true;
          if (window.CCF && CCF.assets && typeof CCF.assets.invalidateUnified === 'function') {
            CCF.assets.invalidateUnified(key, false);
          }
        }
        if (typeof saveState === 'function') saveState(false, { skipDetailEdited: !(converted > 0 || textExtracted > 0) });
        if (!o.silent && typeof window.cloudSyncNow === 'function' && currentAuthUser) {
          syncRes = await window.cloudSyncNow({ manual: true, silentToast: true });
        }
        try { window.dispatchEvent(new CustomEvent('ccf-refs-changed')); } catch (_) {}
      } else if (!quotaReached && !sc._webSyncMarkSaved) {
        sc._webSyncMarkSaved = true;
      }
      if (!o.silent && typeof toast === 'function') {
        if (syncRes && syncRes.ok === false) {
          const errMsg = syncRes.blocked
            ? '他端末での更新があるため同期がブロックされました'
            : (syncRes.error && syncRes.error.message)
              ? syncRes.error.message
              : (syncRes.partial ? '一部データのアップロードに失敗しました' : '同期エラー');
          toast(`❌ 「${sc.title || 'シナリオ'}」のクラウド同期に失敗しました: ${errMsg}`);
        } else if (converted > 0 || textExtracted > 0) {
          const parts = [];
          if (converted > 0) parts.push(`登録素材画像 ${converted}件を軽量WebP化`);
          if (textExtracted > 0) parts.push(`資料テキスト ${textExtracted}件を抽出`);
          toast(`✅ 「${sc.title || 'シナリオ'}」の${parts.join('・')}しクラウド同期しました`);
        } else if (shouldPush && syncRes && syncRes.ok) {
          const docN = Array.isArray(sc.docTexts) ? sc.docTexts.length : 0;
          const imgN = Array.isArray(sc.images) ? sc.images.length : 0;
          toast(`✅ 「${sc.title || 'シナリオ'}」の最新データ（画像 ${imgN}件・資料テキスト ${docN}件）をクラウドへ同期しました`);
        } else {
          toast(total > 0 || (textRes && textRes.total > 0) ? 'ℹ️ 変換・同期できる新しいローカル画像や未抽出資料はありませんでした（既に同期済みです）' : 'ℹ️ このシナリオに登録されている画像・資料がありません');
        }
      }
      return { converted, skipped, total, textExtracted, quotaReached, syncRes };
    }
    window.syncScenarioAssetsToWeb = syncScenarioAssetsToWeb;

    function scheduleAutoWebSync(scId) {
      const key = String(scId || '');
      if (!key || key === '_default' || isFileDirectOpen()) return;
      scheduleAutoDocTextExtraction(key);
      const cs = getSettings();
      if (cs.webAssetSyncMode === 'manual') return;
      if (autoWebSyncTimers.has(key)) clearTimeout(autoWebSyncTimers.get(key));
      autoWebSyncTimers.set(key, setTimeout(() => {
        autoWebSyncTimers.delete(key);
        if (isSyncActive()) {
          onSyncIdle(() => scheduleAutoWebSync(key));
          return;
        }
        void syncScenarioAssetsToWeb(key, { silent: true, onlyMissing: true, respectQuota: true });
      }, 2500));
    }

    function _scheduleNextDayWebAssetSync() {
      if (bgWebAssetSyncResumeTimer) clearTimeout(bgWebAssetSyncResumeTimer);
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 1, 0, 0);
      const delay = Math.max(60000, nextMidnight.getTime() - now.getTime());
      bgWebAssetSyncResumeTimer = setTimeout(() => {
        bgWebAssetSyncResumeTimer = null;
        void startBackgroundWebAssetSync({ manual: false });
      }, Math.min(delay, 2147483647));
    }

    async function startBackgroundWebAssetSync(opts) {
      const o = opts || {};
      if (bgWebAssetSyncRunning) {
        if (o.manual && typeof toast === 'function') toast('ℹ️ バックグラウンドWeb同期はすでに実行中です');
        return { started: false, reason: 'already_running' };
      }
      if (!isHomePcEnv()) {
        if (o.manual && typeof toast === 'function') toast('⚠️ この機能は自宅PC（Electron または localhost）から実行してください');
        return { started: false, reason: 'not_home_pc' };
      }
      if (!currentAuthUser) {
        if (o.manual && typeof toast === 'function') toast('⚠️ Web同期を行うにはログインしてください');
        return { started: false, reason: 'not_logged_in' };
      }
      const cs = getSettings();
      if (!o.manual && cs.webAssetSyncMode !== 'auto_all') {
        return { started: false, reason: 'mode_not_auto_all' };
      }
      if (cs.syncFirestoreText === false) {
        if (o.manual && typeof toast === 'function') toast('⚠️ クラウド同期がOFFになっています');
        return { started: false, reason: 'sync_disabled' };
      }
      if (isDailyWebImgQuotaReached()) {
        if (o.manual && typeof toast === 'function') {
          toast(`⚠️ 本日のWeb送信上限（${WEB_ASSET_DAILY_QUOTA_LIMIT.toLocaleString()}枚）に達しているため、明日自動で再開します`);
        }
        _scheduleNextDayWebAssetSync();
        return { started: false, reason: 'quota_reached' };
      }
      if (typeof appState === 'undefined' || !Array.isArray(appState.scenarios)) {
        return { started: false, reason: 'no_scenarios' };
      }

      bgWebAssetSyncRunning = true;
      let processedScenarios = 0;
      let totalConverted = 0;
      let stoppedByQuota = false;

      if (o.manual && typeof toast === 'function') {
        toast('☁️ 未同期シナリオの登録素材画像をバックグラウンドでWeb同期しています…');
      }

      try {
        const list = appState.scenarios.filter(sc => sc && sc.id && String(sc.id) !== '_default');
        for (const sc of list) {
          if (!o.manual && getSettings().webAssetSyncMode !== 'auto_all') break;
          if (!currentAuthUser) break;
          if (!o.manual && isSyncActive()) {
            await new Promise(resolve => onSyncIdle(resolve));
            if (getSettings().webAssetSyncMode !== 'auto_all' || !currentAuthUser) break;
          }
          if (isDailyWebImgQuotaReached()) {
            stoppedByQuota = true;
            break;
          }

          // すでに同期済みで、かつ画像数が増えていない場合はスキップ
          let curImgCount = Array.isArray(sc.images) ? sc.images.length : 0;
          try {
            if (window.CCF && typeof CCF.readProject === 'function') {
              const proj = CCF.readProject(String(sc.id));
              if (proj && Array.isArray(proj.refs)) {
                curImgCount = Math.max(curImgCount, proj.refs.filter(r => r && r.type === 'image').length);
              }
            }
          } catch (_) {}
          if (sc.webAssetsSyncedAt && curImgCount <= (Number(sc.webAssetsSyncedCount) || 0) && !hasUnextractedLocalDocs(sc)) {
            continue;
          }

          const res = await syncScenarioAssetsToWeb(sc.id, { silent: true, onlyMissing: true, respectQuota: true });
          processedScenarios++;
          totalConverted += ((res && res.converted) || 0) + ((res && res.textExtracted) || 0);
          if (res && res.quotaReached) {
            stoppedByQuota = true;
            break;
          }
          // UIに負荷をかけないようアイドル間隔を空ける
          await new Promise(r => setTimeout(r, 1500));
        }

        if (totalConverted > 0 && typeof window.cloudSyncNow === 'function' && currentAuthUser) {
          await window.cloudSyncNow({ manual: false, silentToast: true });
        }
        if (stoppedByQuota) {
          _scheduleNextDayWebAssetSync();
          if (o.manual && typeof toast === 'function') {
            toast(`⏸️ 本日の送信上限（${WEB_ASSET_DAILY_QUOTA_LIMIT.toLocaleString()}枚）に達したため一時停止しました（${totalConverted}枚同期済み・明日自動再開）`);
          }
        } else if (o.manual && typeof toast === 'function') {
          toast(totalConverted > 0
            ? `✅ 未同期シナリオのWeb同期が完了しました（${totalConverted}枚の画像を軽量WebP化・同期）`
            : 'ℹ️ 同期が必要な未処理のローカル画像はありませんでした');
        }
      } finally {
        bgWebAssetSyncRunning = false;
        try {
          if (document.getElementById('settingsCloudHost')) renderSettingsUI();
        } catch (_) {}
      }
      return { started: true, processedScenarios, totalConverted, stoppedByQuota };
    }
    window.startBackgroundWebAssetSync = startBackgroundWebAssetSync;

    // ---- 2段階オンデマンドダウンロード（第1段階: サムネ一括パック / 第2段階: シナリオZIP一括取得＋旧個別取得フォールバック） ----
    async function downloadRawAssetBytesFromCloud(sha256) {
      const sha = String(sha256 || '').trim();
      if (!sha) return null;
      const targets = await getActiveTargets(false);
      if (targets.folder) {
        const u8 = await readFolderSyncFile(targets.folder, ['assets', sha]);
        if (u8) return u8;
      }
      if (targets.gdrive) {
        const fIds = await ensureDriveFolders();
        if (!gdriveAssetSet) gdriveAssetSet = await listDriveFolderFiles(fIds.assets);
        const f = gdriveAssetSet.get(sha);
        if (f && f.id) return await downloadDriveFile(f.id);
      }
      return null;
    }

    function findOwnerPackForRefOrSha(refKey, sha256, hintScenarioId) {
      if (hintScenarioId) {
        const h = String(hintScenarioId);
        return (h === '_common' || h === '_settings') ? 'common_library' : `scenario:${h}`;
      }
      const rKey = String(refKey || '').trim();
      const sha = String(sha256 || '').trim().toLowerCase();

      if (rKey && refToSha[rKey] && refToSha[rKey].scenarioId) {
        const sid = String(refToSha[rKey].scenarioId);
        return (sid === '_common' || sid === '_settings') ? 'common_library' : `scenario:${sid}`;
      }
      if (sha && remoteManifest[sha] && remoteManifest[sha].scenarioId) {
        const sid = String(remoteManifest[sha].scenarioId);
        return (sid === '_common' || sid === '_settings') ? 'common_library' : `scenario:${sid}`;
      }
      for (const [sid, list] of Object.entries(scenarioAssets)) {
        if (!Array.isArray(list)) continue;
        if (list.some(ent => ent && ((sha && String(ent.sha256 || '').toLowerCase() === sha) || (rKey && ent.refKey === rKey)))) {
          return `scenario:${sid}`;
        }
      }
      if (typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) {
        for (const sc of appState.scenarios) {
          if (!sc || !sc.id) continue;
          const inv = collectScenarioAssetInventory(sc);
          if (rKey && rKey.startsWith('@img:') && inv.imgHashes.has(rKey.slice(5))) return `scenario:${sc.id}`;
          if (rKey && inv.idbRefs.has(rKey)) return `scenario:${sc.id}`;
          if (sha && inv.cloudAssets.some(ca => ca.sha256 === sha)) return `scenario:${sc.id}`;
          if (rKey && inv.diskPaths.has(rKey)) return `scenario:${sc.id}`;
        }
      }
      if (rKey && typeof appState !== 'undefined') {
        const inCommon = JSON.stringify(appState.imageAssets || []).indexOf(rKey) >= 0
          || (appState.botAvatarData && appState.botAvatarData === rKey);
        if (inCommon) return 'common_library';
      }
      return '';
    }

    async function downloadAndExtractPack(packKey, opts) {
      const o = opts || {};
      const key = String(packKey || '');
      if (!key) return { found: false, extracted: 0 };
      const remoteHash = (packManifest[key] && packManifest[key].packHash) || '';
      if (!o.force && extractedPackCache.has(key) && (!remoteHash || extractedPackCache.get(key) === remoteHash)) {
        return { found: true, extracted: 0, cached: true };
      }
      if (packFetchInFlight.has(key)) return await packFetchInFlight.get(key);

      const run = (async () => {
        const targets = await getActiveTargets(false);
        if (!targets.gdrive && !targets.folder) return { found: false, extracted: 0 };

        const packName = key === 'common_library'
          ? 'common_library.zip'
          : (key.startsWith('scenario:') ? getPackFileName('scenario', key.slice('scenario:'.length)) : key);

        let zipBytes = null;
        if (targets.folder) {
          zipBytes = await readFolderSyncFile(targets.folder, ['assets', packName]);
        }
        if (!zipBytes && targets.gdrive) {
          const fIds = await ensureDriveFolders();
          if (!gdriveAssetSet) gdriveAssetSet = await listDriveFolderFiles(fIds.assets);
          const f = gdriveAssetSet.get(packName);
          if (f && f.id) zipBytes = await downloadDriveFile(f.id);
        }
        if (!zipBytes || !zipBytes.byteLength) return { found: false, extracted: 0 };

        const isUrgent = !!(o.manual || o.priority || o.showProgress);
        const zr = await readZipEntries(zipBytes, { priority: isUrgent ? 'high' : 'normal' });
        const entryMap = new Map();
        zr.entries.forEach(e => { if (e && !e.dir) entryMap.set(e.name, e); });

        let idxObj = null;
        const idxEnt = entryMap.get('index.json');
        if (idxEnt) {
          try {
            idxObj = JSON.parse(new TextDecoder().decode(await zr.readEntry(idxEnt)));
          } catch (_) {}
        }

        const assetsList = (idxObj && Array.isArray(idxObj.assets)) ? idxObj.assets : [];
        const byEntry = new Map();
        assetsList.forEach(a => {
          if (!a || !a.entry) return;
          if (!byEntry.has(a.entry)) byEntry.set(a.entry, []);
          byEntry.get(a.entry).push(a);
        });

        let extracted = 0;
        let idbMetaChanged = false;
        const scIdFromKey = key.startsWith('scenario:') ? key.slice('scenario:'.length) : '';

        for (const ent of zr.entries) {
          if (!ent || ent.dir || ent.name === 'index.json') continue;
          const metas = byEntry.get(ent.name) || [];
          let u8 = null;
          try {
            u8 = await zr.readEntry(ent);
          } catch (e) {
            console.warn('[CloudSync] ZIPエントリ展開失敗:', ent.name, e);
            continue;
          }
          if (!u8) continue;

          const primaryMeta = metas[0] || {};
          const fileSha = (primaryMeta.sha256 || (await window.CloudCodec.sha256Hex(u8))).toLowerCase();
          const mime = primaryMeta.mime || (window.WebBridge ? WebBridge.mimeFromName(primaryMeta.name || ent.name) : 'application/octet-stream');
          const origName = primaryMeta.name || primaryMeta.origName || ent.name.split('/').pop() || fileSha;

          await writeLocalCloudCacheBytes(fileSha, u8, { name: origName, mime });
          remoteManifest[fileSha] = Object.assign({}, remoteManifest[fileSha] || {}, {
            name: origName,
            mime,
            size: u8.byteLength,
            isThumb: false,
            scenarioId: primaryMeta.scenarioId || scIdFromKey || '',
            refKey: primaryMeta.refKey || '',
            kind: primaryMeta.kind || primaryMeta.category || ''
          });

          const metasToApply = metas.length ? metas : [{ sha256: fileSha, name: origName, mime, refKey: '', scenarioId: scIdFromKey }];
          for (const m of metasToApply) {
            const mSha = String(m.sha256 || fileSha).toLowerCase();
            if (mSha !== fileSha) {
              await writeLocalCloudCacheBytes(mSha, u8, { name: m.name || origName, mime: m.mime || mime });
            }
            const rKey = String(m.refKey || '');
            if (rKey) {
              const prev = refToSha[rKey] || {};
              prev.fullSha = mSha;
              prev.name = m.name || prev.name || origName;
              prev.mime = m.mime || mime;
              prev.size = u8.byteLength;
              if (m.scenarioId || scIdFromKey) prev.scenarioId = String(m.scenarioId || scIdFromKey);
              refToSha[rKey] = prev;

              if (rKey.startsWith('@img:')) {
                const imgH = rKey.slice(5);
                if (imgH && typeof window.putIdbImageBlob === 'function') {
                  const has = typeof window.hasLocalImageHashAsync === 'function' ? await window.hasLocalImageHashAsync(imgH) : false;
                  if (!has) {
                    await window.putIdbImageBlob(imgH, new Blob([u8], { type: m.mime || mime }));
                  }
                }
              } else if (/^idb-asset:\/\//i.test(rKey) && typeof idbPut === 'function') {
                const idbKey = idbStoreKeyForAssetRef(rKey);
                const mMime = m.mime || mime || 'application/octet-stream';
                const blob = new Blob([u8], { type: mMime });
                await idbPut('assets', idbKey, { id: idbKey, name: m.name || idbKey, mime: mMime, size: u8.byteLength, mtime: Date.now(), blob, isCloudCache: true });
                idbAssetMeta[rKey] = { sha256: mSha, name: m.name || idbKey, mime: mMime, size: u8.byteLength, isCloudCache: true };
                localCloudAssetSet.add('idb:' + idbKey);
                localCloudAssetSet.add(mSha);
                idbMetaChanged = true;
              }
            }
          }
          extracted++;
          if ((extracted & 3) === 0) await yieldSyncMain({ respectBusy: !isUrgent, maxWaitMs: 300 });
        }

        if (idbMetaChanged) await persistIdbAssetMeta();
        const packHashNow = (idxObj && idxObj.packHash) || remoteHash || ('len:' + zipBytes.byteLength);
        extractedPackCache.set(key, packHashNow);
        if (idxObj && idxObj.packHash) {
          packManifest[key] = Object.assign({}, packManifest[key] || {}, {
            packName,
            packHash: idxObj.packHash,
            packType: idxObj.packType || (key === 'common_library' ? 'common' : 'scenario'),
            scenarioId: idxObj.scenarioId || scIdFromKey || '',
            updatedAt: idxObj.updatedAt || Date.now(),
            itemCount: assetsList.length
          });
        }
        await saveManifestCache();
        return { found: true, extracted };
      })();

      packFetchInFlight.set(key, run);
      try { return await run; } finally { packFetchInFlight.delete(key); notifySyncIdleIfReady(); }
    }

    async function fetchThumbBlob(imgHash) {
      if (!imgHash) return null;
      const mem = thumbsPackMemMap.get(imgHash);
      if (mem && mem.bytes) return new Blob([mem.bytes], { type: mem.mime || 'image/webp' });
      try {
        await ensureThumbsPackUnpacked();
        const memAfter = thumbsPackMemMap.get(imgHash);
        if (memAfter && memAfter.bytes) return new Blob([memAfter.bytes], { type: memAfter.mime || 'image/webp' });
        if (typeof idbGet === 'function') {
          const tb = await idbGet('thumbs', imgHash);
          if (tb) return tb;
        }
      } catch (_) {}

      // 後方互換フォールバック：旧バラバラサムネファイルを取得
      const entry = refToSha['@img:' + imgHash];
      const sha = entry && (entry.thumbSha || entry.fullSha);
      if (!sha) return null;
      try {
        const u8 = await downloadRawAssetBytesFromCloud(sha);
        return u8 ? new Blob([u8], { type: entry.mime || 'image/webp' }) : null;
      } catch (_) { return null; }
    }

    async function fetchFullImageBlob(imgHash) {
      if (!imgHash) return null;
      const refKey = '@img:' + imgHash;
      const entry = refToSha[refKey];
      const sha = entry && entry.fullSha;
      if (sha) {
        const cached = await readLocalCloudCacheBytes(sha);
        if (cached && cached.byteLength) return new Blob([cached], { type: entry.mime || 'image/webp' });
      }

      // シナリオZIPパックから一括取得＆展開
      const ownerPack = findOwnerPackForRefOrSha(refKey, sha, '');
      if (ownerPack) {
        try {
          const res = await downloadAndExtractPack(ownerPack);
          if (res && res.found) {
            if (typeof idbGet === 'function') {
              const b = await idbGet('images', imgHash);
              if (b) return b;
            }
            const updatedEntry = refToSha[refKey];
            const updatedSha = (updatedEntry && updatedEntry.fullSha) || sha;
            if (updatedSha) {
              const u8 = await readLocalCloudCacheBytes(updatedSha);
              if (u8 && u8.byteLength) return new Blob([u8], { type: (updatedEntry && updatedEntry.mime) || 'image/webp' });
            }
          }
        } catch (_) {}
      }

      // 後方互換フォールバック：旧方式の個別取得
      if (sha) {
        try {
          const u8 = await downloadRawAssetBytesFromCloud(sha);
          if (u8) return new Blob([u8], { type: (entry && entry.mime) || 'image/webp' });
        } catch (_) {}
      }
      return await fetchMissingImageBlob(imgHash);
    }

    async function fetchMissingImageBlob(shaOrHash) {
      if (!shaOrHash) return null;
      try {
        const u8 = await downloadRawAssetBytesFromCloud(shaOrHash);
        if (u8) return new Blob([u8]);
      } catch (_) {}
      return null;
    }

    async function readCloudAssetBytes(refOrSha, opts) {
      const o = opts || {};
      const parsed = isCloudAssetRef(refOrSha) ? parseCloudAssetRef(refOrSha) : { sha256: String(refOrSha || '').trim(), name: o.name || '' };
      if (!parsed || !parsed.sha256) return null;
      const sha = parsed.sha256.toLowerCase();
      const cached = await readLocalCloudCacheBytes(sha);
      if (cached && cached.byteLength) return cached;
      if (o.download === false) return null;

      // シナリオZIPパックから1回のリクエストで一括取得
      const ownerPack = findOwnerPackForRefOrSha(isCloudAssetRef(refOrSha) ? refOrSha : '', sha, o.scenarioId);
      if (ownerPack) {
        try {
          const res = await downloadAndExtractPack(ownerPack);
          if (res && res.found) {
            const after = await readLocalCloudCacheBytes(sha);
            if (after && after.byteLength) return after;
          }
        } catch (_) {}
      }

      // 後方互換フォールバック：旧バラバラファイル取得
      const u8 = await downloadRawAssetBytesFromCloud(sha);
      if (u8 && u8.byteLength) {
        const meta = remoteManifest[sha] || {};
        await writeLocalCloudCacheBytes(sha, u8, { name: parsed.name || meta.name || sha, mime: o.mime || meta.mime || '' });
        return u8;
      }
      return null;
    }

    async function ensureAssetByIdbRef(idbRef, opts) {
      if (!idbRef || !/^idb-asset:\/\//i.test(idbRef)) return null;
      if (window.WebBridge && await WebBridge.hasAsset(idbRef)) {
        return await WebBridge.readAssetBytes(idbRef);
      }
      const o = opts || {};
      const entry = refToSha[idbRef];
      const sha = entry && entry.fullSha;
      const ownerPack = findOwnerPackForRefOrSha(idbRef, sha, o.scenarioId || (entry && entry.scenarioId));
      if (ownerPack) {
        try {
          await downloadAndExtractPack(ownerPack);
          if (window.WebBridge && await WebBridge.hasAsset(idbRef)) {
            return await WebBridge.readAssetBytes(idbRef);
          }
        } catch (_) {}
      }
      if (!sha) return null;
      const u8 = await readCloudAssetBytes(sha, { download: true, name: entry.name, mime: entry.mime, scenarioId: o.scenarioId });
      if (u8 && typeof idbPut === 'function') {
        const idbKey = idbStoreKeyForAssetRef(idbRef);
        const mime = entry.mime || (window.WebBridge ? WebBridge.mimeFromName(entry.name || idbRef) : 'application/octet-stream');
        const blob = new Blob([u8], { type: mime });
        await idbPut('assets', idbKey, { id: idbKey, name: entry.name || idbKey, mime, size: u8.byteLength, mtime: Date.now(), blob, isCloudCache: true });
        idbAssetMeta[idbRef] = { sha256: sha, name: entry.name || idbKey, mime, size: u8.byteLength, isCloudCache: true };
        localCloudAssetSet.add('idb:' + idbKey);
        localCloudAssetSet.add(sha.toLowerCase());
        await persistIdbAssetMeta();
      }
      return u8;
    }

    async function readByPathOrName(localPath, opts) {
      if (!localPath) return null;
      const o = opts || {};
      const sid = o.scenarioId ? String(o.scenarioId) : '';
      // 0. 該当シナリオの素材パック取得が進行中なら完了を待機してから照合する
      if (sid && scenarioFetchInFlight.has(sid)) {
        try { await scenarioFetchInFlight.get(sid); } catch (_) {}
      }
      // 1. lookupShaForRef(localPath) で完全一致検索
      const hit = lookupShaForRef(localPath);
      if (hit && hit.sha256) {
        const u8 = await readCloudAssetBytes(hit.sha256, { download: true, name: hit.name, mime: hit.mime, scenarioId: sid });
        if (u8 && u8.byteLength) return u8;
      }

      const normName = s => String(s || '').split(/[\\/]/).pop().normalize('NFKC').trim().toLowerCase();
      const stripExt = s => normName(s).replace(/\.[^.]+$/, '').trim();
      const targetName = normName(localPath);
      const targetStem = stripExt(localPath);
      if (!targetName) return null;

      const matchScore = candName => {
        const cn = normName(candName);
        if (!cn) return 0;
        if (cn === targetName) return 2;
        const cs = stripExt(cn);
        if (targetStem && cs && cs === targetStem) return 1;
        return 0;
      };

      const findInScenarioAssets = scKey => {
        const list = scenarioAssets[scKey];
        if (!Array.isArray(list) || !list.length) return null;
        let best = null, bestScore = 0;
        for (const ent of list) {
          if (!ent || ent.isThumb || !ent.sha256) continue;
          const sc = Math.max(matchScore(ent.name), matchScore(ent.rel), matchScore(ent.refKey));
          if (sc > bestScore) {
            bestScore = sc;
            best = ent;
            if (sc === 2) break;
          }
        }
        return best;
      };

      const findInRemoteManifest = () => {
        let best = null, bestRank = 0;
        for (const [sha, meta] of Object.entries(remoteManifest)) {
          if (!meta || meta.isThumb) continue;
          const mScore = Math.max(matchScore(meta.name), matchScore(meta.refKey));
          if (!mScore) continue;
          const sameSc = !!(sid && String(meta.scenarioId || '') === sid);
          const rank = (sameSc ? 10 : 0) + mScore;
          if (rank > bestRank) {
            bestRank = rank;
            best = { sha, meta };
            if (rank === 12) break;
          }
        }
        return best;
      };

      // 2. opts.scenarioId が指定されている場合、scenarioAssets[sid] 内を検索（未発見かつクラウド取得可能なら packManifest の有無にかかわらずパック取得を1回試行して再照合）
      if (sid) {
        let scHit = findInScenarioAssets(sid);
        if (scHit && scHit.sha256) {
          const u8 = await readCloudAssetBytes(scHit.sha256, { download: true, name: scHit.name, mime: scHit.mime, scenarioId: sid });
          if (u8 && u8.byteLength) return u8;
        }
        if (canDownloadFromCloud()) {
          const packKey = 'scenario:' + sid;
          try { await downloadAndExtractPack(packKey); } catch (_) {}
          const hitAfter = lookupShaForRef(localPath);
          if (hitAfter && hitAfter.sha256) {
            const u8 = await readCloudAssetBytes(hitAfter.sha256, { download: true, name: hitAfter.name, mime: hitAfter.mime, scenarioId: sid });
            if (u8 && u8.byteLength) return u8;
          }
          scHit = findInScenarioAssets(sid);
          if (scHit && scHit.sha256) {
            const u8 = await readCloudAssetBytes(scHit.sha256, { download: true, name: scHit.name, mime: scHit.mime, scenarioId: sid });
            if (u8 && u8.byteLength) return u8;
          }
        }
      }

      // 3. remoteManifest 全体で完全一致・ベース名一致（opts.scenarioId 一致優先）を照合して取得
      const rmHit = findInRemoteManifest();
      if (rmHit && rmHit.sha) {
        const u8 = await readCloudAssetBytes(rmHit.sha, {
          download: true,
          name: rmHit.meta.name,
          mime: rmHit.meta.mime,
          scenarioId: sid || rmHit.meta.scenarioId
        });
        if (u8 && u8.byteLength) return u8;
      }
      return null;
    }

    function collectScenarioAssetInventory(sc) {
      const imgHashes = new Set();
      const cloudAssets = []; // { sha256, name, mime, kind, refKey }
      const idbRefs = new Set();
      const diskPaths = new Set();
      if (!sc || typeof sc !== 'object') return { imgHashes, cloudAssets, idbRefs, diskPaths };

      const seenSha = new Set();
      const addCloudSha = (sha, info) => {
        const s = String(sha || '').toLowerCase();
        if (!s || seenSha.has(s)) return;
        seenSha.add(s);
        cloudAssets.push({ sha256: s, ...(info || {}) });
      };
      const scanVal = (v, obj) => {
        if (typeof v !== 'string' || !v) return;
        if (v.startsWith('@img:')) {
          imgHashes.add(v.slice(5));
        } else if (v.startsWith('blob:') && typeof imgUrlToHash !== 'undefined') {
          const h = imgUrlToHash.get(v);
          if (h) imgHashes.add(h);
        } else if (isCloudAssetRef(v)) {
          const p = parseCloudAssetRef(v);
          if (p) addCloudSha(p.sha256, { name: (obj && obj.name) || p.name, kind: (obj && obj.type) || 'asset', refKey: v });
        } else if (/^idb-asset:\/\//i.test(v)) {
          idbRefs.add(v);
          const hit = refToSha[v];
          if (hit && hit.fullSha) addCloudSha(hit.fullSha, { name: hit.name, mime: hit.mime, refKey: v });
        } else if (IS_ELECTRON && /^([A-Za-z]:[\\/]|\\\\|\/)/.test(v)) {
          diskPaths.add(v);
        }
      };
      const walk = node => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(walk); return; }
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (typeof v === 'string') scanVal(v, node);
          else if (v && typeof v === 'object') walk(v);
        }
      };
      walk(sc);
      if (sc.id && Array.isArray(scenarioAssets[String(sc.id)])) {
        scenarioAssets[String(sc.id)].forEach(ent => {
          if (ent && !ent.isThumb && ent.sha256) addCloudSha(ent.sha256, ent);
        });
      }
      return { imgHashes, cloudAssets, idbRefs, diskPaths };
    }

    function isAssetRefLocallyCachedSync(refKey, shaHint) {
      if (shaHint && localCloudAssetSet.has(String(shaHint).toLowerCase())) return true;
      if (isCloudAssetRef(refKey)) {
        const p = parseCloudAssetRef(refKey);
        return !!(p && localCloudAssetSet.has(p.sha256));
      }
      if (/^idb-asset:\/\//i.test(refKey)) {
        if (window.WebBridge && WebBridge.hasAssetSync && WebBridge.hasAssetSync(refKey)) return true;
        const k = idbStoreKeyForAssetRef(refKey);
        return localCloudAssetSet.has('idb:' + k);
      }
      return false;
    }

    function isPathInsideMethodBFolder(p) {
      const cs = getSettings();
      if (!cs.folderSyncEnabled || !cs.localSyncPath || !p) return false;
      const norm = x => String(x || '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
      const np = norm(p), nb = norm(cs.localSyncPath);
      return !!(np && nb && (np === nb || np.startsWith(nb + '/')));
    }

    function getScenarioCacheStatus(sc, opts) {
      if (!sc || !sc.id) return { status: 'cached', label: '💻 この端末に保持済み', icon: '💻', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
      const detailed = !!(opts && opts.detailed);
      const pinned = !!(sc.pinnedOffline || isScenarioPinned(sc.id));
      if (!detailed) {
        if (pinned) return { status: 'pinned', label: '📌 常時保持中', icon: '📌', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
        if (sc.localCached === true) return { status: 'cached', label: '💻 この端末に保持済み', icon: '💻', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
        const scEnts = scenarioAssets[String(sc.id)];
        if (Array.isArray(scEnts) && scEnts.some(ent => {
          if (!ent || ent.isThumb || !ent.sha256) return false;
          if (localCloudAssetSet.has(ent.sha256)) return false;
          if (ent.refKey && ent.refKey.startsWith('@img:') && typeof window.hasLocalImageHash === 'function' && window.hasLocalImageHash(ent.refKey.slice(5))) return false;
          if (ent.refKey && isAssetRefLocallyCachedSync(ent.refKey, ent.sha256)) return false;
          return true;
        })) {
          return { status: 'cloud_only', label: '☁️ クラウドのみ', icon: '☁️', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
        }
        if (typeof sc.imageUrl === 'string' && isCloudAssetRef(sc.imageUrl)) {
          const p = parseCloudAssetRef(sc.imageUrl);
          if (p && !localCloudAssetSet.has(p.sha256)) {
            return { status: 'cloud_only', label: '☁️ クラウドのみ', icon: '☁️', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
          }
        }
        const checkArr = arr => Array.isArray(arr) && arr.some(it => it && it.cloudSha && !localCloudAssetSet.has(String(it.cloudSha).toLowerCase()) && !it.rel && !it.path);
        if (checkArr(sc.pdfs) || checkArr(sc.images) || checkArr(sc.docs)) {
          return { status: 'cloud_only', label: '☁️ クラウドのみ', icon: '☁️', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
        }
        return { status: 'cached', label: '💻 この端末に保持済み', icon: '💻', total: 0, cached: 0, missing: 0, releasable: 0, isMethodBDirectOnly: false };
      }

      const inv = collectScenarioAssetInventory(sc);
      let total = 0, cached = 0, missing = 0, releasable = 0;

      inv.imgHashes.forEach(h => {
        total++;
        const hasLocal = typeof window.hasLocalImageHash === 'function' ? window.hasLocalImageHash(h) : false;
        const inCloud = !!(refToSha['@img:' + h] && refToSha['@img:' + h].fullSha);
        if (hasLocal) {
          cached++;
          if (inCloud) releasable++;
        } else if (inCloud) {
          missing++;
        }
      });

      const countedKeys = new Set();
      inv.idbRefs.forEach(ref => {
        total++;
        countedKeys.add(ref);
        const hasLocal = isAssetRefLocallyCachedSync(ref, refToSha[ref] && refToSha[ref].fullSha);
        const inCloud = !!(refToSha[ref] && refToSha[ref].fullSha);
        if (hasLocal) {
          cached++;
          if (inCloud) releasable++;
        } else if (inCloud) {
          missing++;
        }
      });

      inv.cloudAssets.forEach(ca => {
        if (ca.refKey && countedKeys.has(ca.refKey)) return;
        total++;
        const hasLocal = localCloudAssetSet.has(ca.sha256);
        if (hasLocal) {
          cached++;
          releasable++;
        } else {
          missing++;
        }
      });

      const cs = getSettings();
      let hasDirectDisk = false;
      inv.diskPaths.forEach(dp => {
        if (IS_ELECTRON && dp) {
          hasDirectDisk = true;
          if (!isPathInsideMethodBFolder(dp)) total++;
          cached++;
        }
      });
      const isMethodBDirectOnly = !!(cs.folderSyncEnabled && releasable === 0 && (hasDirectDisk || (!IS_ELECTRON && cs.webDirName && missing === 0)));

      if (pinned) {
        return { status: 'pinned', label: '📌 常時保持中', icon: '📌', total, cached, missing, releasable, isMethodBDirectOnly };
      }
      if (missing > 0) {
        return { status: 'cloud_only', label: '☁️ クラウドのみ', icon: '☁️', total, cached, missing, releasable, isMethodBDirectOnly };
      }
      return { status: 'cached', label: '💻 この端末に保持済み', icon: '💻', total, cached, missing, releasable, isMethodBDirectOnly };
    }

    async function ensureScenarioAssetsCached(scId, opts) {
      const o = opts || {};
      const key = String(scId || '');
      if (!key || key === '_default') return { downloaded: 0, failed: 0 };
      if (scenarioFetchInFlight.has(key)) return await scenarioFetchInFlight.get(key);

      const p = (async () => {
        const sc = (appState.scenarios || []).find(s => String(s.id) === key);
        if (!sc) return { downloaded: 0, failed: 0 };
        const inv = collectScenarioAssetInventory(sc);
        if (!canDownloadFromCloud() && !(typeof window.cloudFetchImage === 'function')) {
          return { downloaded: 0, failed: 0, offline: true };
        }
        let downloaded = 0, failed = 0;

        // ローカルに不足している素材があるか事前に判定
        const missingImgsPre = [];
        for (const h of inv.imgHashes) {
          const has = typeof window.hasLocalImageHashAsync === 'function' ? await window.hasLocalImageHashAsync(h) : false;
          if (!has) missingImgsPre.push(h);
        }
        let hasMissingIdb = false;
        for (const ref of inv.idbRefs) {
          if (window.WebBridge && await WebBridge.hasAsset(ref)) continue;
          hasMissingIdb = true;
          break;
        }
        let hasMissingCloud = false;
        for (const ca of inv.cloudAssets) {
          const existing = await readLocalCloudCacheBytes(ca.sha256);
          if (!existing) { hasMissingCloud = true; break; }
        }

        const anyMissing = missingImgsPre.length > 0 || hasMissingIdb || hasMissingCloud;
        if (anyMissing && o.showProgress && typeof toast === 'function') {
          toast(`☁️ 「${sc.title || 'シナリオ'}」の素材パックを取得中…`);
        }

        // 新方式：assets/scenario_<scenarioId>.zip を1回のリクエストでダウンロードし一括展開
        if (anyMissing && canDownloadFromCloud()) {
          try {
            const packRes = await downloadAndExtractPack(`scenario:${key}`);
            if (packRes && packRes.extracted > 0) {
              downloaded += packRes.extracted;
            }
          } catch (pe) {
            console.warn('[CloudSync] scenario ZIP pack download skipped:', key, pe);
          }
        }

        // 後方互換フォールバック：ZIPに含まれない旧個別ファイル等が残っていれば個別取得
        const missingImgs = [];
        for (const h of inv.imgHashes) {
          const has = typeof window.hasLocalImageHashAsync === 'function' ? await window.hasLocalImageHashAsync(h) : false;
          if (!has) missingImgs.push(h);
        }
        for (const h of missingImgs) {
          try {
            const ok = typeof window.ensureLocalImageByHash === 'function' ? await window.ensureLocalImageByHash(h) : false;
            if (ok) downloaded++;
          } catch (_) { failed++; }
        }

        for (const ref of inv.idbRefs) {
          try {
            if (window.WebBridge && await WebBridge.hasAsset(ref)) continue;
            const u8 = await ensureAssetByIdbRef(ref, { scenarioId: key });
            if (u8) downloaded++;
          } catch (_) { failed++; }
        }

        for (const ca of inv.cloudAssets) {
          try {
            const existing = await readLocalCloudCacheBytes(ca.sha256);
            if (existing) continue;
            const u8 = await readCloudAssetBytes(ca.sha256, { download: true, name: ca.name, mime: ca.mime, scenarioId: key });
            if (u8) downloaded++;
          } catch (_) { failed++; }
        }

        if (downloaded > 0) {
          if (typeof hydrateRefs === 'function') await hydrateRefs(sc);
          if (typeof renderDBView === 'function') renderDBView();
          window.dispatchEvent(new CustomEvent('cloud-cache-changed', { detail: { scenarioId: key, downloaded } }));
          if (o.showProgress && typeof toast === 'function') toast(`✅ 「${sc.title || 'シナリオ'}」の素材を ${downloaded}件 取得しました`);
        } else if (o.manual && typeof toast === 'function') {
          toast('✅ このシナリオの素材はすべてこの端末に保持済みです');
        }
        return { downloaded, failed };
      })();

      scenarioFetchInFlight.set(key, p);
      try { return await p; } finally { scenarioFetchInFlight.delete(key); notifySyncIdleIfReady(); }
    }

    async function setScenarioPinned(scId, on) {
      const key = String(scId || '');
      if (!key) return false;
      const next = !!on;
      if (next) offlinePinnedIds.add(key);
      else offlinePinnedIds.delete(key);
      saveOfflinePins();

      const sc = (appState.scenarios || []).find(s => String(s.id) === key);
      if (sc && next && !sc.cloudKeepAssets) {
        sc.cloudKeepAssets = true;
        if (typeof saveState === 'function') saveState();
        scheduleSync('offline_pin');
      }
      if (typeof renderDBView === 'function') renderDBView();
      renderSettingsUI();
      window.dispatchEvent(new CustomEvent('cloud-cache-changed', { detail: { scenarioId: key } }));

      if (next) {
        if (typeof toast === 'function') toast(`📌 「${sc ? sc.title : ''}」を常にダウンロードしておく設定にしました（オフライン対応）`);
        await ensureScenarioAssetsCached(key, { showProgress: true, priority: true });
      } else {
        if (typeof toast === 'function') toast(`📌 「${sc ? sc.title : ''}」の常時保持を解除しました`);
      }
      return next;
    }

    async function releaseScenarioLocalCache(scId, opts) {
      const o = opts || {};
      const key = String(scId || '');
      const sc = (appState.scenarios || []).find(s => String(s.id) === key);
      if (!sc) return { released: 0, skippedNoCloud: 0 };

      const st = getScenarioCacheStatus(sc);
      if (st.isMethodBDirectOnly) {
        if (!o.silent && typeof toast === 'function') toast('ℹ️ PC内の同期フォルダから直接読み込んでいるため、安全のため削除は無効になっています');
        return { released: 0, skippedMethodB: true };
      }
      if (!o.forcePinned && isScenarioPinned(key)) {
        if (!o.silent && typeof toast === 'function') toast('📌 このシナリオは「常時保持中」のため整理対象外です（先に「常時保持」を解除してください）');
        return { released: 0, skippedPinned: true };
      }

      const inv = collectScenarioAssetInventory(sc);
      const usedElsewhere = new Set();
      (appState.scenarios || []).forEach(other => {
        if (!other || String(other.id) === key) return;
        const oInv = collectScenarioAssetInventory(other);
        oInv.imgHashes.forEach(h => usedElsewhere.add('img:' + h));
        oInv.cloudAssets.forEach(ca => usedElsewhere.add('sha:' + ca.sha256));
        oInv.idbRefs.forEach(r => usedElsewhere.add('idb:' + r));
      });

      let released = 0, skippedNoCloud = 0;
      for (const h of inv.imgHashes) {
        if (usedElsewhere.has('img:' + h)) continue;
        const inCloud = !!(refToSha['@img:' + h] && refToSha['@img:' + h].fullSha) || !!(window.cloudFetchImage && localStorage.getItem('discord_forum_tool_owner'));
        if (!inCloud) { skippedNoCloud++; continue; }
        if (typeof window.releaseLocalImageHash === 'function' && await window.releaseLocalImageHash(h)) released++;
      }

      for (const ref of inv.idbRefs) {
        if (usedElsewhere.has('idb:' + ref)) continue;
        const hit = refToSha[ref];
        if (!hit || !hit.fullSha) { skippedNoCloud++; continue; }
        const idbKey = idbStoreKeyForAssetRef(ref);
        if (typeof idbDel === 'function') {
          try { await idbDel('assets', idbKey); released++; } catch (_) {}
          localCloudAssetSet.delete('idb:' + idbKey);
        }
      }

      for (const ca of inv.cloudAssets) {
        if (usedElsewhere.has('sha:' + ca.sha256)) continue;
        if (await deleteLocalCloudCacheBytes(ca.sha256)) released++;
      }

      if (released > 0) {
        if (typeof saveState === 'function') saveState(false, { skipCloud: true });
        if (typeof renderDBView === 'function') renderDBView();
        window.dispatchEvent(new CustomEvent('cloud-cache-changed', { detail: { scenarioId: key } }));
      }
      if (!o.silent && typeof toast === 'function') {
        if (released > 0) toast(`💨 「${sc.title || 'シナリオ'}」のこの端末の一時データを ${released}件 削除しました（クラウドには残ります）`);
        else if (skippedNoCloud > 0) toast('⚠️ クラウドにまだ保存されていない素材があるため、安全のため削除をスキップしました');
        else toast('ℹ️ この端末に削除できる一時データはありませんでした');
      }
      return { released, skippedNoCloud };
    }

    async function releaseAllUnpinnedLocalCache() {
      const cs = getSettings();
      if (cs.folderSyncEnabled && IS_ELECTRON && !localCloudAssetSet.size) {
        if (typeof toast === 'function') toast('ℹ️ PC内の同期フォルダから直接読み込んでいるため、一括削除の対象はありません');
        return { released: 0 };
      }
      const unpinned = (appState.scenarios || []).filter(sc => sc && sc.id && !isScenarioPinned(sc.id));
      const ok = typeof appConfirm === 'function'
        ? await appConfirm(
            `📌 「常時保持」にしたシナリオ以外のデータ（${unpinned.length}件）について、この端末に一時保存されているPDF・画像・音声を整理して空き容量を増やします。\n\n※ クラウド上や指定した同期フォルダ内の元データは一切削除されません。\n※ 一覧表示用の表紙画像はそのまま残ります。`,
            { title: '💨 この端末の一時データを整理', okText: '整理して空き容量を確保', cancelText: 'キャンセル' }
          )
        : true;
      if (!ok) return { canceled: true };

      let totalReleased = 0;
      for (const sc of unpinned) {
        const res = await releaseScenarioLocalCache(sc.id, { silent: true });
        totalReleased += res.released || 0;
      }
      if (typeof renderDBView === 'function') renderDBView();
      renderSettingsUI();
      if (typeof toast === 'function') {
        toast(totalReleased > 0
          ? `💨 「常時保持」にしたシナリオ以外の一時データを合計 ${totalReleased}件 整理しました（クラウドの元データは保護されています）`
          : 'ℹ️ 整理できる一時データはありませんでした');
      }
      return { released: totalReleased };
    }

    // ---- 🧹 クラウドの未使用・対象外ファイル整理 ----
    async function collectAllReferencedCloudShas(fullStateArg) {
      const used = new Set();
      const cs = getSettings();
      const fullState = fullStateArg || await buildFullExportState();
      const { candidates } = collectSyncCandidates(cs, null, fullState);
      const imgMode = getImageCompressMode(cs);
      for (const item of candidates) {
        const fp = await computeAssetFingerprint(item, item.isThumb ? 'none' : imgMode, cs);
        if (fp && fp.sha256) used.add(fp.sha256.toLowerCase());
      }
      (fullState.scenarios || []).forEach(sc => {
        if (!sc || !sc.id) return;
        // 表紙・ホバー画像のサムネイルSHAは全シナリオ常に保護
        const thumbSrcs = [sc.imageUrl, ...(Array.isArray(sc.hoverImages) ? sc.hoverImages : [])].filter(Boolean);
        thumbSrcs.forEach(u => {
          const r = refToSha[u];
          if (r && r.thumbSha) used.add(String(r.thumbSha).toLowerCase());
        });
        if (!isScenarioAssetsEligible(sc, cs)) return;
        const inv = collectScenarioAssetInventory(sc);
        inv.imgHashes.forEach(h => {
          const r = refToSha['@img:' + h];
          if (r && r.fullSha) used.add(r.fullSha.toLowerCase());
          if (r && r.thumbSha) used.add(r.thumbSha.toLowerCase());
        });
        inv.idbRefs.forEach(ref => {
          const r = refToSha[ref];
          if (r && r.fullSha) used.add(r.fullSha.toLowerCase());
        });
        inv.cloudAssets.forEach(ca => { if (ca.sha256) used.add(ca.sha256.toLowerCase()); });
        const list = scenarioAssets[String(sc.id)];
        if (Array.isArray(list)) list.forEach(x => { if (x && x.sha256) used.add(String(x.sha256).toLowerCase()); });
      });
      const walkCommon = node => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(walkCommon); return; }
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (typeof v === 'string') {
            if (isCloudAssetRef(v)) {
              const p = parseCloudAssetRef(v);
              if (p) used.add(p.sha256.toLowerCase());
            } else if (refToSha[v] && refToSha[v].fullSha) {
              used.add(refToSha[v].fullSha.toLowerCase());
            }
          } else if (v && typeof v === 'object') walkCommon(v);
        }
      };
      walkCommon(appState.unlinkedCcfRooms);
      walkCommon(appState.imageAssets);
      walkCommon(appState.ccfCutinPackages);
      if (appState.botAvatarData && refToSha[appState.botAvatarData] && refToSha[appState.botAvatarData].fullSha) {
        used.add(refToSha[appState.botAvatarData].fullSha.toLowerCase());
      }
      cloudUploadQueue.forEach(q => {
        if (q && q.sha256) used.add(String(q.sha256).toLowerCase());
        if (q && Array.isArray(q.items)) {
          q.items.forEach(it => { if (it && it.sha256) used.add(String(it.sha256).toLowerCase()); });
        }
      });
      return used;
    }

    async function cleanupUnusedCloudAssets() {
      const csNow = getSettings();
      if (!isFileDirectOpen() && csNow.syncGDriveAssets !== false && (currentAuthUser || gdriveEmail) && (!isTokenUsable() || gdriveNeedsReauth)) {
        await ensureValidGDriveToken({ interactive: true, skipSilent: true, force: true });
      }
      const targets = await getActiveTargets(true);
      if (!targets.gdrive && !targets.folder) {
        if (typeof toast === 'function') toast('⚠️ Googleドライブまたは同期フォルダに接続してから実行してください');
        return;
      }
      if (typeof toast === 'function') toast('🔍 クラウド上の未使用・対象外パックおよび旧単体ファイルをスキャンしています…');
      await pullManifestAndMeta({ silent: true });
      const fullState = await buildFullExportState();
      const cs = getSettings();
      const referenced = await collectAllReferencedCloudShas(fullState);

      const thumbShas = new Set();
      const shaOwnerPack = new Map(); // sha256 -> packName ('thumbs_pack.zip' | 'common_library.zip' | 'scenario_<id>.zip')
      Object.entries(remoteManifest).forEach(([sha, m]) => {
        if (!m) return;
        const s = sha.toLowerCase();
        if (m.isThumb) {
          thumbShas.add(s);
          shaOwnerPack.set(s, 'thumbs_pack.zip');
        } else if (m.scenarioId) {
          shaOwnerPack.set(s, getPackFileName(m.scenarioId === '_common' || m.scenarioId === '_settings' ? 'common' : 'scenario', m.scenarioId));
        }
      });
      Object.values(refToSha).forEach(r => {
        if (!r) return;
        if (r.thumbSha) {
          const ts = String(r.thumbSha).toLowerCase();
          thumbShas.add(ts);
          shaOwnerPack.set(ts, 'thumbs_pack.zip');
        }
        if (r.fullSha && r.scenarioId) {
          const fsKey = String(r.fullSha).toLowerCase();
          if (!shaOwnerPack.has(fsKey)) {
            shaOwnerPack.set(fsKey, getPackFileName(r.scenarioId === '_common' || r.scenarioId === '_settings' ? 'common' : 'scenario', r.scenarioId));
          }
        }
      });
      Object.entries(scenarioAssets).forEach(([sid, list]) => {
        if (!Array.isArray(list)) return;
        const pName = getPackFileName('scenario', sid);
        list.forEach(x => {
          if (!x || !x.sha256) return;
          const s = String(x.sha256).toLowerCase();
          if (x.isThumb) {
            thumbShas.add(s);
            shaOwnerPack.set(s, 'thumbs_pack.zip');
          } else if (!shaOwnerPack.has(s)) {
            shaOwnerPack.set(s, pName);
          }
        });
      });

      const liveScenarioPackNames = new Set();
      const eligibleScenarioPackNames = new Set();
      const packNameToScenario = new Map();
      (fullState.scenarios || []).forEach(s => {
        if (!s || !s.id) return;
        const pn = getPackFileName('scenario', s.id);
        liveScenarioPackNames.add(pn);
        packNameToScenario.set(pn, { id: String(s.id), title: s.title || String(s.id) });
        if (isScenarioAssetsEligible(s, cs)) {
          eligibleScenarioPackNames.add(pn);
        }
      });

      const gdriveDeleteList = [];
      const folderDeleteList = [];

      const classifyLooseSha = (sha, hasThumbsPack, assetNamesSet) => {
        if (!referenced.has(sha)) return 'unused';
        if (thumbShas.has(sha) && hasThumbsPack) return 'legacy_migrated';
        const ownerPack = shaOwnerPack.get(sha);
        if (ownerPack === 'thumbs_pack.zip' && hasThumbsPack) return 'legacy_migrated';
        if (ownerPack && assetNamesSet.has(ownerPack)) return 'legacy_migrated';
        return '';
      };

      const classifyScenarioPack = name => {
        if (!/^scenario_.+\.zip$/i.test(name)) return '';
        if (!liveScenarioPackNames.has(name)) return 'unused_pack';
        if (cs.uploadScope !== 'all' && !eligibleScenarioPackNames.has(name)) return 'out_of_scope_pack';
        return '';
      };

      if (targets.gdrive) {
        const fIds = await ensureDriveFolders();
        gdriveAssetSet = await listDriveFolderFiles(fIds.assets);
        gdriveMetaSet = await listDriveFolderFiles(fIds.meta);
        const hasThumbsPackG = gdriveMetaSet.has('thumbs_pack.zip');
        const gAssetNames = new Set(gdriveAssetSet.keys());
        for (const [name, f] of gdriveAssetSet) {
          const lower = name.toLowerCase();
          if (/^[0-9a-f]{64}$/.test(lower)) {
            const reason = classifyLooseSha(lower, hasThumbsPackG, gAssetNames);
            if (reason) {
              gdriveDeleteList.push({ key: name, sha: lower, name, id: f.id, size: Number(f.size) || 0, meta: remoteManifest[lower] || null, reason });
            }
          } else {
            const packReason = classifyScenarioPack(name);
            if (packReason) {
              const scInfo = packNameToScenario.get(name) || null;
              gdriveDeleteList.push({
                key: name,
                sha: '',
                name,
                id: f.id,
                size: Number(f.size) || 0,
                scenarioId: scInfo ? scInfo.id : '',
                meta: { name: scInfo ? `${scInfo.title} (${name})` : name },
                reason: packReason
              });
            }
          }
        }
      }
      if (targets.folder) {
        const files = await listFolderSyncFiles(targets.folder, 'assets');
        folderMetaSet = await listFolderSyncMeta(targets.folder);
        const hasThumbsPackF = folderMetaSet.has('thumbs_pack.zip');
        const fAssetNames = new Set(files.map(f => f.name));
        for (const f of files) {
          const fname = String(f.name || '');
          const lower = fname.toLowerCase();
          if (/^[0-9a-f]{64}$/.test(lower)) {
            const reason = classifyLooseSha(lower, hasThumbsPackF, fAssetNames);
            if (reason) {
              folderDeleteList.push({ key: fname, sha: lower, name: fname, size: Number(f.size) || 0, meta: remoteManifest[lower] || null, reason });
            }
          } else {
            const packReason = classifyScenarioPack(fname);
            if (packReason) {
              const scInfo = packNameToScenario.get(fname) || null;
              folderDeleteList.push({
                key: fname,
                sha: '',
                name: fname,
                size: Number(f.size) || 0,
                scenarioId: scInfo ? scInfo.id : '',
                meta: { name: scInfo ? `${scInfo.title} (${fname})` : fname },
                reason: packReason
              });
            }
          }
        }
      }

      const uniqueItems = new Map();
      [...gdriveDeleteList, ...folderDeleteList].forEach(x => {
        const uk = x.sha || x.name;
        if (!uniqueItems.has(uk)) uniqueItems.set(uk, x);
      });
      if (!uniqueItems.size) {
        if (typeof toast === 'function') toast('✨ クラウド上に未使用ファイル・範囲外パック・旧単体ファイルはありませんでした');
        return;
      }

      let totalBytes = 0;
      let unusedCount = 0, unusedBytes = 0;
      let legacyCount = 0, legacyBytes = 0;
      let unusedPackCount = 0, unusedPackBytes = 0;
      let outOfScopePackCount = 0, outOfScopePackBytes = 0;
      uniqueItems.forEach(x => {
        totalBytes += x.size;
        if (x.reason === 'legacy_migrated') { legacyCount++; legacyBytes += x.size; }
        else if (x.reason === 'unused_pack') { unusedPackCount++; unusedPackBytes += x.size; }
        else if (x.reason === 'out_of_scope_pack') { outOfScopePackCount++; outOfScopePackBytes += x.size; }
        else { unusedCount++; unusedBytes += x.size; }
      });

      const fmtMB = b => (b / (1024 * 1024)).toFixed(2);
      const mbStr = fmtMB(totalBytes);
      const samples = [...uniqueItems.values()]
        .sort((a, b) => (b.size || 0) - (a.size || 0))
        .slice(0, 8)
        .map(x => {
          const label = x.reason === 'legacy_migrated'
            ? '[旧単体ファイル] '
            : (x.reason === 'unused_pack'
              ? '[削除済シナリオZIP] '
              : (x.reason === 'out_of_scope_pack' ? '[未準備・範囲外ZIP] ' : '[未使用] '));
          const szTxt = x.size >= 1024 * 1024 ? ` (${fmtMB(x.size)} MB)` : (x.size > 0 ? ` (${Math.max(1, Math.round(x.size / 1024))} KB)` : '');
          return '・' + label + ((x.meta && x.meta.name) || x.name.slice(0, 24)) + szTxt;
        }).join('\n');

      const summaryLines = [];
      if (outOfScopePackCount > 0) summaryLines.push(`・現在の範囲外（未準備シナリオ）のZIPパック：${outOfScopePackCount} 件（約 ${fmtMB(outOfScopePackBytes)} MB）`);
      if (unusedPackCount > 0) summaryLines.push(`・削除済みシナリオのZIPパック：${unusedPackCount} 件（約 ${fmtMB(unusedPackBytes)} MB）`);
      if (legacyCount > 0) summaryLines.push(`・ZIPパック移行済みの旧単体ファイル（64桁ハッシュ）：${legacyCount} 件（約 ${fmtMB(legacyBytes)} MB）`);
      if (unusedCount > 0) summaryLines.push(`・どこからも使われていない旧単体ファイル：${unusedCount} 件（約 ${fmtMB(unusedBytes)} MB）`);

      const safetyNote = outOfScopePackCount > 0
        ? '※ ローカルPC内の元ファイル・シナリオ本文・ブロック・秘匿HO・表紙サムネイルは一切消えません。必要になったシナリオは部屋作成または「☁️ クラウド保管」ONでいつでも再同期されます。'
        : '※ ローカルPC内の元ファイルやシナリオ本文・表紙サムネイルは一切消えません。';

      const confirmCleanupChoice = await new Promise(resolve => {
        const ov = document.createElement('div');
        ov.className = 'app-dialog-overlay';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        const hasGdriveDel = gdriveDeleteList.length > 0;
        ov.innerHTML = `
          <div class="app-dialog" style="width:min(580px, 94vw); max-height:88vh; overflow-y:auto;">
            <div class="app-dialog-title">🧹 クラウド上の未使用・対象外データを整理</div>
            <div class="cloud-sub-note" style="margin-bottom:8px;">クラウド上の整理対象データが見つかりました。</div>
            <div class="storage-compact-opts" style="margin-bottom:10px;">
              ${summaryLines.map(l => `<div style="margin-bottom:3px;">${escapeHTML(l)}</div>`).join('')}
              <div style="margin-top:6px; font-weight:700;">・合計：${uniqueItems.size} 件（約 ${escapeHTML(mbStr)} MB 削減見込み）</div>
            </div>
            <div style="font-size:0.78rem; font-weight:700; margin-bottom:4px;">【容量が大きい対象例】</div>
            <pre class="gdrive-cleanup-samples">${escapeHTML(samples)}${uniqueItems.size > 8 ? `\n…ほか ${uniqueItems.size - 8} 件` : ''}</pre>
            <div class="cloud-sub-note" style="margin:8px 0 10px;">${escapeHTML(safetyNote)}</div>
            ${hasGdriveDel ? `
              <div class="storage-compact-opts" style="margin-bottom:10px;">
                <label class="cloud-chk-row">
                  <input type="checkbox" data-cln-perm="1">
                  <span><b>Googleドライブから完全に削除して即座に空き容量を増やす（ゴミ箱を経由しない）</b><br><small class="cloud-sub-note">OFF（既定・安全）：Googleドライブのゴミ箱へ移動します（Googleドライブのゴミ箱を空にすると即座に使用容量が減ります）。<br>ON：DELETE APIで完全削除し、ゴミ箱に残さず即座にドライブ容量を空けます（復元不可）。</small></span>
                </label>
              </div>
            ` : ''}
            <div class="app-dialog-actions">
              <button type="button" class="app-dialog-btn" data-cln-cancel="1">キャンセル</button>
              <button type="button" class="app-dialog-btn danger" data-cln-ok="1">${uniqueItems.size}件（約${escapeHTML(mbStr)}MB）を整理する</button>
            </div>
          </div>
        `;
        const finish = val => { ov.remove(); resolve(val); };
        ov.addEventListener('click', e => {
          if (e.target === ov || e.target.closest('[data-cln-cancel]')) return finish({ ok: false });
          if (e.target.closest('[data-cln-ok]')) {
            const permEl = ov.querySelector('[data-cln-perm]');
            return finish({ ok: true, permanentDelete: !!(permEl && permEl.checked) });
          }
        });
        document.body.appendChild(ov);
      });
      if (!confirmCleanupChoice || !confirmCleanupChoice.ok) return { canceled: true };
      const usePermanentDelete = !!confirmCleanupChoice.permanentDelete;

      let deletedCount = 0;
      let permanentDeletedCount = 0;
      let trashedCount = 0;
      const DRIVE_TRASH_CONCURRENCY = 8;
      for (let i = 0; i < gdriveDeleteList.length; i += DRIVE_TRASH_CONCURRENCY) {
        const chunk = gdriveDeleteList.slice(i, i + DRIVE_TRASH_CONCURRENCY);
        await Promise.all(chunk.map(async item => {
          try {
            if (usePermanentDelete) {
              const dr = await deleteDriveFile(item.id, { fallbackToTrash: true });
              if (dr && dr.trashed) trashedCount++;
              else permanentDeletedCount++;
            } else {
              await trashDriveFile(item.id);
              trashedCount++;
            }
            if (gdriveAssetSet) gdriveAssetSet.delete(item.key);
            deletedCount++;
          } catch (e) { console.warn('[CloudSync] delete/trash drive item failed:', item.name, e); }
        }));
      }
      for (const item of folderDeleteList) {
        try {
          if (await deleteFolderSyncFile(targets.folder, ['assets', item.name])) {
            if (folderAssetSet) folderAssetSet.delete(item.key);
            deletedCount++;
          }
        } catch (e) { console.warn('[CloudSync] delete folder item failed:', item.name, e); }
      }

      uniqueItems.forEach(item => {
        if (item.reason === 'unused' && item.sha) {
          delete remoteManifest[item.sha];
        } else if (item.reason === 'unused_pack' || item.reason === 'out_of_scope_pack') {
          for (const [pk, pm] of Object.entries(packManifest)) {
            if (pm && pm.packName === item.name) {
              delete packManifest[pk];
              extractedPackCache.delete(pk);
            }
          }
          if (item.reason === 'out_of_scope_pack' && item.scenarioId && Array.isArray(scenarioAssets[item.scenarioId])) {
            const thumbsOnly = scenarioAssets[item.scenarioId].filter(ent => ent && ent.isThumb);
            if (thumbsOnly.length) scenarioAssets[item.scenarioId] = thumbsOnly;
            else delete scenarioAssets[item.scenarioId];
          }
        }
      });
      manifestDirty = true;
      await purgeUploadQueue();
      await syncMetadataToTargets(targets, computeCommonAssetUsage(fullState));
      if (typeof toast === 'function') {
        if (usePermanentDelete && trashedCount === 0 && permanentDeletedCount > 0) {
          toast(`🧹 クラウド上の不要データ ${uniqueItems.size}件（約 ${mbStr} MB）を完全削除してドライブ容量を解放しました`);
        } else if (trashedCount > 0) {
          toast(`🧹 クラウド上の不要データ ${uniqueItems.size}件（約 ${mbStr} MB）をゴミ箱へ移動しました。Googleドライブのゴミ箱を空にすると即座に使用容量が減ります`);
        } else {
          toast(`🧹 クラウド上の不要データ ${uniqueItems.size}件（約 ${mbStr} MB）を整理しました`);
        }
      }
      return { ok: true, deletedCount, permanentDeletedCount, trashedCount, freedBytes: totalBytes };
    }

    // ---- 📊 ローカル（_TRPG_Data）容量診断・一括圧縮スリム化モーダル ----
    function _collectLocalStorageContext() {
      const scenarios = (typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) ? appState.scenarios : [];
      const liveScenarioIds = [];
      const keepProjectKeys = [];
      const pinnedCloudShas = new Set();

      scenarios.forEach(sc => {
        if (!sc || sc.id == null) return;
        const sid = String(sc.id);
        liveScenarioIds.push(sid);
        keepProjectKeys.push(sid);
        if (Array.isArray(sc.ccfRooms)) {
          sc.ccfRooms.forEach(r => { if (r && r.id) keepProjectKeys.push(String(r.id)); });
        }
        const pinned = !!(sc.pinnedOffline || isScenarioPinned(sid));
        if (pinned) {
          const list = scenarioAssets[sid];
          if (Array.isArray(list)) {
            list.forEach(ent => { if (ent && ent.sha256) pinnedCloudShas.add(String(ent.sha256).toLowerCase()); });
          }
          const inv = collectScenarioAssetInventory(sc);
          inv.cloudAssets.forEach(ca => { if (ca && ca.sha256) pinnedCloudShas.add(String(ca.sha256).toLowerCase()); });
          inv.imgHashes.forEach(h => {
            const r = refToSha['@img:' + h];
            if (r && r.fullSha) pinnedCloudShas.add(String(r.fullSha).toLowerCase());
          });
        }
      });
      if (typeof appState !== 'undefined' && Array.isArray(appState.unlinkedCcfRooms)) {
        appState.unlinkedCcfRooms.forEach(r => { if (r && r.id) keepProjectKeys.push(String(r.id)); });
      }
      if (typeof appState !== 'undefined' && Array.isArray(appState.imageAssets)) {
        appState.imageAssets.forEach(a => {
          if (!a || !a.cloudAlwaysCarry) return;
          const src = a.dataUrl || a.ref || a.path || '';
          const hit = src ? refToSha[src] : null;
          if (hit && hit.fullSha) pinnedCloudShas.add(String(hit.fullSha).toLowerCase());
        });
      }
      cloudUploadQueue.forEach(q => {
        if (q && Array.isArray(q.items)) {
          q.items.forEach(it => { if (it && it.sha256) pinnedCloudShas.add(String(it.sha256).toLowerCase()); });
        }
      });
      return {
        liveScenarioIds,
        keepProjectKeys,
        pinnedCloudShas: [...pinnedCloudShas]
      };
    }

    async function openLocalStorageCompactModal() {
      const ipc = getElectronIpc();
      if (!IS_ELECTRON || !ipc) {
        if (typeof toast === 'function') toast('ℹ️ ローカルフォルダ（_TRPG_Data）の容量診断・一括圧縮はPCアプリ（Electron版）で利用できます');
        return;
      }
      const fmtSize = b => {
        const n = Number(b) || 0;
        if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
        if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
        if (n >= 1024) return `${Math.round(n / 1024)} KB`;
        return `${n} B`;
      };

      const ov = document.createElement('div');
      ov.className = 'app-dialog-overlay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.innerHTML = `
        <div class="app-dialog storage-compact-dialog" style="width:min(620px, 95vw); max-height:88vh; overflow-y:auto;">
          <div class="app-dialog-title">📊 ローカルデータ（_TRPG_Data）の容量診断・一括スリム化</div>
          <div class="storage-compact-body">
            <div class="cloud-sub-note" style="padding:18px 0; text-align:center;">🔍 _TRPG_Data 内の容量を集計しています…</div>
          </div>
          <div class="app-dialog-actions">
            <button type="button" class="app-dialog-btn" data-ls-close="1">閉じる</button>
          </div>
        </div>
      `;
      const close = () => ov.remove();
      document.body.appendChild(ov);

      const renderStats = (st, resultMsg) => {
        const body = ov.querySelector('.storage-compact-body');
        if (!body) return;
        if (!st || !st.ok) {
          body.innerHTML = `<div class="cloud-sub-note" style="color:var(--dc-red);">❌ 容量の集計に失敗しました：${escapeHTML((st && st.message) || '不明なエラー')}</div>`;
          return;
        }
        const bk = st.backups || {};
        const sc = st.scenarios || {};
        const cp = st.ccfoliaProjects || {};
        const cc = st.cloudCache || {};
        const lg = st.legacyMigration || {};
        const ot = st.other || {};

        body.innerHTML = `
          ${resultMsg ? `<div class="storage-compact-banner">${escapeHTML(resultMsg)}</div>` : ''}
          <div class="storage-compact-summary">
            <div><span class="storage-compact-label">現在の合計容量</span><strong class="storage-compact-total">${escapeHTML(fmtSize(st.totalBytes))}</strong></div>
            <div><span class="storage-compact-label">スリム化による削減見込み</span><strong class="storage-compact-reclaim">約 ${escapeHTML(fmtSize(st.estimatedReclaimableBytes))}</strong></div>
          </div>
          <div class="storage-stats-list">
            <div class="storage-stats-row">
              <div><b>📦 ローカル3世代バックアップ</b><div class="cloud-sub-note">圧縮済み(.json.gz): ${bk.gzCount || 0}件 (${escapeHTML(fmtSize(bk.gzBytes))}) ／ 旧非圧縮(.json): ${bk.legacyCount || 0}件 (${escapeHTML(fmtSize(bk.legacyBytes))})</div></div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(bk.totalBytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div><b>📖 シナリオ個別詳細（scenarios/）</b><div class="cloud-sub-note">未圧縮(.json): ${sc.uncompressedCount || 0}件 (${escapeHTML(fmtSize(sc.uncompressedBytes))}) ／ GZIP済(.json.gz): ${sc.compressedCount || 0}件 (${escapeHTML(fmtSize(sc.compressedBytes))})</div></div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(sc.totalBytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div><b>🎲 ココフォリア部屋JSON（ccfolia/projects/）</b><div class="cloud-sub-note">全 ${cp.totalCount || 0}件 ／ うち孤立ファイル: ${cp.orphanCount || 0}件 (${escapeHTML(fmtSize(cp.orphanBytes))})</div></div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(cp.totalBytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div><b>☁️ クラウドキャッシュ（cloud_cache/）</b><div class="cloud-sub-note">全 ${cc.totalCount || 0}件 ／ 未ピン留め解放可能: ${cc.releasableCount || 0}件 (${escapeHTML(fmtSize(cc.releasableBytes))})</div></div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(cc.totalBytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div><b>🕰️ 旧移行残骸（autosave_state / backup_before_split_v2）</b><div class="cloud-sub-note">${lg.totalCount ? (lg.safeToDelete ? `2層移行完了済み・安全に削除可能（${lg.totalCount}件）` : '移行完了未確認のため削除対象外') : '残骸はありません'}</div></div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(lg.totalBytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div><b>🗂️ インデックス・その他データ（削除対象外）</b><div class="cloud-sub-note">index_state.json (${escapeHTML(fmtSize(ot.indexStateBytes))})・画像・ローカル資料など</div></div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(ot.totalBytes))}</span>
            </div>
          </div>

          <div class="storage-compact-opts">
            <div style="font-weight:700; margin-bottom:6px;">実行するスリム化項目（元シナリオデータ・秘匿HO・部屋データは1バイトも欠損しません）</div>
            <label class="cloud-chk-row"><input type="checkbox" data-ls-opt="compactScenarios" checked><span>未圧縮のシナリオ詳細（.json）をGZIP形式（.json.gz）へ一括圧縮する</span></label>
            <label class="cloud-chk-row"><input type="checkbox" data-ls-opt="refreshGzBackup" checked><span>ローカル3世代バックアップをGZIP圧縮（docTexts除外）へ更新し、旧非圧縮バックアップを削除する</span></label>
            <label class="cloud-chk-row"><input type="checkbox" data-ls-opt="cleanLegacyMigration"${lg.safeToDelete ? ' checked' : ' disabled'}><span>移行済みの旧ファイル（autosave_state.json / backup_before_split_v2.json）を削除する</span></label>
            <label class="cloud-chk-row"><input type="checkbox" data-ls-opt="cleanOrphanProjects" checked><span>削除済みシナリオに紐づく孤立した部屋JSON（ccfolia/projects/）を削除する</span></label>
            <label class="cloud-chk-row"><input type="checkbox" data-ls-opt="cleanUnpinnedCloudCache" checked><span>未ピン留めシナリオの一時クラウドキャッシュ（cloud_cache/）を整理する</span></label>
          </div>
          <div class="storage-compact-run-bar">
            <button type="button" class="btn btn-sm" data-ls-act="run-compact">🗜️ 一括圧縮・スリム化を実行</button>
            <button type="button" class="btn btn-secondary btn-sm" data-ls-act="refresh">🔄 再計測</button>
          </div>
        `;
      };

      const loadStats = async (resultMsg) => {
        const ctx = _collectLocalStorageContext();
        const st = await ipc.invoke('taku:get-local-storage-stats', ctx);
        renderStats(st, resultMsg || '');
      };

      ov.addEventListener('click', async e => {
        if (e.target === ov || e.target.closest('[data-ls-close]')) return close();
        const actBtn = e.target.closest('[data-ls-act]');
        if (!actBtn) return;
        const act = actBtn.dataset.lsAct;
        if (act === 'refresh') {
          actBtn.disabled = true;
          await loadStats('');
          return;
        }
        if (act === 'run-compact') {
          const getOpt = k => {
            const el = ov.querySelector(`[data-ls-opt="${k}"]`);
            return !!(el && !el.disabled && el.checked);
          };
          const optCompactSc = getOpt('compactScenarios');
          const optRefreshBk = getOpt('refreshGzBackup');
          const optCleanLeg = getOpt('cleanLegacyMigration');
          const optCleanOrphan = getOpt('cleanOrphanProjects');
          const optCleanCache = getOpt('cleanUnpinnedCloudCache');
          if (!optCompactSc && !optRefreshBk && !optCleanLeg && !optCleanOrphan && !optCleanCache) {
            if (typeof toast === 'function') toast('⚠️ 実行する項目を1つ以上選択してください');
            return;
          }
          actBtn.disabled = true;
          actBtn.textContent = '🗜️ 圧縮・スリム化を実行中…';
          try {
            if (optRefreshBk) {
              await rotateDiskBackups(true);
            }
            const ctx = _collectLocalStorageContext();
            const res = await ipc.invoke('taku:compact-local-storage', {
              ...ctx,
              compactScenarios: optCompactSc,
              cleanLegacyBackups: optRefreshBk,
              cleanLegacyMigration: optCleanLeg,
              cleanOrphanProjects: optCleanOrphan,
              cleanUnpinnedCloudCache: optCleanCache
            });
            await loadLocalCacheInventory();
            if (!res || !res.ok) {
              if (typeof toast === 'function') toast('❌ スリム化に失敗しました: ' + ((res && res.message) || ''));
              await loadStats('');
              return;
            }
            const msg = `✅ スリム化完了：${fmtSize(res.beforeTotalBytes)} → ${fmtSize(res.afterTotalBytes)}（${fmtSize(res.freedBytes)} 削減 ／ 詳細圧縮 ${res.compactedScenariosCount}件・旧残骸 ${res.deletedLegacyCount}件・旧BK ${res.deletedBackupCount}件・孤立部屋 ${res.deletedOrphanProjectsCount}件・キャッシュ ${res.deletedCloudCacheCount}件）`;
            renderStats(res.statsAfter, msg);
            if (typeof toast === 'function') toast(`✅ ローカル容量を ${fmtSize(res.freedBytes)} 削減しました（現在 ${fmtSize(res.afterTotalBytes)}）`);
          } catch (err) {
            console.error('[LocalCompact] error:', err);
            if (typeof toast === 'function') toast('❌ スリム化中にエラーが発生しました: ' + (err && err.message || err));
            await loadStats('');
          }
        }
      });

      await loadStats('');
    }

    // ---- 📊 Googleドライブ（卓倉庫_クラウド同期）容量内訳診断・スリム化モーダル ----
    async function openGDriveStorageDiagModal() {
      const csInit = getSettings();
      if (!isFileDirectOpen() && csInit.syncGDriveAssets !== false && (currentAuthUser || gdriveEmail) && (!isTokenUsable() || gdriveNeedsReauth)) {
        const tokRes = await ensureValidGDriveToken({ interactive: true, skipSilent: true, force: true });
        if (!tokRes || !tokRes.ok || !isTokenUsable()) {
          if (typeof toast === 'function') toast('❌ Googleドライブ認証に失敗しました。ログイン状態を確認してください');
          return;
        }
      }
      const targetsInit = await getActiveTargets(true);
      if (!targetsInit.gdrive) {
        if (typeof toast === 'function') toast('⚠️ Googleドライブ連携を有効にし、Googleアカウントでログインしてから実行してください');
        return;
      }

      const fmtSize = b => {
        const n = Number(b) || 0;
        if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
        if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
        if (n >= 1024) return `${Math.round(n / 1024)} KB`;
        return `${n} B`;
      };

      const ov = document.createElement('div');
      ov.className = 'app-dialog-overlay';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.innerHTML = `
        <div class="app-dialog gdrive-diag-dialog" style="width:min(700px, 95vw); max-height:90vh; overflow-y:auto;">
          <div class="app-dialog-title">📊 Googleドライブ（卓倉庫_クラウド同期）の容量内訳・スリム化</div>
          <div class="gdrive-diag-body">
            <div class="cloud-sub-note" style="padding:18px 0; text-align:center;">🔍 Googleドライブ（meta / backups / assets / exports）の容量を実測集計しています…</div>
          </div>
          <div class="app-dialog-actions">
            <button type="button" class="app-dialog-btn" data-gd-close="1">閉じる</button>
          </div>
        </div>
      `;
      const close = () => ov.remove();
      document.body.appendChild(ov);

      let lastDiagData = null;

      const fetchAndAnalyze = async () => {
        const fIds = await ensureDriveFolders(false);
        const [metaMap, backupsMap, assetsMap, exportsMap, fullState] = await Promise.all([
          listDriveFolderFiles(fIds.meta),
          listDriveFolderFiles(fIds.backups),
          listDriveFolderFiles(fIds.assets),
          listDriveFolderFiles(fIds.exports),
          buildFullExportState()
        ]);
        gdriveMetaSet = metaMap;
        gdriveAssetSet = assetsMap;

        const cs = getSettings();
        const packNameToSc = new Map();
        const eligiblePackNames = new Set();
        (fullState.scenarios || []).forEach(sc => {
          if (!sc || !sc.id) return;
          const pn = getPackFileName('scenario', sc.id);
          packNameToSc.set(pn, sc);
          if (isScenarioAssetsEligible(sc, cs)) eligiblePackNames.add(pn);
        });

        const sumMap = m => {
          let bytes = 0, count = 0;
          for (const f of m.values()) { bytes += Number(f && f.size) || 0; count++; }
          return { bytes, count };
        };

        const metaStats = sumMap(metaMap);
        const backupsStats = sumMap(backupsMap);
        const exportsStats = sumMap(exportsMap);

        let zipBytes = 0, zipCount = 0;
        let looseBytes = 0, looseCount = 0;
        let inScopeBytes = 0, inScopeCount = 0;
        let outOfScopeBytes = 0, outOfScopeCount = 0;
        let deletedScBytes = 0, deletedScCount = 0;
        let commonPackBytes = 0, commonPackCount = 0;
        const scenarioPacks = [];

        for (const [name, f] of assetsMap.entries()) {
          const sz = Number(f && f.size) || 0;
          if (/\.zip$/i.test(name)) {
            zipBytes += sz;
            zipCount++;
            if (/^scenario_.+\.zip$/i.test(name)) {
              const sc = packNameToSc.get(name) || null;
              let status = 'deleted';
              if (sc) {
                status = (cs.uploadScope === 'all' || eligiblePackNames.has(name)) ? 'in_scope' : 'out_of_scope';
              }
              if (status === 'in_scope') { inScopeBytes += sz; inScopeCount++; }
              else if (status === 'out_of_scope') { outOfScopeBytes += sz; outOfScopeCount++; }
              else { deletedScBytes += sz; deletedScCount++; }
              scenarioPacks.push({
                id: f.id,
                name,
                size: sz,
                modifiedTime: f.modifiedTime || '',
                scenarioId: sc ? String(sc.id) : String((f.appProperties && f.appProperties.scenarioId) || ''),
                title: sc ? (sc.title || name) : name,
                status
              });
            } else {
              commonPackBytes += sz;
              commonPackCount++;
            }
          } else {
            looseBytes += sz;
            looseCount++;
          }
        }

        scenarioPacks.sort((a, b) => b.size - a.size);
        const totalBytes = metaStats.bytes + backupsStats.bytes + zipBytes + looseBytes + exportsStats.bytes;
        const reclaimableBytes = outOfScopeBytes + deletedScBytes + looseBytes;

        return {
          totalBytes,
          reclaimableBytes,
          meta: metaStats,
          backups: backupsStats,
          exports: exportsStats,
          assetsZip: { bytes: zipBytes, count: zipCount, inScopeBytes, inScopeCount, outOfScopeBytes, outOfScopeCount, deletedScBytes, deletedScCount, commonPackBytes, commonPackCount },
          assetsLoose: { bytes: looseBytes, count: looseCount },
          topPacks: scenarioPacks.slice(0, 15),
          totalScenarioPackCount: scenarioPacks.length,
          cs
        };
      };

      const renderDiag = (d, bannerMsg) => {
        const body = ov.querySelector('.gdrive-diag-body');
        if (!body) return;
        const scopeLabel = d.cs.uploadScope === 'all' ? '全シナリオ対象' : '容量節約（部屋作成済・指定のみ）';
        const imgProf = getImageCompressProfile(getImageCompressMode(d.cs));
        const topHtml = d.topPacks.length
          ? d.topPacks.map((p, i) => {
              const badgeHtml = p.status === 'in_scope'
                ? '<span class="gdrive-scope-badge in-scope">✅ 対象範囲内</span>'
                : (p.status === 'out_of_scope'
                  ? '<span class="gdrive-scope-badge out-of-scope">⚠️ 対象外（未準備）</span>'
                  : '<span class="gdrive-scope-badge deleted">🗑️ 削除済みシナリオ</span>');
              return `
                <div class="gdrive-top-row">
                  <div class="gdrive-top-rank">#${i + 1}</div>
                  <div class="gdrive-top-info">
                    <div class="gdrive-top-title" title="${escapeHTML(p.title)} (${escapeHTML(p.name)})">${escapeHTML(p.title)}</div>
                    <div class="gdrive-top-meta">${badgeHtml} <span class="cloud-sub-note">${escapeHTML(p.name)}</span></div>
                  </div>
                  <div class="gdrive-top-right">
                    <span class="storage-stats-size">${escapeHTML(fmtSize(p.size))}</span>
                    <button type="button" class="btn btn-secondary btn-xs btn-danger" data-gd-del-id="${escapeHTML(p.id)}" data-gd-del-name="${escapeHTML(p.name)}" data-gd-del-scid="${escapeHTML(p.scenarioId)}" data-gd-del-title="${escapeHTML(p.title)}">🗑️ ドライブから削除</button>
                  </div>
                </div>
              `;
            }).join('')
          : '<div class="cloud-sub-note" style="padding:10px 0;">assets/ 内にシナリオZIPパックはありません。</div>';

        body.innerHTML = `
          ${bannerMsg ? `<div class="storage-compact-banner">${escapeHTML(bannerMsg)}</div>` : ''}
          <div class="storage-compact-summary">
            <div><span class="storage-compact-label">卓倉庫_クラウド同期 合計容量</span><strong class="storage-compact-total">${escapeHTML(fmtSize(d.totalBytes))}</strong></div>
            <div><span class="storage-compact-label">整理で今すぐ削減見込み（対象外・削除済・旧単体）</span><strong class="storage-compact-reclaim">約 ${escapeHTML(fmtSize(d.reclaimableBytes))}</strong></div>
          </div>

          <div class="storage-stats-list">
            <div class="storage-stats-row">
              <div>
                <b>📦 assets/ シナリオ＆共通ZIPパック</b>
                <div class="cloud-sub-note">計 ${d.assetsZip.count}件（範囲内: ${d.assetsZip.inScopeCount}件 ${escapeHTML(fmtSize(d.assetsZip.inScopeBytes))} ／ 対象外: ${d.assetsZip.outOfScopeCount}件 ${escapeHTML(fmtSize(d.assetsZip.outOfScopeBytes))} ／ 削除済: ${d.assetsZip.deletedScCount}件 ${escapeHTML(fmtSize(d.assetsZip.deletedScBytes))}${d.assetsZip.commonPackCount ? ` ／ 共通: ${escapeHTML(fmtSize(d.assetsZip.commonPackBytes))}` : ''}）</div>
              </div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(d.assetsZip.bytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div>
                <b>🧩 assets/ 旧単体ファイル（64桁ハッシュ等）</b>
                <div class="cloud-sub-note">${d.assetsLoose.count ? `${d.assetsLoose.count}件（ZIP移行後の旧ファイルや未使用ファイル）` : '旧単体ファイルはありません'}</div>
              </div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(d.assetsLoose.bytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div>
                <b>⏪ backups/（3世代クラウドバックアップ）</b>
                <div class="cloud-sub-note">${d.backups.count}件</div>
              </div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(d.backups.bytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div>
                <b>🗂️ meta/（状態メタ・マニフェスト・表紙サムネパック）</b>
                <div class="cloud-sub-note">${d.meta.count}件</div>
              </div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(d.meta.bytes))}</span>
            </div>
            <div class="storage-stats-row">
              <div>
                <b>📤 exports/（直接書き出しZIP・進行資料）</b>
                <div class="cloud-sub-note">${d.exports.count}件</div>
              </div>
              <span class="storage-stats-size">${escapeHTML(fmtSize(d.exports.bytes))}</span>
            </div>
          </div>

          <div class="gdrive-top-section">
            <div class="gdrive-top-head">
              <b>🏆 容量が大きいシナリオZIPパック TOP ${Math.min(15, d.topPacks.length)}（全 ${d.totalScenarioPackCount}件）</b>
              <span class="cloud-sub-note">現在範囲：${escapeHTML(scopeLabel)}</span>
            </div>
            <div class="cloud-sub-note" style="margin-bottom:8px;">※ ここでの削除は Googleドライブ上のZIPパックのみを削除します。ローカルPCの元データ・シナリオ本文・ブロック・秘匿HO・表紙サムネイルは一切消えません。</div>
            <div class="gdrive-top-list">${topHtml}</div>
          </div>

          <div class="storage-compact-opts" style="margin-top:10px;">
            <div class="cloud-sub-note">現在の圧縮・除外設定：<b>${escapeHTML(imgProf.label)}</b> ／ PDF本体除外: <b>${d.cs.excludePdfFromCloudPack ? 'ON' : 'OFF'}</b> ／ 音声除外: <b>${d.cs.excludeAudioFromCloudPack ? 'ON' : 'OFF'}</b> ／ サイズ上限除外: <b>${Number(d.cs.excludeLargePdfOverMB) > 0 ? Number(d.cs.excludeLargePdfOverMB) + 'MB超' : '制限なし'}</b></div>
          </div>

          <div class="storage-compact-run-bar">
            <button type="button" class="btn btn-sm" data-gd-act="cleanup-unused">🧹 対象外・未使用を一括整理</button>
            <button type="button" class="btn btn-secondary btn-sm" data-gd-act="recompress">🗜️ 最新設定で全対象パックをクリーン再圧縮</button>
            <button type="button" class="btn btn-secondary btn-sm" data-gd-act="refresh">🔄 再計測</button>
          </div>
        `;
      };

      const loadDiag = async (bannerMsg) => {
        const body = ov.querySelector('.gdrive-diag-body');
        if (body && !lastDiagData) {
          body.innerHTML = '<div class="cloud-sub-note" style="padding:18px 0; text-align:center;">🔍 Googleドライブ（meta / backups / assets / exports）の容量を実測集計しています…</div>';
        }
        try {
          lastDiagData = await fetchAndAnalyze();
          renderDiag(lastDiagData, bannerMsg || '');
        } catch (err) {
          if (err && err.name === 'DriveAuthError') {
            const refRes = await ensureValidGDriveToken({ interactive: true, skipSilent: true, force: true });
            if (refRes && refRes.ok) {
              lastDiagData = await fetchAndAnalyze();
              renderDiag(lastDiagData, bannerMsg || '');
              return;
            }
          }
          console.error('[CloudSync] openGDriveStorageDiagModal error:', err);
          if (body) {
            body.innerHTML = `<div class="cloud-sub-note" style="color:var(--dc-red); padding:12px 0;">❌ Googleドライブの容量集計に失敗しました：${escapeHTML((err && err.message) || String(err))}</div>`;
          }
        }
      };

      ov.addEventListener('click', async e => {
        if (e.target === ov || e.target.closest('[data-gd-close]')) return close();

        const delBtn = e.target.closest('[data-gd-del-id]');
        if (delBtn) {
          const fid = delBtn.dataset.gdDelId;
          const fname = delBtn.dataset.gdDelName || '';
          const scId = delBtn.dataset.gdDelScid || '';
          const title = delBtn.dataset.gdDelTitle || fname;
          const choice = typeof appChoice === 'function'
            ? await appChoice(
                `「${title}」（${fname}）をGoogleドライブから削除しますか？\n\n※ ローカルPC内の元データ・シナリオ本文・ブロック・秘匿HO・表紙サムネイルは一切消えません。`,
                [
                  { label: '🗑️ 完全削除（即座にドライブ容量を空ける）', value: 'permanent', kind: 'danger' },
                  { label: '🚮 ゴミ箱へ移動（安全）', value: 'trash', kind: 'primary' },
                  { label: 'キャンセル', value: null }
                ],
                { title: 'Googleドライブのシナリオパック削除' }
              )
            : (await appConfirm(`「${title}」をGoogleドライブから削除しますか？（ローカルPCの元データは一切消えません）`, { okText: '削除', danger: true }) ? 'trash' : null);
          if (!choice) return;
          delBtn.disabled = true;
          delBtn.textContent = '削除中…';
          try {
            let wasTrashed = false;
            if (choice === 'permanent') {
              const dr = await deleteDriveFile(fid, { fallbackToTrash: true });
              wasTrashed = !!(dr && dr.trashed);
            } else {
              await trashDriveFile(fid);
              wasTrashed = true;
            }
            if (gdriveAssetSet) gdriveAssetSet.delete(fname);
            for (const [pk, pm] of Object.entries(packManifest)) {
              if (pm && pm.packName === fname) {
                delete packManifest[pk];
                extractedPackCache.delete(pk);
              }
            }
            if (scId && Array.isArray(scenarioAssets[scId])) {
              const thumbsOnly = scenarioAssets[scId].filter(ent => ent && ent.isThumb);
              if (thumbsOnly.length) scenarioAssets[scId] = thumbsOnly;
              else delete scenarioAssets[scId];
            }
            cloudUploadQueue = cloudUploadQueue.filter(q => !(q && q.packName === fname));
            await savePersistedQueue();
            manifestDirty = true;
            const curTargets = await getActiveTargets(false);
            if (curTargets.gdrive || curTargets.folder) {
              await syncMetadataToTargets(curTargets, computeCommonAssetUsage(), { reuseMetaSet: true });
            } else {
              await saveManifestCache();
            }
            const msg = wasTrashed
              ? `✅ 「${title}」をGoogleドライブのゴミ箱へ移動しました（ゴミ箱を空にすると即座に使用容量が減ります）`
              : `✅ 「${title}」をGoogleドライブから完全削除しました（ローカルPCのデータは無傷です）`;
            if (typeof toast === 'function') toast(msg);
            await loadDiag(msg);
          } catch (delErr) {
            console.error('[CloudSync] individual drive pack delete failed:', delErr);
            if (typeof toast === 'function') toast('❌ 削除に失敗しました: ' + (delErr && delErr.message || delErr));
            delBtn.disabled = false;
            delBtn.textContent = '🗑️ ドライブから削除';
          }
          return;
        }

        const actBtn = e.target.closest('[data-gd-act]');
        if (!actBtn) return;
        const act = actBtn.dataset.gdAct;
        if (act === 'refresh') {
          actBtn.disabled = true;
          await loadDiag('');
        } else if (act === 'cleanup-unused') {
          actBtn.disabled = true;
          try {
            const res = await cleanupUnusedCloudAssets();
            await loadDiag(res && res.ok ? '✅ 未使用・対象外データの一括整理が完了しました（最新容量を再計測済み）' : '');
          } finally {
            actBtn.disabled = false;
          }
        } else if (act === 'recompress') {
          actBtn.disabled = true;
          try {
            const res = await recompressCloudPacks();
            await loadDiag(res && res.ok ? '✅ クリーン再圧縮が完了しました（最新容量を再計測済み）' : '');
          } finally {
            actBtn.disabled = false;
          }
        }
      });

      await loadDiag('');
    }

    // ---- 🗜️ クラウド既存パックの再圧縮・最適化 ----
    async function recompressCloudPacks() {
      if (manualSyncRunning) {
        if (typeof toast === 'function') toast('ℹ️ すでにクラウド同期が実行中です。完了後にもう一度お試しください');
        return;
      }
      const cs = getSettings();
      if (!isFileDirectOpen() && cs.syncGDriveAssets !== false && (currentAuthUser || gdriveEmail) && (!isTokenUsable() || gdriveNeedsReauth)) {
        const tokRes = await ensureValidGDriveToken({ interactive: true, skipSilent: true, force: true });
        if (!tokRes || !tokRes.ok || !isTokenUsable()) {
          if (typeof toast === 'function') toast('❌ Googleドライブ認証に失敗しました');
          return;
        }
      }
      const targets = await getActiveTargets(true);
      if (!targets.gdrive && !targets.folder) {
        if (typeof toast === 'function') toast('⚠️ Googleドライブまたは同期フォルダに接続してから実行してください');
        return;
      }
      const imgProf = getImageCompressProfile(getImageCompressMode(cs));
      const scopePolicy = cs.uploadScope === 'all' ? '全シナリオ（丸ごとバックアップ）' : '部屋作成済み・常時保持/クラウド保管ONのみ（容量節約）';
      const zipPolicy = cs.excludeRawDistributionZip !== false ? '除外する（推奨）' : '含める';
      const pdfOnlyPolicy = cs.excludePdfFromCloudPack ? '除外する（抽出済み本文のみ同期）' : '含める';
      const audioOnlyPolicy = cs.excludeAudioFromCloudPack ? '除外する' : '含める';
      const pdfLimitPolicy = Number(cs.excludeLargePdfOverMB) > 0 ? `${Number(cs.excludeLargePdfOverMB)}MB超のPDF/音声を除外` : '制限なし';

      const ok = typeof appConfirm === 'function'
        ? await appConfirm(
            `現在の設定で、クラウド上の対象シナリオ・共通ライブラリの素材パックを再圧縮・クリーン差し替えします。\n\n` +
            `【適用される設定】\n` +
            `・画像圧縮モード：${imgProf.label}\n` +
            `・アップロード範囲：${scopePolicy}\n` +
            `・頒布元の巨大ZIP（.zip）：${zipPolicy}\n` +
            `・PDF本体：${pdfOnlyPolicy}\n` +
            `・音声・BGM：${audioOnlyPolicy}\n` +
            `・サイズ上限による除外：${pdfLimitPolicy}\n\n` +
            `※ Googleドライブは旧履歴（リビジョン）による容量残存を防ぐため、新ZIPを作成後に旧ZIPを完全削除する「クリーン差し替え」を実行します。\n` +
            `※ ローカルPC内の元画像・PDF・ZIPファイルは一切変更されません。\n` +
            `※ 範囲外の古いパックも整理したい場合は、完了後に「🧹 クラウド上の未使用データを整理」も実行してください。\n\n` +
            `クリーン再圧縮・最適化を開始しますか？`,
            { title: '🗜️ クラウド上の既存データをクリーン再圧縮・最適化', okText: 'クリーン再圧縮を実行', cancelText: 'キャンセル' }
          )
        : true;
      if (!ok) return;

      manualSyncRunning = true;
      updateHeaderBadges();
      try {
        if (typeof toast === 'function') toast('🗜️ クラウド上の素材パックを最新設定でクリーン再圧縮しています…');
        await pullManifestAndMeta({ silent: true });

        // 変更前のサイズを集計
        const prevSizeByPack = new Map();
        if (targets.gdrive) {
          const fIds = await ensureDriveFolders();
          gdriveAssetSet = await listDriveFolderFiles(fIds.assets);
          for (const [name, f] of gdriveAssetSet) {
            if (/\.zip$/i.test(name)) prevSizeByPack.set(name, Number(f.size) || 0);
          }
        }
        if (targets.folder) {
          const fList = await listFolderSyncFiles(targets.folder, 'assets');
          fList.forEach(f => {
            if (f && /\.zip$/i.test(f.name) && !prevSizeByPack.has(f.name)) {
              prevSizeByPack.set(f.name, Number(f.size) || 0);
            }
          });
        }

        const res = await prepareAndEnqueueSync({
          interactive: true,
          manual: true,
          forceVerify: false,
          forceRescan: true,
          forceRepack: true,
          cleanReplace: true,
          skipAutoDrain: true,
          skipFinalMetaSync: true,
          reason: 'recompress_cloud_packs'
        });

        const queuedPacks = cloudUploadQueue.filter(q => q && q.packType !== 'thumbs').map(q => ({ packKey: q.packKey, packName: q.packName }));
        let beforeBytes = 0;
        queuedPacks.forEach(p => {
          beforeBytes += prevSizeByPack.get(p.packName) || Number(packManifest[p.packKey] && packManifest[p.packKey].totalSize) || 0;
        });

        if (cloudUploadQueue.length > 0) {
          await drainQueue(null, { interactive: true, manual: true, priority: true, cleanReplace: true, skipFinalMetaSync: true });
        }
        const finalTargets = await getActiveTargets(true);
        if (finalTargets.gdrive || finalTargets.folder) {
          await syncMetadataToTargets(finalTargets, computeCommonAssetUsage(), {
            forceBackup: false,
            allowNoOpSkip: false,
            hadUploads: queuedPacks.length > 0,
            reuseMetaSet: true
          });
        }

        let afterBytes = 0;
        queuedPacks.forEach(p => {
          afterBytes += Number(packManifest[p.packKey] && packManifest[p.packKey].totalSize) || 0;
        });
        const fmtMB = b => (b / (1024 * 1024)).toFixed(1);
        if (queuedPacks.length > 0) {
          const diff = beforeBytes - afterBytes;
          const diffText = diff > 0 ? `（約 ${fmtMB(diff)} MB 削減）` : '';
          if (typeof toast === 'function') {
            toast(`✅ クラウドパック ${queuedPacks.length}件のクリーン再圧縮・最適化が完了しました（約 ${fmtMB(beforeBytes)} MB → ${fmtMB(afterBytes)} MB${diffText}）`);
          }
        } else {
          if (typeof toast === 'function') toast('✅ 対象となるクラウドパックはすべて最新設定で最適化済みです');
        }
        return { ok: true, count: queuedPacks.length, beforeBytes, afterBytes };
      } catch (e) {
        console.error('[CloudSync] recompressCloudPacks error:', e);
        if (typeof toast === 'function') toast('❌ クラウド再圧縮中にエラーが発生しました: ' + (e && e.message || e));
      } finally {
        manualSyncRunning = false;
        updateHeaderBadges();
        renderSettingsUI();
        notifySyncIdleIfReady();
      }
    }

    // ---- ⏪ クラウド3世代バックアップ一覧・復元モーダル ----
    async function listCloudBackups() {
      const targets = await getActiveTargets(true);
      if (!targets.gdrive && !targets.folder) return { targets, items: [] };
      const items = [];
      const genLabels = { '1': '最新のバックアップ', '2': '1つ前のバックアップ', '3': '2つ前のバックアップ' };

      const collectFrom = async (sourceLabel, sourceKind, readIndexFn, listFilesFn, readFileFn) => {
        const filesMap = await listFilesFn();
        const idx = await readIndexFn();
        for (const g of ['1', '2', '3']) {
          const fname = `backup_${g}.json.gz`;
          const fInfo = filesMap.get(fname);
          if (!fInfo) continue;
          const meta = (idx && idx.gens && idx.gens[g]) || {};
          let savedAt = Number(meta.savedAt) || (fInfo.appProperties && Number(fInfo.appProperties.savedAt)) || (fInfo.modifiedTime ? Date.parse(fInfo.modifiedTime) : 0) || Number(fInfo.mtime) || 0;
          let scenarioCount = meta.scenarioCount != null ? Number(meta.scenarioCount) : (fInfo.appProperties && fInfo.appProperties.scenarioCount != null ? Number(fInfo.appProperties.scenarioCount) : null);
          let roomCount = meta.roomCount != null ? Number(meta.roomCount) : (fInfo.appProperties && fInfo.appProperties.roomCount != null ? Number(fInfo.appProperties.roomCount) : null);
          items.push({
            gen: Number(g),
            genLabel: genLabels[g],
            fname,
            sourceKind,
            sourceLabel,
            fileId: fInfo.id || '',
            size: Number(fInfo.size) || Number(meta.size) || 0,
            savedAt,
            scenarioCount,
            roomCount,
            readBytes: () => readFileFn(fname, fInfo.id)
          });
        }
      };

      if (targets.gdrive) {
        const fIds = await ensureDriveFolders();
        const bFiles = await listDriveFolderFiles(fIds.backups);
        await collectFrom(
          'Googleドライブ',
          'gdrive',
          async () => {
            const f = bFiles.get('backups_index.json');
            if (!f) return null;
            try { return JSON.parse(new TextDecoder().decode(await downloadDriveFile(f.id))); } catch (_) { return null; }
          },
          async () => bFiles,
          async (_name, fid) => await downloadDriveFile(fid)
        );
      }
      if (targets.folder) {
        const files = await listFolderSyncFiles(targets.folder, 'backups');
        const map = new Map(files.map(f => [f.name, f]));
        await collectFrom(
          '指定した同期フォルダ',
          'folder',
          async () => {
            const u8 = await readFolderSyncFile(targets.folder, ['backups', 'backups_index.json']);
            if (!u8) return null;
            try { return JSON.parse(new TextDecoder().decode(u8)); } catch (_) { return null; }
          },
          async () => map,
          async name => await readFolderSyncFile(targets.folder, ['backups', name])
        );
      }
      return { targets, items };
    }

    async function openCloudBackupRestoreModal() {
      try {
        if (typeof toast === 'function') toast('⏪ クラウドのバックアップ一覧を取得中…');
        const { targets, items } = await listCloudBackups();
        if (!targets.gdrive && !targets.folder) {
          if (typeof toast === 'function') toast('⚠️ Googleドライブまたは同期フォルダに接続してから実行してください');
          return;
        }
        const ov = document.createElement('div');
        ov.className = 'app-dialog-overlay';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        const fmtDt = ts => ts ? fmtConflictDate(ts) : '日時不明';
        const rowsHtml = items.length
          ? items.map((it, idx) => `
              <div class="cloud-backup-row">
                <div class="cloud-backup-info">
                  <b>${escapeHTML(it.genLabel)} <span class="cloud-backup-src">${escapeHTML(it.sourceLabel)}</span></b>
                  <div class="cloud-sub-note">保存日時: ${escapeHTML(fmtDt(it.savedAt))} ／ シナリオ: ${it.scenarioCount != null ? it.scenarioCount + '件' : '詳細読込時確認'}${it.roomCount != null ? ` ／ 部屋: ${it.roomCount}件` : ''} (${Math.max(1, Math.round(it.size / 1024))} KB)</div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-bk-idx="${idx}">⏪ このバックアップを復元</button>
              </div>
            `).join('')
          : '<div class="cloud-sub-note" style="padding:12px 0;">まだクラウドバックアップが作成されていません（「🔄 今すぐ同期」を実行すると作成されます）。</div>';
        ov.innerHTML = `
          <div class="app-dialog" style="width:min(560px, 94vw); max-height:86vh; overflow-y:auto;">
            <div class="app-dialog-title">⏪ バックアップから以前の状態に復元</div>
            <div class="cloud-sub-note" style="margin-bottom:10px;">復元を実行すると、現在のデータがその時点の内容で置き換わります（現在のデータは念のため端末内にバックアップとして残ります）。</div>
            <div class="cloud-backup-list">${rowsHtml}</div>
            <div class="app-dialog-actions">
              <button type="button" class="app-dialog-btn" data-bk-close="1">閉じる</button>
            </div>
          </div>
        `;
        const close = () => ov.remove();
        ov.addEventListener('click', async e => {
          if (e.target === ov || e.target.closest('[data-bk-close]')) return close();
          const btn = e.target.closest('[data-bk-idx]');
          if (!btn) return;
          const item = items[Number(btn.dataset.bkIdx)];
          if (!item) return;
          btn.disabled = true;
          btn.textContent = '読込中…';
          try {
            const bytes = await item.readBytes();
            if (!bytes) throw new Error('バックアップファイルを読み込めませんでした');
            const jsonStr = await window.CloudCodec.gzipDecompressText(bytes);
            const snap = JSON.parse(jsonStr);
            if (!snap || !snap.state) throw new Error('バックアップの形式が正しくありません');
            const scN = Array.isArray(snap.state.scenarios) ? snap.state.scenarios.length : 0;
            const ok = typeof appConfirm === 'function'
              ? await appConfirm(
                  `${item.genLabel}（${item.sourceLabel}）\n保存日時: ${fmtDt(snap.savedAt || item.savedAt)}\nシナリオ数: ${scN} 件\n\nこのバックアップのデータで現在の状態を復元しますか？`,
                  { title: 'バックアップ復元の最終確認', okText: '復元を実行する', cancelText: 'キャンセル', danger: true }
                )
              : true;
            if (!ok) { btn.disabled = false; btn.textContent = '⏪ このバックアップを復元'; return; }
            if (typeof window.idbGetRaw === 'function' && typeof window.idbSetRaw === 'function') {
              const old = await window.idbGetRaw('state');
              if (old) await window.idbSetRaw('state_backup', old);
            }
            close();
            if (typeof window.applyMergedState === 'function') {
              await window.applyMergedState(snap.state, { fromCloud: false });
            }
            if (typeof window.cloudSyncNow === 'function' && currentAuthUser) {
              void window.cloudSyncNow();
            }
            if (typeof toast === 'function') toast(`✅ ${item.genLabel}（シナリオ ${scN}件）から復元しました`);
          } catch (err) {
            console.error('[CloudSync] restore backup error:', err);
            if (typeof toast === 'function') toast('❌ 復元に失敗しました: ' + (err.message || err));
            btn.disabled = false;
            btn.textContent = '⏪ このバックアップを復元';
          }
        });
        document.body.appendChild(ov);
      } catch (e) {
        console.error('[CloudSync] listCloudBackups error:', e);
        if (typeof toast === 'function') toast('❌ バックアップ一覧の取得に失敗しました: ' + (e.message || e));
      }
    }

    // ---- 📤 ルームZIP / GM進行用資料のクラウド exports/ 直接保存 ----
    async function uploadExportFile(fileName, bytesOrBlob, mime) {
      const targets = await getActiveTargets(true);
      if (!targets.gdrive && !targets.folder) {
        if (typeof toast === 'function') toast('⚠️ クラウド保存先（Googleアカウントでログイン または 同期フォルダの指定）が設定されていません');
        return { ok: false, destinations: [] };
      }
      let u8;
      if (bytesOrBlob instanceof Uint8Array) u8 = bytesOrBlob;
      else if (bytesOrBlob instanceof ArrayBuffer) u8 = new Uint8Array(bytesOrBlob);
      else if (typeof Blob !== 'undefined' && bytesOrBlob instanceof Blob) u8 = new Uint8Array(await bytesOrBlob.arrayBuffer());
      else if (typeof bytesOrBlob === 'string') u8 = new TextEncoder().encode(bytesOrBlob);
      else u8 = new Uint8Array(bytesOrBlob || []);

      const safeFile = String(fileName || 'export.bin').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
      const contentType = mime || (window.WebBridge ? WebBridge.mimeFromName(safeFile) : 'application/octet-stream');
      const destinations = [];

      if (targets.gdrive) {
        const fIds = await ensureDriveFolders();
        const exFiles = await listDriveFolderFiles(fIds.exports);
        const cur = exFiles.get(safeFile);
        await uploadDriveResumable(fIds.exports, safeFile, u8, contentType, cur ? cur.id : null);
        destinations.push('Googleドライブ (卓倉庫_クラウド同期/exports/)');
      }
      if (targets.folder) {
        await writeFolderSyncFile(targets.folder, ['exports', safeFile], u8);
        destinations.push(`同期フォルダ (${targets.folder.kind === 'electron' ? path.join(targets.folder.dir, 'exports') : 'exports/'})`);
      }
      return { ok: destinations.length > 0, fileName: safeFile, destinations };
    }

    // ---- 設定UI（「☁️ データ保存・同期設定」）描画 & バインド ----
    function buildCloudSettingsHtml() {
      const cs = getSettings();
      const folderLabel = IS_ELECTRON
        ? (cs.localSyncPath ? cs.localSyncPath : '未指定（フォルダを選ぶと自動で同期・バックアップされます）')
        : (cs.webDirName ? `📂 ${cs.webDirName}` : '未指定（対応ブラウザでPC内のフォルダを選択できます）');
      const hasAccount = !!(currentAuthUser || gdriveEmail);
      const accountLabel = currentAuthUser
        ? (currentAuthUser.email || currentAuthUser.displayName || 'ログイン中')
        : (gdriveEmail || '未ログイン');
      const gStatus = !hasAccount
        ? '未ログイン（上のボタンからGoogleログインすると自動で連携されます）'
        : (isTokenUsable() && !gdriveNeedsReauth
            ? '✅ Googleドライブ接続済み（専用フォルダ：卓倉庫_クラウド同期）'
            : '🔄 次回同期時に自動でGoogleドライブへ接続します（「🔄 今すぐ同期」で今すぐ実行）');
      const scenarios = (typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) ? appState.scenarios : [];
      const commonAssets = (typeof appState !== 'undefined' && Array.isArray(appState.imageAssets)) ? appState.imageAssets : [];
      const usageMap = computeCommonAssetUsage();
      const scopeGroup = 'cloudUploadScope_' + Math.random().toString(36).slice(2, 6);

      return `
        <div class="cloud-settings-panel">
          <div class="cloud-mode-box cloud-account-card">
            <div class="cloud-mode-head">
              <span>👤 同期アカウントの状態</span>
              <span class="cloud-base-badge${hasAccount ? '' : ' is-off'}">${hasAccount ? '✅ ログイン中' : '未ログイン'}</span>
            </div>
            <div class="cloud-sub-note">${hasAccount
              ? `現在のアカウント：<b>${escapeHTML(accountLabel)}</b>（別PCやスマホとデータを自動で引き継げます）`
              : 'ログインしなくてもご利用いただけます。別の端末とデータを引き継ぎたい場合はログインしてください。'}</div>
            <div class="cloud-folder-bar">
              ${hasAccount
                ? `<button type="button" class="btn btn-secondary btn-sm" data-cloud-act="sync-now">🔄 今すぐ同期</button>
                   <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="open-auth">🔄 アカウント切替・ログイン画面</button>
                   <button type="button" class="btn btn-secondary btn-sm btn-danger" data-cloud-act="logout">ログアウト</button>`
                : `<button type="button" class="btn btn-sm" data-cloud-act="open-auth">🔑 ログイン / 新規登録を開く</button>`}
            </div>
          </div>

          <div class="cloud-mode-box">
            <div class="cloud-mode-head">
              <span>💻 この端末への自動保存</span>
              <span class="cloud-base-badge">常時有効</span>
            </div>
            <div class="cloud-sub-note">${IS_ELECTRON
              ? '作成したデータや登録素材は、このPC内に自動で保存されます。クラウド連携を使わない場合でもそのまま快適にご利用いただけます。'
              : '作成したデータや登録素材は、お使いのブラウザ内に自動で保存されます。別の端末とデータを引き継ぎたい場合は、下のクラウド同期をご利用ください。'}</div>
          </div>

          <div class="cloud-mode-box">
            <div class="cloud-mode-head"><span>☁️ アカウント同期・Googleドライブ連携（別PC・スマホとの引き継ぎ）</span></div>
            <div class="cloud-sub-note">ログインするだけで、自宅PC・外出先PC・スマホ間でデータを自動で引き継げます。</div>
            <label class="cloud-chk-row">
              <input type="checkbox" data-cloud-cfg="syncFirestoreText"${cs.syncFirestoreText !== false ? ' checked' : ''}>
              <span><b>シナリオ情報・メモ・ココフォリアの部屋構成を同期する</b><br><small class="cloud-sub-note">タイトル、あらすじ、タグ、進行テキスト、NPC、シーン配置などの軽量データを同期します。</small></span>
            </label>
            <label class="cloud-chk-row">
              <input type="checkbox" data-cloud-cfg="syncGDriveAssets"${cs.syncGDriveAssets !== false ? ' checked' : ''}>
              <span><b>シナリオのPDF・立ち絵・背景・使用BGMのファイル本体もGoogleドライブで同期する</b><br><small class="cloud-sub-note">Googleアカウントでログインすると、ご自身のGoogleドライブ内に専用フォルダ（卓倉庫_クラウド同期）を作成し、PDFや画像ファイルも別端末へ自動で引き継ぎます。</small></span>
            </label>
            <div class="cloud-folder-bar">
              <span class="cloud-sub-note">${escapeHTML(gStatus)}</span>
            </div>
          </div>

          <div class="cloud-mode-box">
            <div class="cloud-mode-head"><span>📁 PC内のクラウドフォルダで共有（OneDrive / Dropbox / iCloud 等）</span></div>
            <div class="cloud-sub-note">PCにインストールされているOneDriveやDropbox、PC版Googleドライブ等のフォルダを指定して、データをバックアップ・共有できます。</div>
            <div class="cloud-folder-bar">
              <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="pick-folder">📂 同期するフォルダを選択する</button>
              ${(cs.folderSyncEnabled && (cs.localSyncPath || cs.webDirName)) ? '<button type="button" class="btn btn-secondary btn-xs btn-danger" data-cloud-act="clear-folder">✕ 解除</button>' : ''}
            </div>
            <div class="cloud-folder-path" title="${escapeHTML(folderLabel)}">${escapeHTML(folderLabel)}</div>
            <div class="cloud-sub-note">※ シナリオデータと登録素材のみを安全に同期します。</div>
          </div>

          <div class="cloud-mode-box">
            <div class="cloud-mode-head"><span>📦 クラウドの容量節約・アップロード範囲</span></div>
            <div class="cloud-sub-note">同じ素材の重複保存を自動で防ぎ、画質を保ちつつドライブの使用容量を大幅に節約します。</div>
            ${(() => {
              const curImgMode = getImageCompressMode(cs);
              const curPdfLim = Number(cs.excludeLargePdfOverMB) > 0 ? Math.round(Number(cs.excludeLargePdfOverMB)) : 0;
              const pdfLimOptions = [
                { v: 5, l: '5MBを超えるPDF・音声を除外' },
                { v: 10, l: '10MBを超えるPDF・音声を除外' },
                { v: 20, l: '20MBを超えるPDF・音声を除外（既定）' },
                { v: 0, l: '制限なし（サイズ上限による除外を行わない）' }
              ];
              if (curPdfLim > 0 && !pdfLimOptions.some(o => o.v === curPdfLim)) {
                pdfLimOptions.splice(3, 0, { v: curPdfLim, l: `${curPdfLim}MBを超えるPDF・音声を除外` });
              }
              const eligSnap = computeEligibleScenarioSummarySync(cs);
              const eligTxt = eligSnap.pending > 0 ? `計測中… / ${eligSnap.total} 件` : `${eligSnap.eligible} / ${eligSnap.total} 件`;
              return `
                <div class="cloud-select-block">
                  <label class="cloud-select-label" for="cloudImgCompressModeSel">🖼️ 画像（立ち絵・背景など）のクラウド圧縮モード</label>
                  <select id="cloudImgCompressModeSel" class="form-select" data-cloud-cfg="imageCompressMode" style="width:100%;max-width:520px;">
                    <option value="high_orig"${curImgMode === 'high_orig' ? ' selected' : ''}>画質そのまま軽量化（おすすめ・原寸100%維持 / WebP品質92% / 透過維持）</option>
                    <option value="compact"${curImgMode === 'compact' ? ' selected' : ''}>超省容量（長辺1600px上限 / WebP品質82% / 透過維持）</option>
                    <option value="none"${curImgMode === 'none' ? ' selected' : ''}>無劣化オリジナル（一切変換せず元ファイルをそのまま保存）</option>
                  </select>
                  <div class="cloud-sub-note">「画質そのまま軽量化」は解像度を一切落とさず透過も完全維持したまま重いPNGを約1/4〜1/8に圧縮します（変換後の方が大きくなる場合は元バイナリをそのまま採用）。</div>
                </div>
                <label class="cloud-chk-row">
                  <input type="checkbox" data-cloud-cfg="excludeRawDistributionZip"${cs.excludeRawDistributionZip !== false ? ' checked' : ''}>
                  <span><b>頒布元の巨大ZIPファイル（.zip）はクラウドの素材パックに含めない</b><br><small class="cloud-sub-note">展開済み素材・部屋データのみ同期し、二重保存によるドライブ容量圧迫を防ぎます。</small></span>
                </label>
                <label class="cloud-chk-row">
                  <input type="checkbox" data-cloud-cfg="excludePdfFromCloudPack"${cs.excludePdfFromCloudPack ? ' checked' : ''}>
                  <span><b>PDF本体をクラウド素材パックから除外する</b><br><small class="cloud-sub-note">抽出済み本文テキストは引き続き同期・容量を大幅に削減（ローカルPCの元PDFはそのまま残ります）。</small></span>
                </label>
                <label class="cloud-chk-row">
                  <input type="checkbox" data-cloud-cfg="excludeAudioFromCloudPack"${cs.excludeAudioFromCloudPack ? ' checked' : ''}>
                  <span><b>音声・BGM（WAV/MP3等）をクラウド素材パックから除外する</b><br><small class="cloud-sub-note">容量の大きい音源ファイルを除外し、画像や部屋データのみ軽く同期します（ローカルPCの元音源はそのまま残ります）。</small></span>
                </label>
                <div class="cloud-select-block">
                  <label class="cloud-select-label" for="cloudExcludeLargePdfSel">📏 指定サイズ超のPDF・音声ファイルの自動除外</label>
                  <select id="cloudExcludeLargePdfSel" class="form-select" data-cloud-cfg="excludeLargePdfOverMB" style="width:100%;max-width:420px;">
                    ${pdfLimOptions.map(o => `<option value="${o.v}"${curPdfLim === o.v ? ' selected' : ''}>${escapeHTML(o.l)}</option>`).join('')}
                  </select>
                  <div class="cloud-sub-note">上の個別除外がOFFの場合でも、ここで選んだMBを超える巨大PDF/音声を自動除外します（ローカルPCの元ファイルと抽出済み本文は維持されます）。</div>
                </div>
                <div class="cloud-scope-summary-pill">
                  <span>📦 クラウド素材パック対象シナリオ：</span>
                  <strong id="cloudEligibleScopeCount">${escapeHTML(eligTxt)}</strong>
                  <span class="cloud-sub-note">${cs.uploadScope === 'all' ? '（全シナリオ対象）' : '（部屋作成済み・📌常時保持・☁️クラウド保管ONの合計）'}</span>
                </div>
              `;
            })()}
            <label class="cloud-radio-row">
              <input type="radio" name="${scopeGroup}" value="edited_only" data-cloud-cfg="uploadScope"${cs.uploadScope !== 'all' ? ' checked' : ''}>
              <span><b>部屋作成したシナリオ・指定シナリオの素材のみクラウドへ保存する（容量節約・おすすめ）</b><br><small class="cloud-sub-note">すべてのシナリオ情報・ブロック・秘匿HO・表紙サムネイルは常に同期しつつ、重いPDF・立ち絵・BGMは「ココフォリア部屋を実際に作成・編集済みのシナリオ」または「📌常時保持／☁️クラウド保管をONにしたシナリオ」だけをアップロードします。</small></span>
            </label>
            <label class="cloud-radio-row">
              <input type="radio" name="${scopeGroup}" value="all" data-cloud-cfg="uploadScope"${cs.uploadScope === 'all' ? ' checked' : ''}>
              <span><b>登録したすべてのシナリオのPDF・素材をクラウドへ保存する（丸ごとバックアップ）</b></span>
            </label>

            <div class="cloud-web-asset-sync-box" style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(128,128,128,0.2);">
              <div style="font-weight:bold;margin-bottom:4px;">🌐 登録素材画像のWeb同期範囲（Firebase軽量WebP）</div>
              <div class="cloud-sub-note" style="margin-bottom:6px;">自宅PCからNPC・背景・マップ等の登録素材画像を軽量WebP（長辺800px）化してFirebaseへ保存し、外出先やスマホから閲覧できるようにします。</div>
              <select class="form-select" data-cloud-cfg="webAssetSyncMode" style="width:100%;max-width:420px;margin-bottom:8px;">
                <option value="edited_only"${(!cs.webAssetSyncMode || cs.webAssetSyncMode === 'edited_only') ? ' selected' : ''}>編集・詳細を開いたシナリオのみ自動同期（おすすめ）</option>
                <option value="auto_all"${cs.webAssetSyncMode === 'auto_all' ? ' selected' : ''}>全シナリオをバックグラウンドで自動Web同期</option>
                <option value="manual"${cs.webAssetSyncMode === 'manual' ? ' selected' : ''}>手動ボタンのみ</option>
              </select>
              ${(() => {
                const validSc = scenarios.filter(s => s && s.id && String(s.id) !== '_default');
                const syncedCnt = validSc.filter(s => !!s.webAssetsSyncedAt).length;
                const q = getDailyWebImgQuota();
                return `<div class="cloud-sub-note" style="margin-bottom:8px;">Web同期済みシナリオ：<b>${syncedCnt} / ${validSc.length} 件</b>（本日送信：<b>${q.count.toLocaleString()} / ${q.limit.toLocaleString()} 枚</b>）${bgWebAssetSyncRunning ? ' <span style="color:#38bdf8;">🔄 バックグラウンド同期中…</span>' : ''}</div>`;
              })()}
              <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="batch-web-sync-assets"${bgWebAssetSyncRunning ? ' disabled' : ''}>☁️ 未同期シナリオの登録素材をまとめてWeb同期</button>
            </div>

            <details class="cloud-pin-details">
              <summary>📌 個別対象設定（この端末に常にダウンロード ／ マイライブラリ常時持ち歩き）</summary>
              <div class="cloud-pin-grid">
                <div class="cloud-pin-col">
                  <div class="cloud-pin-col-title">📖 シナリオ（📌この端末に常にダウンロード）</div>
                  ${scenarios.length ? scenarios.slice(0, 80).map(sc => `<label class="cloud-chk-row"><input type="checkbox" data-cloud-pin-sc="${escapeHTML(sc.id)}"${isScenarioPinned(sc.id) ? ' checked' : ''}><span>${escapeHTML(sc.title || '無題')}</span></label>`).join('') : '<span class="cloud-sub-note">シナリオがありません</span>'}
                </div>
                <div class="cloud-pin-col">
                  <div class="cloud-pin-col-title">🖼️ マイライブラリ（☁️常時持ち歩く）</div>
                  ${commonAssets.length ? commonAssets.slice(0, 80).map(a => {
                    const usedN = (usageMap.get(a.id) || new Set()).size;
                    return `<label class="cloud-chk-row"><input type="checkbox" data-cloud-pin-asset="${escapeHTML(a.id)}"${a.cloudAlwaysCarry ? ' checked' : ''}><span>${escapeHTML(a.name || '素材')}${usedN ? ` <small>(${usedN}作品で使用中)</small>` : ''}</span></label>`;
                  }).join('') : '<span class="cloud-sub-note">共通素材がありません</span>'}
                </div>
              </div>
            </details>
          </div>

          <div class="cloud-mode-box">
            <div class="cloud-mode-head"><span>🛠️ データの整理・バックアップからの復元</span></div>
            <div class="cloud-action-list">
              ${IS_ELECTRON ? `
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="local-storage-compact" title="_TRPG_Data内の容量内訳を確認し、シナリオ詳細のGZIP圧縮や旧移行残骸・非圧縮バックアップの一括スリム化を行います">📊 ローカル（_TRPG_Data）の容量を確認・一括圧縮スリム化</button>
                <div class="cloud-sub-note">バックアップ・シナリオ詳細・部屋JSON・クラウドキャッシュ・旧移行ファイルの内訳をMB単位で確認し、1クリックでGZIP圧縮＆不要残骸削除を実行します。</div>
              </div>` : ''}
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="gdrive-storage-diag" title="Googleドライブ内の卓倉庫_クラウド同期（meta/・backups/・assets/・exports/）の実測容量内訳と大容量シナリオパックTOP 15を確認し、個別削除・一括整理・クリーン再圧縮を行います">📊 Googleドライブ（卓倉庫_クラウド同期）の容量内訳を確認・スリム化</button>
                <div class="cloud-sub-note">Googleドライブ上のフォルダ別使用容量と容量が大きいシナリオZIPパック TOP 15 を実測集計し、個別削除・対象外一括整理・クリーン再圧縮を行えます（ローカルPCのデータは消えません）。</div>
              </div>
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="release-all-cache" title="クラウド上の元データは残したまま、この端末に一時保存されているPDFや画像を整理して動作を軽くします">💨 この端末の一時データを整理（空き容量を確保）</button>
                <div class="cloud-sub-note">クラウド上の元データは残したまま、この端末に一時保存されているPDFや画像を整理して動作を軽くします（「常時保持」にしたシナリオは消えません）。</div>
              </div>
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="cleanup-unused" title="削除済みシナリオ・範囲外の未準備シナリオのZIPパックや、ZIP移行後に残った旧単体ファイルを一括整理します">🧹 クラウド上の未使用データを整理</button>
                <div class="cloud-sub-note">削除済みシナリオや容量節約範囲外の未準備シナリオのZIPパック、ZIPパック移行後に残った assets/ 直下の旧単体ファイル（64桁ハッシュ）を検出して一括整理します（ゴミ箱移動／完全削除を選択可能・ローカルPCの元データは消えません）。</div>
              </div>
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="recompress-cloud-packs" title="現在の画像圧縮モード（画質そのままWebP等）やPDF・音声・ZIP除外設定でクラウド上の対象パックをクリーン差し替えし、旧リビジョン残存を防ぎつつドライブ容量を削減します">🗜️ クラウド上の既存データを最新設定で再圧縮・最適化</button>
                <div class="cloud-sub-note">現在の画像圧縮モード・PDF/音声/ZIP除外設定で対象パックを作り直し、新規作成＋旧ファイル完全削除の「クリーン差し替え」で旧履歴を残さずGoogleドライブ容量を削減します。</div>
              </div>
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="rebuild-highres-thumbs" title="ローカルの元画像から全シナリオの表紙・ホバーサムネイルを高画質（短辺640px保証・高精細補間WebP）で再生成し、一覧とクラウド同期を更新します">🖼️ シナリオ表紙サムネイルを高画質で再生成</button>
                <div class="cloud-sub-note">縦長トレーラーなどでぼやけた古いサムネイルを、端末内の元画像から高画質WebP（短辺640px保証）で作り直します。</div>
              </div>
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="reset-upload-queue" title="送信待ちになっている未送信の同期キューをすべてキャンセルして空にします">🧹 未送信の同期キューをリセット${cloudUploadQueue.length ? `（現在 ${cloudUploadQueue.length}件）` : ''}</button>
                <div class="cloud-sub-note">大量の送信待ち（同期中カウント）をキャンセルしたい場合、未送信のアップロードキューをワンクリックで空にします（端末内やクラウドの既存データは消えません）。</div>
              </div>
              <div class="cloud-action-item">
                <button type="button" class="btn btn-secondary btn-sm" data-cloud-act="restore-backup" title="クラウドに自動保存されている直近のバックアップから、誤って変更・削除する前の状態へ戻せます">⏪ バックアップから以前の状態に復元する</button>
                <div class="cloud-sub-note">クラウドに自動保存されている直近のバックアップから、誤って変更・削除する前の状態へ戻せます。</div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    function wireCloudPanel(host) {
      if (!host || host.dataset.cloudWired) return;
      host.dataset.cloudWired = '1';
      host.addEventListener('change', e => {
        const el = e.target;
        if (!el || !el.dataset) return;
        if (el.dataset.cloudCfg) {
          const k = el.dataset.cloudCfg;
          if (k === 'webAssetSyncMode') {
            updateSettings({ webAssetSyncMode: el.value });
            scheduleSync('settings_changed');
            if (el.value === 'auto_all') void startBackgroundWebAssetSync({ manual: false });
          } else if (k === 'imageCompressMode') {
            const m = (el.value === 'compact' || el.value === 'none') ? el.value : 'high_orig';
            updateSettings({ imageCompressMode: m, compressImagesWebp: m !== 'none' });
            scheduleSync('settings_changed');
          } else if (k === 'uploadScope') {
            updateSettings({ uploadScope: el.value === 'all' ? 'all' : 'edited_only' });
            void purgeUploadQueue().then(() => scheduleSync('settings_changed'));
          } else if (k === 'excludeLargePdfOverMB') {
            const mbVal = el.tagName === 'SELECT' ? (Number(el.value) || 0) : (el.checked ? 20 : 0);
            updateSettings({ excludeLargePdfOverMB: mbVal });
            scheduleSync('settings_changed');
          } else {
            updateSettings({ [k]: !!el.checked });
            scheduleSync('settings_changed');
          }
          return;
        }
        if (el.dataset.cloudPinSc) {
          void setScenarioPinned(el.dataset.cloudPinSc, !!el.checked);
          return;
        }
        if (el.dataset.cloudPinAsset) {
          const a = (appState.imageAssets || []).find(x => String(x.id) === el.dataset.cloudPinAsset);
          if (a) {
            a.cloudAlwaysCarry = !!el.checked;
            if (typeof saveState === 'function') saveState();
            scheduleSync('pin_asset');
          }
        }
      });
      host.addEventListener('click', async e => {
        const btn = e.target.closest('[data-cloud-act]');
        if (!btn) return;
        const act = btn.dataset.cloudAct;
        if (act === 'open-auth') {
          if (typeof window.openCloudAuthModal === 'function') window.openCloudAuthModal();
          else document.getElementById('authOpenBtn')?.click();
        } else if (act === 'sync-now') {
          await syncNow();
        } else if (act === 'logout') {
          if (typeof window.cloudLogout === 'function') await window.cloudLogout();
          else {
            clearGDriveAuth();
            document.getElementById('authLogoutBtn')?.click();
          }
          renderSettingsUI();
        } else if (act === 'pick-folder') {
          await pickSyncFolder();
        } else if (act === 'clear-folder') {
          await clearSyncFolder();
        } else if (act === 'local-storage-compact') {
          await openLocalStorageCompactModal();
        } else if (act === 'gdrive-storage-diag') {
          await openGDriveStorageDiagModal();
        } else if (act === 'release-all-cache') {
          await releaseAllUnpinnedLocalCache();
        } else if (act === 'cleanup-unused') {
          await cleanupUnusedCloudAssets();
        } else if (act === 'recompress-cloud-packs') {
          await recompressCloudPacks();
        } else if (act === 'rebuild-highres-thumbs') {
          if (typeof window.rebuildHighResThumbsAsync !== 'function') {
            if (typeof toast === 'function') toast('⚠️ サムネイル再生成機能が利用できません');
            return;
          }
          const origLabel = btn.textContent;
          btn.disabled = true;
          btn.textContent = '🖼️ 再生成中… (0%)';
          try {
            const res = await window.rebuildHighResThumbsAsync({
              force: true,
              silent: false,
              onProgress: (done, total) => {
                if (!btn.isConnected) return;
                const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;
                btn.textContent = `🖼️ 再生成中… (${done}/${total}・${pct}%)`;
              }
            });
            invalidateThumbFingerprintCache();
            if (res && res.updated > 0) scheduleSync('rebuild_thumbs');
            if (typeof toast === 'function') {
              toast(`✅ 高画質サムネイルを再生成しました（${(res && res.updated) || 0}件更新 / 全${(res && res.total) || 0}件）`);
            }
          } catch (err) {
            console.error('[CloudSync] rebuild-highres-thumbs error', err);
            if (typeof toast === 'function') toast('❌ サムネイル再生成エラー: ' + (err && err.message ? err.message : err));
          } finally {
            if (btn.isConnected) {
              btn.disabled = false;
              btn.textContent = origLabel;
            }
          }
        } else if (act === 'reset-upload-queue') {
          await resetUploadQueue();
        } else if (act === 'restore-backup') {
          await openCloudBackupRestoreModal();
        } else if (act === 'batch-web-sync-assets') {
          btn.disabled = true;
          btn.textContent = '☁️ 同期中…';
          try { await startBackgroundWebAssetSync({ manual: true }); }
          finally { renderSettingsUI(); }
        }
      });
    }

    function renderSettingsUI() {
      const host = document.getElementById('settingsCloudHost');
      if (!host) return;
      wireCloudPanel(host);
      host.innerHTML = buildCloudSettingsHtml();
      const sm = document.getElementById('settingsModal');
      if (!sm || sm.classList.contains('open') || (sm.style.display && sm.style.display !== 'none')) {
        void refreshEligibleScenarioCountAsync();
      }
    }

    async function pickSyncFolder() {
      try {
        if (IS_ELECTRON) {
          const ipc = require('electron').ipcRenderer;
          const res = await ipc.invoke('cloud:pick-sync-folder');
          if (!res || res.canceled) return false;
          if (!res.ok) {
            if (typeof toast === 'function') toast('⚠️ ' + (res.message || 'フォルダを指定できませんでした'));
            return false;
          }
          updateSettings({ folderSyncEnabled: true, localSyncPath: res.path }, { localOnly: true });
          if (typeof toast === 'function') toast('✅ クラウド同期フォルダを設定しました: ' + res.path);
          await pullManifestAndMeta({ includeState: true, silent: true });
          scheduleSync('pick_folder');
          return true;
        }
        if (!window.WebBridge || !WebBridge.pickSyncDirectory) {
          if (typeof toast === 'function') toast('⚠️ お使いのブラウザはPC内のフォルダ同期に対応していません（Chrome / Edge 等をご利用ください）');
          return false;
        }
        const picked = await WebBridge.pickSyncDirectory();
        if (!picked) return false;
        if (picked.unsupported) {
          if (typeof toast === 'function') toast('⚠️ このブラウザはフォルダ直接指定に対応していません（Chrome / Edge 等の対応ブラウザをご利用ください）');
          return false;
        }
        if (picked.denied) {
          if (typeof toast === 'function') toast('⚠️ フォルダへの書き込み権限が許可されませんでした');
          return false;
        }
        updateSettings({ folderSyncEnabled: true, webDirName: picked.rootName }, { localOnly: true });
        if (typeof toast === 'function') toast('✅ クラウド同期フォルダを設定しました: ' + picked.rootName);
        await pullManifestAndMeta({ includeState: true, silent: true });
        scheduleSync('pick_folder');
        return true;
      } catch (e) {
        console.error('[CloudSync] pickSyncFolder error', e);
        if (typeof toast === 'function') toast('❌ フォルダ設定エラー: ' + (e.message || e));
        return false;
      }
    }

    async function clearSyncFolder() {
      if (!IS_ELECTRON && window.WebBridge) await WebBridge.clearSyncDirHandle();
      updateSettings({ folderSyncEnabled: false, localSyncPath: '', webDirName: '' }, { localOnly: true });
      if (typeof toast === 'function') toast('クラウド同期フォルダの指定を解除しました');
    }

    // ---- 終了時・起動時の自動処理 ----
    function setupLifecycleHooks() {
      // DB一覧の「📌 / ☁️」個別常時保持ボタン
      ['dbCardContainer', 'dbTableBody'].forEach(cid => {
        const el = document.getElementById(cid);
        if (!el || el.dataset.cloudPinWired) return;
        el.dataset.cloudPinWired = '1';
        el.addEventListener('click', e => {
          const pinBtn = e.target.closest('[data-offline-pin]');
          if (pinBtn) {
            e.stopPropagation();
            e.preventDefault();
            const sid = pinBtn.dataset.offlinePin;
            void setScenarioPinned(sid, !isScenarioPinned(sid));
            return;
          }
          const btn = e.target.closest('[data-cloud-keep]');
          if (!btn) return;
          e.stopPropagation();
          e.preventDefault();
          const sid = btn.dataset.cloudKeep;
          void setScenarioPinned(sid, !isScenarioPinned(sid));
        }, true);
      });

      document.getElementById('cloudManualSyncBtn')?.addEventListener('click', () => { void syncNow(); });
      document.getElementById('cloudExitSkipBtn')?.addEventListener('click', () => {
        exitSkipped = true;
        void savePersistedQueue().then(() => {
          if (IS_ELECTRON) {
            try { require('electron').ipcRenderer.send('app:confirm-close'); } catch (_) {}
          }
        });
      });

      const sm = document.getElementById('settingsModal');
      if (sm && typeof MutationObserver !== 'undefined') {
        new MutationObserver(() => {
          if (sm.classList.contains('open') || (sm.style.display && sm.style.display !== 'none')) renderSettingsUI();
        }).observe(sm, { attributes: true, attributeFilter: ['style', 'class'] });
      }

      if (IS_ELECTRON && typeof require === 'function') {
        try {
          const ipc = require('electron').ipcRenderer;
          ipc.on('app:request-close-sync', async () => {
            if (exitFlowActive) return;
            exitFlowActive = true;
            exitSkipped = false;
            try { ipc.send('app:close-ack'); } catch (_) {}
            try {
              if (window.CCF && typeof CCF.flushSave === 'function') CCF.flushSave();
              saveStateNow({ skipCloud: true });
              await saveDiskAutosaveNow();
              await prepareAndEnqueueSync({ interactive: false, reason: 'app_exit' });
            } catch (e) { console.warn('[CloudSync] exit prep error', e); }

            if ((cloudUploadQueue.length > 0 || draining) && !exitSkipped) {
              exitInitialTotal = Math.max(1, cloudUploadQueue.length);
              const modal = document.getElementById('cloudExitModal');
              if (modal) modal.style.display = 'flex';
              updateExitModalProgress();
              await drainQueue();
            }
            if (!exitSkipped) {
              try { ipc.send('app:confirm-close'); } catch (_) {}
            }
          });
        } catch (_) {}
      } else {
        window.addEventListener('beforeunload', e => {
          if (cloudUploadQueue.length > 0 || draining) {
            try { localStorage.setItem('taku_cloud_queue_len', String(cloudUploadQueue.length)); } catch (_) {}
            e.preventDefault();
            e.returnValue = '';
          }
        });
      }
    }

    function runAfterSplashIdle(task) {
      const scheduleIdle = () => {
        setTimeout(() => {
          if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(() => { void task(); }, { timeout: 2000 });
          } else {
            void task();
          }
        }, 2500);
      };
      const splash = document.getElementById('appBootSplash');
      if (!splash || splash.classList.contains('fade-out') || getComputedStyle(splash).display === 'none') {
        scheduleIdle();
        return;
      }
      let done = false;
      let obs = null;
      let fallbackTimer = null;
      const trigger = () => {
        if (done) return;
        done = true;
        if (obs) obs.disconnect();
        clearTimeout(fallbackTimer);
        scheduleIdle();
      };
      obs = new MutationObserver(() => {
        if (splash.classList.contains('fade-out') || getComputedStyle(splash).display === 'none') trigger();
      });
      obs.observe(splash, { attributes: true, attributeFilter: ['class', 'style'] });
      fallbackTimer = setTimeout(trigger, 5000);
    }

    function bootCloudSync() {
      const csBoot = loadLocalCloudSettings();
      const savedAuth = restoredGDriveAuth || restoreToken();
      if (savedAuth && savedAuth.valid && savedAuth.token) {
        setGDriveAccessToken(savedAuth.token, savedAuth.obtainedAt, {
          expiresAt: savedAuth.expiresAt,
          email: savedAuth.email,
          skipAutoSync: true,
          skipRelaySave: true
        });
      } else if (csBoot && csBoot.gdriveBridgeToken && Number(csBoot.gdriveBridgeExpiresAt) > (Date.now() + 60 * 1000)) {
        setGDriveAccessToken(csBoot.gdriveBridgeToken, Date.now(), {
          expiresAt: Number(csBoot.gdriveBridgeExpiresAt),
          email: csBoot.gdriveBridgeEmail || '',
          skipAutoSync: true,
          skipRelaySave: true
        });
      }
      setupLifecycleHooks();
      renderSettingsUI();
      updateHeaderBadges();
      runAfterSplashIdle(async () => {
        await loadManifestCache();
        await loadLocalCacheInventory();
        await loadPersistedQueue();
        await purgeUploadQueue();
        updateHeaderBadges();
        const cs = getSettings();
        if (cs.syncGDriveAssets !== false && (currentAuthUser || gdriveEmail) && !isTokenUsable()) {
          await ensureValidGDriveToken({ interactive: false });
        }
        if (cs.folderSyncEnabled || isTokenUsable()) {
          void pullManifestAndMeta({ silent: true });
        }
        if (cloudUploadQueue.length > 0 && (cs.folderSyncEnabled || isTokenUsable())) {
          void drainQueue();
        }
      });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootCloudSync);
    else bootCloudSync();

    window.CloudSync = {
      getSettings,
      updateSettings,
      setGDriveAccessToken,
      clearGDriveAuth,
      isTokenUsable,
      ensureValidGDriveToken,
      canDownloadFromCloud,
      isCloudAssetRef,
      parseCloudAssetRef,
      lookupShaForRef,
      isScenarioPinned,
      setScenarioPinned,
      getScenarioCacheStatus,
      ensureScenarioAssetsCached,
      releaseScenarioLocalCache,
      releaseAllUnpinnedLocalCache,
      cleanupUnusedCloudAssets,
      openLocalStorageCompactModal,
      openGDriveStorageDiagModal,
      recompressCloudPacks,
      listCloudBackups,
      openCloudBackupRestoreModal,
      uploadExportFile,
      pullManifestAndMeta,
      fetchThumbBlob,
      fetchFullImageBlob,
      readCloudAssetBytes,
      ensureAssetByIdbRef,
      readByPathOrName,
      syncScenarioAssetsToWeb,
      scheduleAutoWebSync,
      onAuthChanged: user => {
        currentAuthUser = user || null;
        if (currentAuthUser && currentAuthUser.email && !gdriveEmail) {
          gdriveEmail = String(currentAuthUser.email);
        }
        updateHeaderBadges();
        renderSettingsUI();
        if (currentAuthUser) {
          const cs = getSettings();
          if (isTokenUsable()) {
            void pullManifestAndMeta({ silent: true });
            if (cloudUploadQueue.length) void drainQueue();
          } else if (cs.syncGDriveAssets !== false && (gdriveEmail || currentAuthUser.email)) {
            void ensureValidGDriveToken({ interactive: false }).then(res => {
              if (res && res.ok) {
                void pullManifestAndMeta({ silent: true });
                if (cloudUploadQueue.length) void drainQueue();
              }
            });
          }
        }
      },
      onRoomSaved: (scenarioKey) => {
        if (scenarioKey && scenarioKey !== '_default' && typeof appState !== 'undefined') {
          preparedRoomCache.delete(String(scenarioKey));
          const sc = (appState.scenarios || []).find(s => String(s.id) === String(scenarioKey));
          if (sc) {
            if (suppressDetailEditedCount === 0) sc.detailEdited = true;
            if (sc._detailHydrated !== false) {
              syncScenarioAssetCatalog(sc);
              if (typeof computeScenarioUsedAssetIds === 'function') {
                sc.usedAssetIds = computeScenarioUsedAssetIds(sc);
              }
            }
            if (saveBatchDepth === 0) scheduleAutoWebSync(sc.id);
          }
        }
        if (saveBatchDepth === 0) scheduleSync('room_saved');
      },
      scheduleSync,
      syncNow: syncNowForce,
      syncNowForce,
      renderSettingsUI,
      fetchMissingImageBlob,
      purgeUploadQueue,
      resetUploadQueue,
      invalidateThumbFingerprintCache,
      isSyncing: isSyncActive,
      isSyncActive,
      onSyncIdle,
      isAssetRefLocallyCachedSync,
      getQueueLength: () => cloudUploadQueue.length
    };
  })();
