/* app_test49_02_storage_images.js — 画像の保存(IndexedDB)・直列化・画像の遅延読み込み
 * 読み込み順は 01→07（HTMLの<script>の並び）。全ファイルが同じグローバルスコープを共有します。
 * 各ファイルは、前のファイルで定義された関数・変数を使えます。 */
  const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const imgUrlToHash = new Map(), hashToUrl = new Map(), thumbMap = new Map(), dataHashCache = new Map(), storedHashes = new Set();
  let persistChain = Promise.resolve();
  function hashStr(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + 'x' + str.length.toString(36);
  }
  function imgSrc(u) { u = String(u || ''); return u.startsWith('@img:') ? PLACEHOLDER : u; }
  function thumbSrc(u) {
    u = String(u || '');
    if (u.startsWith('blob:')) { const h = imgUrlToHash.get(u); if (h && thumbMap.has(h)) return thumbMap.get(h); }
    else if (u.startsWith('@img:')) { const h = u.slice(5); if (thumbMap.has(h)) return thumbMap.get(h); }
    else if (u.startsWith('data:image/')) { const h = dataHashCache.get(u); if (h && thumbMap.has(h)) return thumbMap.get(h); }
    return thumbMap.get(u) || imgSrc(u);
  }
  // ======================================================================
  // WebP変換・サムネイル生成の Web Worker オフロード基盤 (window.TakuWebpWorker)
  // （OffscreenCanvas + createImageBitmap インライン Blob Worker / 非対応時は自動フォールバック）
  // ======================================================================
  const TakuWebpWorker = (function () {
    const MAX_WORKERS = 2;
    let workerBlobUrl = '';
    let workerDisabled = false;
    let workerSucceededOnce = false;
    let nextJobId = 1;
    let rrCursor = 0;
    const pool = [];
    const pendingJobs = new Map();

    const WORKER_SRC = `'use strict';
self.onmessage = async function (ev) {
  const d = ev && ev.data;
  if (!d || !d.id) return;
  const id = d.id;
  try {
    const srcBlob = d.blob instanceof Blob
      ? d.blob
      : new Blob([d.buffer], { type: d.mime || 'image/png' });
    const bmp = await createImageBitmap(srcBlob);
    const ow = bmp.width || 0;
    const oh = bmp.height || 0;
    if (!ow || !oh) {
      if (bmp.close) bmp.close();
      throw new Error('empty image dimensions');
    }
    const maxDim = Number(d.maxDim) > 0 ? Number(d.maxDim) : 0;
    const minShortDim = Number(d.minShortDim) > 0 ? Number(d.minShortDim) : 0;
    const maxLongDim = Number(d.maxLongDim) > 0 ? Number(d.maxLongDim) : 0;
    const shortSide = Math.min(ow, oh);
    const longSide = Math.max(ow, oh);
    if (d.skipIfSmall && maxDim > 0 && ow <= maxDim && oh <= maxDim) {
      if (bmp.close) bmp.close();
      self.postMessage({ id, ok: true, skipped: true, width: ow, height: oh, origWidth: ow, origHeight: oh });
      return;
    }
    let sc = 1;
    if (maxDim > 0 && longSide > maxDim) {
      sc = maxDim / longSide;
    }
    if (minShortDim > 0 && (shortSide * sc) < Math.min(shortSide, minShortDim)) {
      sc = Math.min(1, minShortDim / shortSide);
    }
    if (maxLongDim > 0 && (longSide * sc) > maxLongDim) {
      sc = Math.min(1, maxLongDim / longSide);
    }
    const cw = Math.max(1, Math.round(ow * sc));
    const ch = Math.max(1, Math.round(oh * sc));
    const canvas = new OffscreenCanvas(cw, ch);
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      if (bmp.close) bmp.close();
      throw new Error('OffscreenCanvas 2d context unavailable');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(bmp, 0, 0, cw, ch);
    if (bmp.close) bmp.close();

    const quality = (typeof d.quality === 'number' && d.quality > 0 && d.quality <= 1) ? d.quality : 0.88;
    let outBlob = await canvas.convertToBlob({ type: 'image/webp', quality });
    if ((!outBlob || (outBlob.type && outBlob.type !== 'image/webp')) && d.allowPngFallback) {
      outBlob = await canvas.convertToBlob({ type: 'image/png' });
    }
    if (!outBlob) throw new Error('convertToBlob failed');
    const ab = await outBlob.arrayBuffer();
    self.postMessage({
      id,
      ok: true,
      buffer: ab,
      type: outBlob.type || 'image/webp',
      width: cw,
      height: ch,
      origWidth: ow,
      origHeight: oh
    }, [ab]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err || 'worker error') });
  }
};`;

    function isWorkerSupported() {
      if (workerDisabled) return false;
      return typeof Worker === 'function'
        && typeof OffscreenCanvas === 'function'
        && typeof createImageBitmap === 'function'
        && typeof Blob === 'function'
        && typeof URL !== 'undefined'
        && typeof URL.createObjectURL === 'function';
    }

    function disableWorkers(reason) {
      workerDisabled = true;
      for (const w of pool) {
        try { w.terminate(); } catch (_) {}
      }
      pool.length = 0;
      if (workerBlobUrl) {
        try { URL.revokeObjectURL(workerBlobUrl); } catch (_) {}
        workerBlobUrl = '';
      }
      for (const [id, job] of pendingJobs.entries()) {
        pendingJobs.delete(id);
        try { job.reject(reason || new Error('WebP Worker disabled')); } catch (_) {}
      }
    }

    function ensureWorker() {
      if (!isWorkerSupported()) return null;
      if (pool.length >= MAX_WORKERS) {
        const w = pool[rrCursor % pool.length];
        rrCursor = (rrCursor + 1) % pool.length;
        return w;
      }
      try {
        if (!workerBlobUrl) {
          const blob = new Blob([WORKER_SRC], { type: 'application/javascript' });
          workerBlobUrl = URL.createObjectURL(blob);
        }
        const w = new Worker(workerBlobUrl);
        w.onmessage = (ev) => {
          const d = ev && ev.data;
          if (!d || !d.id) return;
          const job = pendingJobs.get(d.id);
          if (!job) return;
          pendingJobs.delete(d.id);
          if (d.ok) {
            workerSucceededOnce = true;
            job.resolve(d);
          } else {
            job.reject(new Error(d.error || 'WebP worker convert failed'));
          }
        };
        w.onerror = (err) => {
          if (!workerSucceededOnce) {
            // file:// 環境の SecurityError や起動不可時は即座に全フォールバックへ切替
            disableWorkers(err && err.message ? new Error(err.message) : new Error('WebP Worker error'));
            return;
          }
          const idx = pool.indexOf(w);
          if (idx >= 0) pool.splice(idx, 1);
          try { w.terminate(); } catch (_) {}
        };
        pool.push(w);
        return w;
      } catch (e) {
        disableWorkers(e);
        return null;
      }
    }

    function postWorkerJob(payload) {
      const w = ensureWorker();
      if (!w) return Promise.reject(new Error('WebP Worker unavailable'));
      const id = nextJobId++;
      return new Promise((resolve, reject) => {
        pendingJobs.set(id, { resolve, reject });
        try {
          const msg = Object.assign({ id }, payload);
          w.postMessage(msg);
        } catch (e) {
          pendingJobs.delete(id);
          if (!workerSucceededOnce) disableWorkers(e);
          reject(e);
        }
      });
    }

    async function fallbackCanvasConvert(source, opts) {
      const o = opts || {};
      const srcBlob = source instanceof Blob ? source : new Blob([source], { type: o.mime || 'image/png' });
      let bmp = null, imgEl = null, ow = 0, oh = 0, objUrl = '';
      try {
        if (typeof createImageBitmap === 'function') {
          bmp = await createImageBitmap(srcBlob);
          ow = bmp.width || 0; oh = bmp.height || 0;
        } else {
          throw new Error('no createImageBitmap');
        }
      } catch (_) {
        objUrl = URL.createObjectURL(srcBlob);
        imgEl = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = objUrl;
        }).catch(() => null);
        if (!imgEl) {
          if (objUrl) try { URL.revokeObjectURL(objUrl); } catch (_) {}
          return null;
        }
        ow = imgEl.naturalWidth || imgEl.width || 0;
        oh = imgEl.naturalHeight || imgEl.height || 0;
      }
      try {
        if (!ow || !oh) return null;
        const maxDim = Number(o.maxDim) > 0 ? Number(o.maxDim) : 0;
        const minShortDim = Number(o.minShortDim) > 0 ? Number(o.minShortDim) : 0;
        const maxLongDim = Number(o.maxLongDim) > 0 ? Number(o.maxLongDim) : 0;
        const shortSide = Math.min(ow, oh);
        const longSide = Math.max(ow, oh);
        if (o.skipIfSmall && maxDim > 0 && ow <= maxDim && oh <= maxDim) {
          return { skipped: true, width: ow, height: oh, origWidth: ow, origHeight: oh };
        }
        let sc = 1;
        if (maxDim > 0 && longSide > maxDim) {
          sc = maxDim / longSide;
        }
        if (minShortDim > 0 && (shortSide * sc) < Math.min(shortSide, minShortDim)) {
          sc = Math.min(1, minShortDim / shortSide);
        }
        if (maxLongDim > 0 && (longSide * sc) > maxLongDim) {
          sc = Math.min(1, maxLongDim / longSide);
        }
        const cw = Math.max(1, Math.round(ow * sc));
        const ch = Math.max(1, Math.round(oh * sc));
        const canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        const ctx = canvas.getContext('2d', { alpha: true });
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(bmp || imgEl, 0, 0, cw, ch);
        const quality = (typeof o.quality === 'number' && o.quality > 0 && o.quality <= 1) ? o.quality : 0.88;
        let outBlob = await new Promise(r => canvas.toBlob(r, 'image/webp', quality));
        if (!outBlob && o.allowPngFallback) outBlob = await new Promise(r => canvas.toBlob(r, 'image/png'));
        if (!outBlob) return null;
        return { blob: outBlob, type: outBlob.type || 'image/webp', width: cw, height: ch, origWidth: ow, origHeight: oh };
      } finally {
        if (bmp && bmp.close) try { bmp.close(); } catch (_) {}
        if (objUrl) try { URL.revokeObjectURL(objUrl); } catch (_) {}
      }
    }

    async function convert(source, opts) {
      const o = opts || {};
      const runTask = async (ctx) => {
        if (ctx && ctx.canceled) return null;
        const srcBlob = source instanceof Blob
          ? source
          : new Blob([source], { type: o.mime || 'image/png' });
        if (isWorkerSupported()) {
          try {
            const res = await postWorkerJob({
              blob: srcBlob,
              mime: o.mime || srcBlob.type || 'image/png',
              maxDim: o.maxDim || 0,
              minShortDim: o.minShortDim || 0,
              maxLongDim: o.maxLongDim || 0,
              quality: o.quality,
              skipIfSmall: !!o.skipIfSmall,
              allowPngFallback: !!o.allowPngFallback
            });
            if (ctx && ctx.canceled) return null;
            if (res && res.skipped) return res;
            if (res && res.buffer) {
              return {
                blob: new Blob([res.buffer], { type: res.type || 'image/webp' }),
                bytes: new Uint8Array(res.buffer),
                type: res.type || 'image/webp',
                width: res.width,
                height: res.height,
                origWidth: res.origWidth,
                origHeight: res.origHeight
              };
            }
          } catch (_) {
            // 非対応フォーマット・SVG・Worker無効化時はメインスレッド<canvas>へ安全フォールバック
          }
        }
        if (ctx && ctx.canceled) return null;
        if (window.TakuBgScheduler && typeof window.TakuBgScheduler.waitUntilIdle === 'function' && o.priority !== 'high') {
          await window.TakuBgScheduler.waitUntilIdle(400);
          if (ctx && ctx.canceled) return null;
        }
        return await fallbackCanvasConvert(srcBlob, o);
      };

      const sched = window.TakuBgScheduler;
      if (sched && typeof sched.enqueue === 'function' && !o.direct) {
        return await sched.enqueue(runTask, {
          priority: o.priority || 'normal',
          key: o.key || ''
        });
      }
      return await runTask({ canceled: false });
    }

    return {
      convert,
      hasWorker: isWorkerSupported,
      cancel: key => (window.TakuBgScheduler && key) ? window.TakuBgScheduler.cancel(key) : false
    };
  })();
  window.TakuWebpWorker = TakuWebpWorker;

  if (typeof window !== 'undefined' && window.CloudCodec) {
    window.CloudCodec.compressImageToWebp = async function compressImageToWebpOffload(blobOrU8, mime, opts) {
      const o = opts || {};
      const srcBlob = blobOrU8 instanceof Blob ? blobOrU8 : new Blob([blobOrU8], { type: mime || 'image/png' });
      const srcMime = String(mime || srcBlob.type || '').toLowerCase();
      const origU8 = blobOrU8 instanceof Uint8Array
        ? blobOrU8
        : new Uint8Array(await srcBlob.arrayBuffer());
      if (/svg|gif/.test(srcMime)) {
        return { bytes: origU8, mime: srcMime || 'image/png', compressed: false };
      }
      try {
        const quality = typeof o.quality === 'number' ? o.quality : 0.92;
        const maxDim = Number(o.maxDim) > 0 ? Number(o.maxDim) : 0;
        const minShortDim = Number(o.minShortDim) > 0 ? Number(o.minShortDim) : 0;
        const maxLongDim = Number(o.maxLongDim) > 0 ? Number(o.maxLongDim) : 0;
        const isAlreadyWebp = /webp/i.test(srcMime);
        if (isAlreadyWebp && !maxDim && !minShortDim && !o.force) {
          return { bytes: origU8, mime: 'image/webp', compressed: false };
        }
        const wRes = await TakuWebpWorker.convert(srcBlob, {
          mime: srcMime || 'image/png',
          maxDim,
          minShortDim,
          maxLongDim,
          quality,
          skipIfSmall: isAlreadyWebp && maxDim > 0 && !o.force,
          priority: o.priority || 'normal',
          key: o.key || ''
        });
        if (!wRes || wRes.skipped || !wRes.blob) {
          return { bytes: origU8, mime: srcMime || 'image/png', compressed: false };
        }
        const outType = String(wRes.type || wRes.blob.type || '').toLowerCase();
        if (outType && !/webp/i.test(outType) && !o.force) {
          return { bytes: origU8, mime: srcMime || 'image/png', compressed: false };
        }
        const webpU8 = wRes.bytes instanceof Uint8Array
          ? wRes.bytes
          : new Uint8Array(await wRes.blob.arrayBuffer());
        if (!webpU8 || !webpU8.byteLength) {
          return { bytes: origU8, mime: srcMime || 'image/png', compressed: false };
        }
        // 原寸変換・リサイズ変換を問わず、変換後サイズ >= 元サイズなら元バイナリを採用（o.force時のみ強制）
        if (o.force || webpU8.byteLength < origU8.byteLength) {
          return { bytes: webpU8, mime: 'image/webp', compressed: true };
        }
        return { bytes: origU8, mime: srcMime || 'image/png', compressed: false };
      } catch (_) {
        return { bytes: origU8, mime: srcMime || 'image/png', compressed: false };
      }
    };
    window.CloudCodec.makeCardThumbWebp = async function makeCardThumbWebpOffload(blobOrU8, mime, opts) {
      return window.CloudCodec.compressImageToWebp(
        blobOrU8,
        mime,
        Object.assign({ maxDim: 720, minShortDim: 640, maxLongDim: 2200, quality: 0.85, force: true }, opts || {})
      );
    };
  }

  async function makeThumb(blob, opts) {
    try {
      if (!blob) return null;
      const o = opts || {};
      const res = await TakuWebpWorker.convert(blob, {
        maxDim: 720,
        minShortDim: 640,
        maxLongDim: 2200,
        quality: 0.85,
        priority: o.priority || 'normal',
        key: o.key || ''
      });
      return res && res.blob ? res.blob : null;
    } catch (e) { logSoft('makeThumb', e); return null; }
  }
  function setThumbUrl(h, thumbBlob) {
    if (!h || !thumbBlob) return '';
    const prev = thumbMap.get(h);
    const next = URL.createObjectURL(thumbBlob);
    thumbMap.set(h, next);
    if (prev) {
      if (typeof document !== 'undefined' && document.images) {
        const imgs = document.images;
        for (let i = 0; i < imgs.length; i++) {
          const el = imgs[i];
          if (el && (el.src === prev || el.getAttribute('src') === prev)) el.src = next;
        }
      }
      setTimeout(() => { try { URL.revokeObjectURL(prev); } catch (e) { logSoft('revokeThumb', e); } }, 2000);
    }
    return next;
  }
  function queueImage(h, dataUrl) {
    if (storedHashes.has(h)) return; storedHashes.add(h);
    persistChain = persistChain.then(async () => {
      const blob = dataURLtoBlob(dataUrl); await putIdbImageSafe(h, blob);
      if (!hashToUrl.has(h)) {
        const url = URL.createObjectURL(blob); hashToUrl.set(h, url); imgUrlToHash.set(url, h);
      }
      const t = await makeThumb(blob); if (t) { await idbPut('thumbs', h, t); setThumbUrl(h, t); }
    }).catch(e => { storedHashes.delete(h); console.error(e); });
  }
  function urlToRef(u) {
    if (typeof u !== 'string') return u;
    if (/^blob:/i.test(u.trim())) { const h = imgUrlToHash.get(u); return h ? '@img:' + h : ''; }
    if (u.startsWith('data:image/')) { let h = dataHashCache.get(u); if (!h) { h = hashStr(u); dataHashCache.set(u, h); if (dataHashCache.size > 30) dataHashCache.delete(dataHashCache.keys().next().value); } queueImage(h, u); return '@img:' + h; }
    return u;
  }
  function serializeState(o) {
    return JSON.stringify(o, (k, v) => {
      if (k === '_detailHydrated') return undefined;
      return (typeof v === 'string' && (k !== 'botAvatarData' || (v.startsWith('data:image/') && v.length >= 5000))) ? urlToRef(v) : v;
    });
  }
  function serializeIndexState(o, opts) {
    if (!o || typeof o !== 'object') return serializeState(o);
    const stripFn = typeof stripScenarioDetailForIndex === 'function' ? stripScenarioDetailForIndex : (sc => sc);
    const scenarios = Array.isArray(o.scenarios) ? o.scenarios.map(stripFn) : [];
    const indexObj = Object.assign({}, o, {
      scenarios,
      splitStorageVersion: 2
    });
    if (opts && opts.forDisk && typeof filterUnlinkedRoomsForDisk === 'function') {
      const ul = filterUnlinkedRoomsForDisk(indexObj);
      if (ul && ul.changed) indexObj.unlinkedCcfRooms = ul.value;
    }
    return JSON.stringify(indexObj, (k, v) => {
      if (k === '_detailHydrated') return undefined;
      if (typeof v !== 'string') return v;
      if (opts && opts.forDisk) {
        if (v.startsWith('data:image/') && v.length >= 5000) {
          const ref = urlToRef(v);
          return (typeof ref === 'string' && ref.startsWith('@img:')) ? ref : '';
        }
        if (k !== 'botAvatarData') return urlToRef(v);
        return v;
      }
      return (k !== 'botAvatarData' || (v.startsWith('data:image/') && v.length >= 5000)) ? urlToRef(v) : v;
    });
  }
  function serializeScenarioDetail(sc, opts) {
    const extractFn = typeof extractScenarioDetail === 'function' ? extractScenarioDetail : (x => x);
    const detailObj = extractFn(sc);
    return JSON.stringify(detailObj, (k, v) => {
      if (k === '_detailHydrated') return undefined;
      if (typeof v !== 'string') return v;
      if (opts && opts.forDisk && v.startsWith('data:image/') && v.length >= 5000) {
        const ref = urlToRef(v);
        return (typeof ref === 'string' && ref.startsWith('@img:')) ? ref : '';
      }
      return urlToRef(v);
    });
  }
  window.serializeIndexState = serializeIndexState;
  window.serializeScenarioDetail = serializeScenarioDetail;
  function walkStrings(o, fn) { for (const k in o) { const v = o[k]; if (typeof v === 'string') { const r = fn(v); if (r !== undefined) o[k] = r; } else if (v && typeof v === 'object' && !(v instanceof Blob)) walkStrings(v, fn); } }
  function updateImageDom(h) {
    const u = hashToUrl.get(h);
    if (!u) return;
    const escH = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(h) : h;
    document.querySelectorAll(`img[data-ref="${escH}"]`).forEach(el => {
      el.src = u;
      el.removeAttribute('data-ref');
    });
  }
  async function ensureLocalUrl(h) {
    if (hashToUrl.has(h)) { updateImageDom(h); return; }
    try {
      const blob = await idbGet('images', h); if (!blob) return;
      storedHashes.add(h);
      const url = URL.createObjectURL(blob); hashToUrl.set(h, url); imgUrlToHash.set(url, h);
      updateImageDom(h);
      const t = await idbGet('thumbs', h);
      if (t) { setThumbUrl(h, t); updateThumbDom(h); }
      else makeThumb(blob).then(async tb => { if (tb) { await idbPut('thumbs', h, tb); setThumbUrl(h, tb); updateThumbDom(h); } });
    } catch (e) { console.error(e); }
  }
  function collectUsedImageHashes() {
    const used = new Set();
    const scan = root => {
      if (!root || typeof root !== 'object') return;
      walkStrings(root, v => {
        if (!v) return;
        if (v.indexOf('@img:') !== -1) {
          for (const m of v.matchAll(/@img:([a-z0-9]+)/g)) used.add(m[1]);
        }
        if (v.startsWith('blob:')) { const h = imgUrlToHash.get(v); if (h) used.add(h); }
        else if (v.startsWith('data:image/')) { const h = dataHashCache.get(v) || hashStr(v); if (h) used.add(h); }
      });
    };
    if (typeof appState !== 'undefined') {
      scan(appState);
    }
    if (typeof blockOrder !== 'undefined') scan(blockOrder);
    if (typeof secretHOs !== 'undefined') scan(secretHOs);
    if (typeof window !== 'undefined' && window.CCF && window.CCF.S && Array.isArray(window.CCF.S.rooms)) {
      scan(window.CCF.S.rooms);
    }
    if (typeof window !== 'undefined' && window.AppHistory && typeof window.AppHistory.collectUsedHashes === 'function') {
      window.AppHistory.collectUsedHashes(used);
    }
    return used;
  }
  async function cleanupUnusedImages(opts) {
    await persistChain;
    const used = collectUsedImageHashes();
    const hasUnhydrated = (typeof appState !== 'undefined' && Array.isArray(appState.scenarios))
      && appState.scenarios.some(sc => sc && sc._detailHydrated === false);
    if (hasUnhydrated) {
      if (typeof window.collectUnhydratedImageHashes !== 'function') return 0;
      const ok = await window.collectUnhydratedImageHashes(used);
      if (!ok) return 0;
    }
    let imgKeys = [], thumbKeys = [];
    if (typeof idbKeys === 'function') {
      try { imgKeys = await idbKeys('images'); } catch (e) { logSoft('idbKeysImg', e); }
      try { thumbKeys = await idbKeys('thumbs'); } catch (e) { logSoft('idbKeysThumb', e); }
    }
    const allHashes = new Set([...storedHashes, ...hashToUrl.keys(), ...thumbMap.keys(), ...imgKeys, ...thumbKeys]);
    let removed = 0;
    for (const h of allHashes) {
      if (used.has(h)) continue;
      const u = hashToUrl.get(h);
      if (u) {
        try { URL.revokeObjectURL(u); } catch (e) { logSoft('revokeImg', e); }
        hashToUrl.delete(h);
        imgUrlToHash.delete(u);
      }
      const tu = thumbMap.get(h);
      if (tu) {
        try { URL.revokeObjectURL(tu); } catch (e) { logSoft('revokeThumb', e); }
        thumbMap.delete(h);
      }
      storedHashes.delete(h);
      if (typeof idbDel === 'function') {
        await idbDel('images', h);
        await idbDel('thumbs', h);
      }
      removed++;
    }
    for (const [du, dh] of [...dataHashCache.entries()]) {
      if (!used.has(dh)) dataHashCache.delete(du);
    }
    if (removed > 0) {
      console.log(`[imgStore] 孤立画像 ${removed}件をIndexedDBから削除しました`);
    }
    if ((removed > 0 || (opts && opts.forceAutosave)) && !(opts && opts.skipAutosave)) {
      if (typeof saveDiskAutosaveNow === 'function') {
        try { await saveDiskAutosaveNow(!!(opts && opts.forceAutosave)); } catch (e) { logSoft('cleanupSaveDisk', e); }
      }
    }
    return removed;
  }
  window.urlToRef = urlToRef;
  window.cleanupUnusedImages = cleanupUnusedImages;
  window.cleanupOrphanIdbImages = cleanupUnusedImages;
  window._imgStoreDebug = { imgUrlToHash, hashToUrl, thumbMap, dataHashCache, storedHashes };
  function replaceRefs(o) { let n = 0; walkStrings(o, v => { if (v.startsWith('@img:')) { const u = hashToUrl.get(v.slice(5)); if (u) { n++; return u; } } }); return n; }
  async function hydrateRefs(root) {
    const refs = new Set(); walkStrings(root, v => { if (v.startsWith('@img:')) refs.add(v.slice(5)); });
    const list = [...refs];
    if (list.length) {
      const CONCURRENCY = 6;
      let idx = 0;
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, async () => {
        while (idx < list.length) await ensureLocalUrl(list[idx++]);
      }));
    }
    replaceRefs(root);
  }
  async function toPureBlob(blob) {
    if (!blob) return null;
    if (typeof File !== 'undefined' && blob instanceof File) {
      const ab = await blob.arrayBuffer();
      return new Blob([ab], { type: blob.type || 'image/png' });
    }
    return blob;
  }
  async function putIdbImageSafe(h, blob) {
    if (!h || !blob) return null;
    const pure = await toPureBlob(blob);
    await idbPut('images', h, pure);
    return pure;
  }
  function readBlobAsDataUrl(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('FileReader error'));
      r.readAsDataURL(blob);
    });
  }
  async function recoverBrokenIdbImage(h, origErr) {
    try {
      const t = await idbGet('thumbs', h);
      if (t) {
        const ab = await t.arrayBuffer();
        const pure = new Blob([ab], { type: t.type || 'image/webp' });
        await idbPut('images', h, pure);
        const oldUrl = hashToUrl.get(h);
        if (oldUrl) {
          hashToUrl.delete(h);
          imgUrlToHash.delete(oldUrl);
          try { URL.revokeObjectURL(oldUrl); } catch (_) {}
          const newUrl = URL.createObjectURL(pure);
          hashToUrl.set(h, newUrl);
          imgUrlToHash.set(newUrl, h);
        }
        console.warn('[idb] 読み取り不能な画像をサムネイルから修復しました:', h, origErr);
        return pure;
      }
    } catch (thumbErr) {
      logSoft('recoverImageFromThumb', thumbErr);
    }
    try {
      if (typeof idbDel === 'function') await idbDel('images', h);
    } catch (delErr) {
      logSoft('deleteBrokenImage', delErr);
    }
    storedHashes.delete(h);
    const oldUrl = hashToUrl.get(h);
    if (oldUrl) {
      hashToUrl.delete(h);
      imgUrlToHash.delete(oldUrl);
      try { URL.revokeObjectURL(oldUrl); } catch (_) {}
    }
    console.warn('[idb] 読み取り不能な画像レコードを削除しました:', h, origErr);
    return null;
  }
  window.imgFlush = async () => {
    await persistChain;
    if (typeof window.warmSyncDetailCache === 'function') {
      try { await window.warmSyncDetailCache(); } catch (e) { logSoft('imgFlush.warmSync', e); }
    }
  };
  window.idbImageBlob = async (h) => {
    if (!h) return null;
    let blob;
    try {
      blob = await idbGet('images', h);
    } catch (e) {
      return await recoverBrokenIdbImage(h, e);
    }
    if (!blob) return null;
    if (!(typeof File !== 'undefined' && blob instanceof File)) {
      if (blob instanceof Blob) return blob;
      return await recoverBrokenIdbImage(h, new Error('Invalid IDB image entry'));
    }
    try {
      const ab = await blob.arrayBuffer();
      const pure = new Blob([ab], { type: blob.type || 'image/png' });
      idbPut('images', h, pure).catch(e => logSoft('upgradeFileToBlob', e));
      return pure;
    } catch (e) {
      return await recoverBrokenIdbImage(h, e);
    }
  };
  window.idbThumbBlob = async (h) => {
    let t = await idbGet('thumbs', h);
    if (!t) {
      const b = await idbGet('images', h);
      if (b) { t = await makeThumb(b); if (t) await idbPut('thumbs', h, t); }
    }
    return t || null;
  };
  window.putIdbImageBlob = async (h, blob) => {
    if (!h || !blob) return;
    await putIdbImageSafe(h, blob);
    await ensureLocalUrl(h);
  };
  window.putIdbThumbBlob = async (h, blob) => {
    if (!h || !blob) return;
    blob = await toPureBlob(blob);
    await idbPut('thumbs', h, blob);
    setThumbUrl(h, blob);
    updateThumbDom(h);
  };
  window.hasLocalThumbHashAsync = async (h) => {
    if (!h) return false;
    if (thumbMap.has(h)) return true;
    try { return !!(await idbGet('thumbs', h)); } catch (_) { return false; }
  };
  window.refreshThumbDomAll = () => {
    document.querySelectorAll('img[data-thumb-ref]').forEach(el => {
      const h = el.dataset.thumbRef;
      const tu = h && (thumbMap.get(h) || hashToUrl.get(h));
      if (tu) {
        el.src = tu;
        el.removeAttribute('data-thumb-ref');
      }
    });
  };
  window.idbImageDataUrl = async (h) => {
    if (!h) return null;
    let blob;
    try {
      blob = await idbGet('images', h);
    } catch (e) {
      blob = await recoverBrokenIdbImage(h, e);
      if (!blob) return null;
      try { return await readBlobAsDataUrl(blob); } catch (_) { return null; }
    }
    if (!blob) return null;
    try {
      return await readBlobAsDataUrl(blob);
    } catch (e) {
      const recovered = await recoverBrokenIdbImage(h, e);
      if (!recovered) return null;
      try { return await readBlobAsDataUrl(recovered); } catch (_) { return null; }
    }
  };
  // クラウドにしかない画像は、画面に出たとき（または投稿・読込で必要になったとき）だけ端末に取り込む
  const lazyQueue = new Set(), lazyBusy = new Set(), lazyFailed = new Set(); let lazyWorkers = 0, lazyRefresh = null;
  const thumbQueue = new Set(), thumbBusy = new Set(), thumbFailed = new Set(); let thumbWorkers = 0;
  function updateThumbDom(h) {
    const tu = thumbMap.get(h) || hashToUrl.get(h);
    if (!tu) return;
    document.querySelectorAll(`img[data-thumb-ref="${CSS.escape ? CSS.escape(h) : h}"]`).forEach(el => {
      el.src = tu;
      el.removeAttribute('data-thumb-ref');
    });
  }
  function requestThumb(h) {
    if (!h) return;
    if (thumbMap.has(h)) { updateThumbDom(h); return; }
    if (hashToUrl.has(h)) {
      idbThumbBlob(h).then(tb => { if (tb) { setThumbUrl(h, tb); updateThumbDom(h); } }).catch(() => {});
      return;
    }
    if (!thumbBusy.has(h) && !thumbFailed.has(h)) {
      thumbQueue.add(h);
      drainThumbLazy();
    }
  }
  function drainThumbLazy() {
    while (thumbWorkers < 4 && thumbQueue.size) {
      const h = thumbQueue.values().next().value; thumbQueue.delete(h); thumbBusy.add(h); thumbWorkers++;
      (async () => {
        let ok = false;
        try {
          if (thumbMap.has(h)) {
            ok = true;
          } else {
            const tb = await idbGet('thumbs', h);
            if (tb) { setThumbUrl(h, tb); ok = true; }
          }
          if (!ok) {
            const fullB = await idbGet('images', h);
            if (fullB) {
              await ensureLocalUrl(h);
              const made = await makeThumb(fullB);
              if (made) { await idbPut('thumbs', h, made); setThumbUrl(h, made); }
              ok = true;
            }
          }
          if (!ok && window.CloudSync && typeof window.CloudSync.fetchThumbBlob === 'function') {
            const cb = await window.CloudSync.fetchThumbBlob(h);
            if (thumbMap.has(h)) {
              ok = true;
            } else if (cb) {
              await idbPut('thumbs', h, cb);
              setThumbUrl(h, cb);
              ok = true;
            }
          }
          if (ok) {
            updateThumbDom(h);
          } else if (window.cloudImagesReady) {
            // サムネイル専用ファイルが無い場合のみ従来ルートへフォールバック
            requestImage(h);
          } else {
            thumbFailed.add(h);
            if (window.TakuImgSelfHeal && typeof window.TakuImgSelfHeal.onThumbRefFailed === 'function') {
              window.TakuImgSelfHeal.onThumbRefFailed(h);
            }
          }
        } catch (e) {
          thumbFailed.add(h);
          logSoft('drainThumbLazy', e);
        } finally {
          thumbBusy.delete(h); thumbWorkers--;
          drainThumbLazy();
        }
      })();
    }
  }
  function requestImage(h) { if (h && !hashToUrl.has(h) && !lazyBusy.has(h) && !lazyFailed.has(h)) { lazyQueue.add(h); drainLazy(); } }
  function requestRefsIn(o) { walkStrings(o, v => { if (v.startsWith('@img:')) requestImage(v.slice(5)); }); }
  function collectImageHashesIn(root) {
    const out = new Set();
    if (!root || typeof root !== 'object') return out;
    walkStrings(root, v => { if (v && v.startsWith('@img:')) out.add(v.slice(5)); else if (v && v.startsWith('blob:')) { const h = imgUrlToHash.get(v); if (h) out.add(h); } });
    return out;
  }
  window.requestRefsIn = requestRefsIn;
  window.collectImageHashesIn = collectImageHashesIn;
  window.hasLocalImageHash = h => !!(h && (storedHashes.has(h) || hashToUrl.has(h)));
  window.hasLocalImageHashAsync = async h => {
    if (!h) return false;
    if (storedHashes.has(h) || hashToUrl.has(h)) return true;
    try { return !!(await idbGet('images', h)); } catch (_) { return false; }
  };
  window.ensureLocalImageByHash = async (h) => {
    if (!h) return false;
    await ensureLocalUrl(h);
    if (hashToUrl.has(h)) return true;
    try {
      let stored = false;
      if (window.CloudSync && typeof window.CloudSync.fetchFullImageBlob === 'function') {
        const b = await window.CloudSync.fetchFullImageBlob(h);
        if (hashToUrl.has(h)) stored = true;
        else if (b) { await putIdbImageSafe(h, b); await ensureLocalUrl(h); stored = true; }
      }
      if (!stored && typeof window.cloudFetchImage === 'function') {
        const d = await window.cloudFetchImage(h);
        if (d) { await putIdbImageSafe(h, dataURLtoBlob(d)); await ensureLocalUrl(h); stored = true; }
      }
      if (!stored && window.CloudSync && typeof window.CloudSync.fetchMissingImageBlob === 'function') {
        const b2 = await window.CloudSync.fetchMissingImageBlob(h);
        if (b2) { await putIdbImageSafe(h, b2); await ensureLocalUrl(h); stored = true; }
      }
      if (stored) {
        const a = replaceRefs(appState);
        replaceRefs(blockOrder);
        if (a && typeof renderDBView === 'function') renderDBView();
      }
      return stored || hashToUrl.has(h);
    } catch (e) { console.error(e); return false; }
  };
  window.releaseLocalImageHash = async (h) => {
    if (!h) return false;
    await persistChain;
    try {
      const existingThumb = await idbGet('thumbs', h);
      if (!existingThumb) {
        const fullB = await idbGet('images', h);
        if (fullB) {
          const made = await makeThumb(fullB);
          if (made) { await idbPut('thumbs', h, made); setThumbUrl(h, made); }
        }
      } else if (!thumbMap.has(h)) {
        setThumbUrl(h, existingThumb);
      }
    } catch (e) { logSoft('releaseKeepThumb', e); }
    const u = hashToUrl.get(h);
    if (u) {
      const revertRefs = root => {
        if (!root || typeof root !== 'object') return;
        walkStrings(root, v => (v === u ? '@img:' + h : undefined));
      };
      if (typeof appState !== 'undefined') revertRefs(appState);
      if (typeof blockOrder !== 'undefined') revertRefs(blockOrder);
      if (typeof secretHOs !== 'undefined') revertRefs(secretHOs);
      try { URL.revokeObjectURL(u); } catch (e) { logSoft('revokeImg', e); }
      hashToUrl.delete(h);
      imgUrlToHash.delete(u);
    }
    storedHashes.delete(h);
    if (typeof idbDel === 'function') await idbDel('images', h);
    return true;
  };
  window.fetchMissingImages = () => {
    lazyFailed.forEach(h => lazyQueue.add(h)); lazyFailed.clear();
    document.querySelectorAll('img[data-ref]').forEach(el => { if (el.dataset.ref) lazyQueue.add(el.dataset.ref); });
    drainLazy();
    thumbFailed.forEach(h => thumbQueue.add(h)); thumbFailed.clear();
    document.querySelectorAll('img[data-thumb-ref]').forEach(el => { if (el.dataset.thumbRef) thumbQueue.add(el.dataset.thumbRef); });
    drainThumbLazy();
  };
  async function convertSourceToWebpRef(source, opts) {
    const o = opts || {};
    const maxDim = Number(o.maxDim) > 0 ? Number(o.maxDim) : 800;
    const quality = Number(o.quality) > 0 ? Number(o.quality) : 0.82;
    let srcBlob = null;
    if (source instanceof Blob) {
      srcBlob = source;
    } else if (source instanceof Uint8Array || source instanceof ArrayBuffer) {
      srcBlob = new Blob([source], { type: o.mime || 'image/png' });
    } else if (typeof source === 'string') {
      const s = source.trim();
      if (!s) return null;
      if (s.startsWith('@img:')) {
        const h = s.slice(5);
        srcBlob = await idbGet('images', h);
        if (!srcBlob && window.CloudSync && typeof window.CloudSync.fetchFullImageBlob === 'function') {
          srcBlob = await window.CloudSync.fetchFullImageBlob(h);
        }
      } else if (s.startsWith('data:image/')) {
        srcBlob = dataURLtoBlob(s);
      } else if (s.startsWith('blob:')) {
        const h = imgUrlToHash.get(s);
        if (h) srcBlob = await idbGet('images', h);
        if (!srcBlob) {
          try { const res = await fetch(s); if (res.ok) srcBlob = await res.blob(); } catch (_) {}
        }
      } else if (window.WebBridge && WebBridge.isAssetRef && WebBridge.isAssetRef(s)) {
        const rec = await WebBridge.getAssetRecord(s).catch(() => null);
        if (rec && rec.blob) srcBlob = rec.blob;
      } else if (typeof IS_ELECTRON !== 'undefined' && IS_ELECTRON && typeof fs !== 'undefined' && fs && fs.promises) {
        try {
          const buf = await fs.promises.readFile(s);
          const mime = (window.WebBridge && WebBridge.mimeFromName) ? WebBridge.mimeFromName(s) : 'image/png';
          srcBlob = new Blob([buf], { type: mime });
        } catch (_) {}
      }
    }
    if (!srcBlob) return null;

    let webpBlob = null, cw = 0, ch = 0;
    try {
      const wRes = await TakuWebpWorker.convert(srcBlob, {
        maxDim,
        quality,
        allowPngFallback: true,
        priority: o.priority || 'normal'
      });
      if (!wRes || !wRes.blob) return null;
      webpBlob = wRes.blob;
      cw = wRes.width || 0;
      ch = wRes.height || 0;

      const dataUrl = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result || ''));
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(webpBlob);
      });
      if (!dataUrl) return null;

      const hash = hashStr(dataUrl);
      await putIdbImageSafe(hash, webpBlob);
      storedHashes.add(hash);
      let blobUrl = hashToUrl.get(hash);
      if (!blobUrl) {
        blobUrl = URL.createObjectURL(webpBlob);
        hashToUrl.set(hash, blobUrl);
        imgUrlToHash.set(blobUrl, hash);
      }
      updateImageDom(hash);
      const tb = await makeThumb(webpBlob);
      if (tb) {
        await idbPut('thumbs', hash, tb);
        setThumbUrl(hash, tb);
        updateThumbDom(hash);
      }
      return { ref: '@img:' + hash, hash, dataUrl, blobUrl, size: webpBlob.size, width: cw, height: ch };
    } catch (e) {
      logSoft('convertSourceToWebpRef', e);
      return null;
    }
  }
  window.convertSourceToWebpRef = convertSourceToWebpRef;
  window.updateImageDom = updateImageDom;
  window.getLocalImageBlobUrl = h => (h ? (hashToUrl.get(String(h)) || '') : '');
  window.imgSrc = imgSrc;
  function drainLazy() {
    while (lazyWorkers < 3 && lazyQueue.size) {
      const h = lazyQueue.values().next().value; lazyQueue.delete(h); lazyBusy.add(h); lazyWorkers++;
      (async () => {
        try {
          await ensureLocalUrl(h);
          let stored = hashToUrl.has(h);
          const canDownload = !!(window.cloudImagesReady || (window.CloudSync && window.CloudSync.canDownloadFromCloud && window.CloudSync.canDownloadFromCloud()));
          if (!stored && canDownload && window.CloudSync && typeof window.CloudSync.fetchFullImageBlob === 'function') {
            const b = await window.CloudSync.fetchFullImageBlob(h);
            if (hashToUrl.has(h)) stored = true;
            else if (b) { await putIdbImageSafe(h, b); await ensureLocalUrl(h); stored = true; }
          }
          if (!stored && canDownload && typeof window.cloudFetchImage === 'function') {
            const d = await window.cloudFetchImage(h);
            if (d) { await putIdbImageSafe(h, dataURLtoBlob(d)); await ensureLocalUrl(h); stored = true; }
          }
          if (!stored && canDownload && window.CloudSync && typeof window.CloudSync.fetchMissingImageBlob === 'function') {
            const b = await window.CloudSync.fetchMissingImageBlob(h);
            if (b) { await putIdbImageSafe(h, b); await ensureLocalUrl(h); }
          }
        }
        catch (e) { console.error(e); }
        if (!hashToUrl.has(h)) {
          lazyFailed.add(h);
          if (window.TakuImgSelfHeal && typeof window.TakuImgSelfHeal.onRefFailed === 'function') {
            window.TakuImgSelfHeal.onRefFailed(h);
          }
        }
        lazyBusy.delete(h); lazyWorkers--;
        clearTimeout(lazyRefresh);
        lazyRefresh = setTimeout(() => {
          const b = (typeof blockOrder !== 'undefined') ? replaceRefs(blockOrder) : 0;
          const c = (window.CCF && CCF.S && CCF.S.proj) ? replaceRefs(CCF.S.proj) : 0;
          if (c && window.CCF && CCF.S && CCF.S.ready) {
            if (typeof CCF.renderCenter === 'function') CCF.renderCenter();
            if (typeof CCF.renderProps === 'function') CCF.renderProps();
          }
          if (b) {
            if (typeof renderBlockUI === 'function') renderBlockUI();
            if (typeof renderPreview === 'function') renderPreview();
          }
        }, 300);
        drainLazy();
      })();
    }
  }
  function imgAttr(u) {
    u = String(u || '');
    if (u.startsWith('@img:')) {
      const h = u.slice(5);
      if (hashToUrl.has(h)) return `src="${escapeHTML(hashToUrl.get(h))}"`;
      return `src="${PLACEHOLDER}" data-ref="${escapeHTML(h)}"`;
    }
    return `src="${escapeHTML(imgSrc(u))}"`;
  }
  function imgThumbAttr(u) {
    u = String(u || '');
    if (u.startsWith('@img:')) {
      const h = u.slice(5);
      if (thumbMap.has(h)) return `src="${escapeHTML(thumbMap.get(h))}"`;
      return `src="${PLACEHOLDER}" data-thumb-ref="${escapeHTML(h)}"`;
    }
    return `src="${escapeHTML(thumbSrc(u))}"`;
  }
  if (typeof window !== 'undefined' && !window.imgAttr) window.imgAttr = imgAttr;
  if (typeof window !== 'undefined' && !window.imgThumbAttr) window.imgThumbAttr = imgThumbAttr;

  // ---- 高画質サムネイル世代管理 & バックグラウンド再生成マイグレーション ----
  const THUMBS_QUALITY_VER_CURRENT = 2;
  const THUMBS_QUALITY_LS_KEY = 'taku_thumbs_quality_ver';
  let _thumbsQualityVer = (() => {
    try { return Number(localStorage.getItem(THUMBS_QUALITY_LS_KEY) || 0) || 0; } catch (_) { return 0; }
  })();
  let _rebuildThumbsPromise = null;

  function setThumbsQualityVerLocal(v) {
    const num = Number(v) || 0;
    _thumbsQualityVer = num;
    try { localStorage.setItem(THUMBS_QUALITY_LS_KEY, String(num)); } catch (_) {}
  }

  window.getThumbQualityVer = () => _thumbsQualityVer;

  // 起動時に IndexedDB のサムネ世代を読み取ってメモリ・localStorage と同期
  setTimeout(() => {
    if (typeof idbGet !== 'function') return;
    idbGet('kv', 'thumbs_quality_ver').then(v => {
      const num = Number(v || 0) || 0;
      if (num !== _thumbsQualityVer) setThumbsQualityVerLocal(num);
    }).catch(() => {});
  }, 0);

  async function rebuildHighResThumbsAsync(opts) {
    const o = opts || {};
    if (_rebuildThumbsPromise) return await _rebuildThumbsPromise;

    const run = (async () => {
      const silent = !!o.silent;
      const force = !!o.force;
      if (typeof idbGet !== 'function' || typeof idbPut !== 'function') {
        return { skipped: true, total: 0, updated: 0, skippedNoSource: 0, failed: 0 };
      }
      if (!force) {
        const kvVer = Number(await idbGet('kv', 'thumbs_quality_ver').catch(() => 0) || 0);
        setThumbsQualityVerLocal(kvVer);
        if (kvVer >= THUMBS_QUALITY_VER_CURRENT) {
          return { skipped: true, total: 0, updated: 0, skippedNoSource: 0, failed: 0 };
        }
      }

      const hashSet = new Set();
      const collectRef = u => {
        if (typeof u !== 'string' || !u) return;
        if (u.startsWith('@img:')) {
          const h = u.slice(5).trim();
          if (h) hashSet.add(h);
        } else if (u.startsWith('blob:')) {
          const h = imgUrlToHash.get(u);
          if (h) hashSet.add(h);
        }
      };
      if (typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) {
        for (const sc of appState.scenarios) {
          if (!sc) continue;
          collectRef(sc.imageUrl);
          if (Array.isArray(sc.hoverImages)) {
            for (const hu of sc.hoverImages) collectRef(hu);
          }
        }
      }

      const hashes = [...hashSet];
      const total = hashes.length;
      let done = 0, updated = 0, skippedNoSource = 0, failed = 0;
      const CONCURRENCY = 2;
      let cursor = 0;

      const worker = async () => {
        while (cursor < hashes.length) {
          const h = hashes[cursor++];
          try {
            if (silent && window.TakuBgScheduler && typeof window.TakuBgScheduler.waitUntilIdle === 'function') {
              await window.TakuBgScheduler.waitUntilIdle(500);
            }
            const fullBlob = (typeof window.idbImageBlob === 'function')
              ? await window.idbImageBlob(h)
              : await idbGet('images', h);
            if (!fullBlob) {
              skippedNoSource++;
            } else {
              const tb = await makeThumb(fullBlob, {
                priority: silent ? 'low' : 'normal',
                key: 'rebuild-thumb:' + h
              });
              if (tb) {
                await idbPut('thumbs', h, tb);
                setThumbUrl(h, tb);
                updateThumbDom(h);
                updated++;
              } else {
                failed++;
              }
            }
          } catch (e) {
            failed++;
            logSoft('rebuildHighResThumb', e);
          }
          done++;
          if (typeof o.onProgress === 'function') {
            try { o.onProgress(done, total, { updated, skippedNoSource, failed }); } catch (_) {}
          }
          if (silent) {
            await new Promise(r => setTimeout(r, 16));
          }
        }
      };

      if (total > 0) {
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));
      }

      if (typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) {
        setThumbsQualityVerLocal(THUMBS_QUALITY_VER_CURRENT);
        try { await idbPut('kv', 'thumbs_quality_ver', THUMBS_QUALITY_VER_CURRENT); } catch (e) { logSoft('saveThumbsQualityVer', e); }
      }

      if (typeof window.refreshThumbDomAll === 'function') window.refreshThumbDomAll();
      if (updated > 0 && typeof renderDBView === 'function') {
        try { renderDBView(); } catch (e) { logSoft('rebuildThumbsRenderDB', e); }
      }
      if (updated > 0 && window.CloudSync) {
        try {
          if (typeof window.CloudSync.invalidateThumbFingerprintCache === 'function') {
            window.CloudSync.invalidateThumbFingerprintCache();
          }
          if (silent && typeof window.CloudSync.scheduleSync === 'function') {
            window.CloudSync.scheduleSync('thumbs_quality_upgrade');
          }
        } catch (e) { logSoft('rebuildThumbsCloudSync', e); }
      }
      return { skipped: false, total, updated, skippedNoSource, failed };
    })();

    _rebuildThumbsPromise = run;
    try { return await run; }
    finally { if (_rebuildThumbsPromise === run) _rebuildThumbsPromise = null; }
  }
  window.rebuildHighResThumbsAsync = rebuildHighResThumbsAsync;
  const lazyIO = ('IntersectionObserver' in window) ? new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    lazyIO.unobserve(e.target);
    if (e.target.dataset.thumbRef) requestThumb(e.target.dataset.thumbRef);
    else if (e.target.dataset.ref) requestImage(e.target.dataset.ref);
  }), { rootMargin: '300px' }) : null;
  let lazyMOTimer = null;
  const scanLazyImages = () => {
    lazyMOTimer = null;
    document.querySelectorAll('img[data-ref]:not([data-obs]), img[data-thumb-ref]:not([data-obs])').forEach(i => {
      i.dataset.obs = '1';
      if (lazyIO) lazyIO.observe(i);
      else if (i.dataset.thumbRef) requestThumb(i.dataset.thumbRef);
      else requestImage(i.dataset.ref);
    });
  };
  const lazyMO = new MutationObserver(() => {
    if (lazyMOTimer) clearTimeout(lazyMOTimer);
    lazyMOTimer = setTimeout(scanLazyImages, 80);
  });
  const startLazyMO = () => lazyMO.observe(document.body, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startLazyMO); else startLazyMO();

  function toast(msg, kind) {
    msg = String(msg); kind = kind || (/^(❌|⚠️)/.test(msg) ? 'error' : /^✅/.test(msg) ? 'success' : 'info');
    let box = document.getElementById('toast-box');
    if (!box) { box = document.createElement('div'); box.id = 'toast-box'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'toast toast-' + kind; t.textContent = msg; t.onclick = () => t.remove(); box.appendChild(t);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => t.remove(), kind === 'error' ? 7000 : 3000);
  }
  let dragFrom = null;
  function enhanceSortable(container) {
    [...container.children].forEach((item, idx) => {
      const hd = item.querySelector('.sortable-header'); if (!hd) return;
      const h = document.createElement('span'); h.className = 'drag-handle'; h.textContent = '⠿'; h.title = 'ドラッグで並べ替え'; h.draggable = true;
      h.addEventListener('dragstart', e => { dragFrom = idx; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'block'); try { e.dataTransfer.setDragImage(item, 20, 20); } catch (x) { logSoft('enhanceSortable', x); } item.classList.add('dragging'); });
      h.addEventListener('dragend', () => { dragFrom = null; container.querySelectorAll('.dragging,.drag-over-top,.drag-over-bottom').forEach(x => x.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom')); });
      h.addEventListener('click', e => e.stopPropagation()); hd.prepend(h);
      const before = e => { const r = item.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; };
      item.addEventListener('dragover', e => { if (dragFrom === null) return; e.preventDefault(); e.stopPropagation(); const b = before(e); item.classList.toggle('drag-over-top', b); item.classList.toggle('drag-over-bottom', !b); });
      item.addEventListener('dragleave', () => item.classList.remove('drag-over-top', 'drag-over-bottom'));
      item.addEventListener('drop', e => {
        if (dragFrom === null) return; e.preventDefault(); e.stopPropagation();
        const from = dragFrom; dragFrom = null; let to = idx + (before(e) ? 0 : 1); if (to > from) to--;
        if (to !== from) { if (window.AppHistory) window.AppHistory.checkpoint('ブロック並べ替え'); const t = blockOrder.splice(from, 1)[0]; blockOrder.splice(to, 0, t); renderBlockUI(); renderPreview(); }
      });
    });
  }


  // ---- 画像データの SHA-256 ハッシュ（名前が違っても中身が同一の画像を判定するための共通ユーティリティ） ----
  // window.ImageSha.ofSource(src, owner)  : data: / blob: / @img: / file パス / file: URL の画像ソース → hex（取得不可は ''）
  // window.ImageSha.ofItem(item)          : { dataUrl | path } を持つ素材オブジェクト用（結果は WeakMap にキャッシュ）
  (function () {
    const itemCache = new WeakMap();      // item → { src, sha }
    const pathCache = new Map();          // path|mtime → sha
    const srcCache = new Map();           // 短いsrc → sha（LRU 簡易）
    const toHex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    async function digest(bytes) {
      try {
        if (window.crypto && crypto.subtle) return toHex(await crypto.subtle.digest('SHA-256', bytes));
      } catch (_) { }
      try { if (window.CloudCodec && CloudCodec.sha256Hex) return String(await CloudCodec.sha256Hex(bytes)).toLowerCase(); } catch (_) { }
      try { return require('crypto').createHash('sha256').update(Buffer.from(bytes)).digest('hex'); } catch (_) { }
      return '';
    }
    function dataUrlBytes(u) {
      const i = u.indexOf(',');
      if (i < 0) return null;
      const meta = u.slice(0, i), body = u.slice(i + 1);
      if (/;base64/i.test(meta)) {
        const bin = atob(body), arr = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
        return arr;
      }
      return new TextEncoder().encode(decodeURIComponent(body));
    }
    async function bytesOfSource(src) {
      const u = String(src || '');
      if (!u) return null;
      if (u.startsWith('data:')) return dataUrlBytes(u);
      let hashKey = '';
      if (u.startsWith('@img:')) hashKey = u.slice(5);
      else if (/^blob:/i.test(u)) hashKey = imgUrlToHash.get(u) || '';
      if (hashKey) {
        try { const b = await idbGet('images', hashKey); if (b) return new Uint8Array(await b.arrayBuffer()); } catch (_) { }
      }
      if (/^(?:blob:|https?:|file:)/i.test(u)) {
        try { const r = await fetch(u); if (r.ok) return new Uint8Array(await r.arrayBuffer()); } catch (_) { }
        return null;
      }
      if (u.startsWith('@img:') || /^cloud-asset:/i.test(u)) return null;
      try {
        if (typeof fs !== 'undefined' && fs.promises) {
          const st = await fs.promises.stat(u);
          return new Uint8Array(await fs.promises.readFile(u));
        }
      } catch (_) { }
      return null;
    }
    async function ofSource(src) {
      const u = String(src || '');
      if (!u) return '';
      const ck = u.length <= 400 ? u : '';
      if (ck && srcCache.has(ck)) return srcCache.get(ck);
      let sha = '';
      try {
        const bytes = await bytesOfSource(u);
        if (bytes && bytes.length) sha = await digest(bytes);
      } catch (_) { sha = ''; }
      if (ck && sha) { srcCache.set(ck, sha); if (srcCache.size > 400) srcCache.delete(srcCache.keys().next().value); }
      return sha;
    }
    async function ofItem(item) {
      if (!item) return '';
      const src = String(item.dataUrl || item.path || '');
      if (!src) return '';
      const hit = itemCache.get(item);
      if (hit && hit.src === src) return hit.sha;
      let sha = '';
      if (item.dataUrl) sha = await ofSource(item.dataUrl);
      else {
        let mt = 0;
        try { if (typeof fs !== 'undefined' && fs.statSync) mt = fs.statSync(item.path).mtimeMs || 0; } catch (_) { }
        const k = item.path + '|' + mt;
        if (pathCache.has(k)) sha = pathCache.get(k);
        else { sha = await ofSource(item.path); if (sha) pathCache.set(k, sha); }
      }
      if (sha) itemCache.set(item, { src, sha });
      return sha;
    }
    window.ImageSha = { ofSource, ofItem, ofBytes: async bytes => digest(bytes) };
  })();

  // ---- ギャラリー系 <img> の onerror セルフヒーリング（代替ソース1回自動切替 → 未取得プレースホルダー表示） ----
  (function () {
    const SCOPE_SELECTOR = '#galleryTab, #scenarioGallery, .gal-picker, .sd-modal, .ccf-am-modal, .gal-detail-ov';
    const VIRTUAL_RE = /^(?:cloud-asset:|idb-asset:|doc-text:|missing-doc:|zipview:|https?:|data:|blob:)/i;

    function ensureFallbackStyle() {
      if (typeof document === 'undefined' || !document.head || document.getElementById('taku-img-fallback-style')) return;
      const st = document.createElement('style');
      st.id = 'taku-img-fallback-style';
      st.textContent = `
        .gal-img-fallback {
          width: 100%;
          height: 100%;
          min-height: 68px;
          padding: 6px;
          box-sizing: border-box;
          border-radius: 6px;
          background: rgba(128, 128, 128, 0.14);
          border: 1px dashed rgba(128, 128, 128, 0.35);
          color: var(--text-sub, #9ca3af);
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          text-align: center;
          overflow: hidden;
          user-select: none;
        }
        .gal-img-fallback .gal-fb-ico { font-size: 1.25rem; line-height: 1; }
        .gal-img-fallback .gal-fb-badge {
          font-size: 0.68rem;
          font-weight: 700;
          padding: 1px 6px;
          border-radius: 999px;
          background: rgba(245, 158, 11, 0.18);
          color: #f59e0b;
          white-space: nowrap;
        }
        .gal-img-fallback .gal-fb-name {
          font-size: 0.7rem;
          line-height: 1.2;
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          opacity: 0.9;
        }
        .gal-folder-thumb .gal-img-fallback { min-height: 48px; padding: 4px; }
        .sd-thumbs .gal-img-fallback { min-height: 58px; min-width: 68px; }
        .sd-common-thumb.gal-img-fallback { width: 44px; height: 44px; min-height: 44px; padding: 2px; }
        .sd-common-thumb.gal-img-fallback .gal-fb-name { display: none; }
      `;
      document.head.appendChild(st);
    }

    function replaceWithPlaceholder(img) {
      if (!img || !img.isConnected || img.dataset.healDone === '1') return;
      img.dataset.healDone = '1';
      if (img.classList && img.classList.contains('thumb-blur-bg')) {
        img.style.display = 'none';
        return;
      }
      ensureFallbackStyle();
      const name = String(img.dataset.fbName || img.dataset.sdZoom || img.getAttribute('alt') || '').trim();
      const ph = document.createElement('div');
      const keepCls = [];
      if (img.classList && img.classList.contains('sd-trailer')) keepCls.push('sd-trailer');
      if (img.classList && img.classList.contains('sd-common-thumb')) keepCls.push('sd-common-thumb');
      if (img.classList && img.classList.contains('gal-detail-img')) keepCls.push('gal-detail-img');
      keepCls.push('gal-img-fallback');
      ph.className = keepCls.join(' ');
      ph.title = name ? `${name}（🖼️ 未取得）` : '🖼️ 未取得';
      const ico = document.createElement('span');
      ico.className = 'gal-fb-ico';
      ico.textContent = '🖼️';
      const badge = document.createElement('span');
      badge.className = 'gal-fb-badge';
      badge.textContent = '未取得';
      ph.appendChild(ico);
      ph.appendChild(badge);
      if (name) {
        const nmEl = document.createElement('span');
        nmEl.className = 'gal-fb-name';
        nmEl.textContent = name;
        ph.appendChild(nmEl);
      }
      try { img.replaceWith(ph); } catch (_) {}
    }

    function toFileUrlSafe(p) {
      if (!p || VIRTUAL_RE.test(p)) return '';
      if (typeof IS_ELECTRON === 'undefined' || !IS_ELECTRON) return '';
      try { return require('url').pathToFileURL(p).href; } catch (_) { return ''; }
    }

    function handleImageFailure(img) {
      if (!img || img.tagName !== 'IMG' || !img.isConnected) return;
      if (!img.closest || !img.closest(SCOPE_SELECTOR)) return;
      if (img.dataset.healDone === '1') return;
      if (img.dataset.healTried === '1') {
        replaceWithPlaceholder(img);
        return;
      }
      img.dataset.healTried = '1';
      img.removeAttribute('data-thumb-path');

      const curAttr = String(img.getAttribute('src') || '');
      const curUrl = String(img.currentSrc || img.src || '');
      const fbData = String(img.dataset.fbData || '');
      const fbPath = String(img.dataset.fbPath || '');
      const fbCloud = String(img.dataset.fbCloud || '');

      // ① 同一アイテムに別の有効ソース（dataUrl ⇔ path ⇔ cloudSha）があれば1回だけ自動切替
      if (fbData) {
        if (fbData.startsWith('@img:')) {
          const h = fbData.slice(5);
          const localU = h ? (hashToUrl.get(h) || '') : '';
          if (localU && localU !== curAttr && localU !== curUrl) {
            img.src = localU;
            return;
          }
          if (h && !img.dataset.ref && typeof window.ensureLocalImageByHash === 'function') {
            img.src = PLACEHOLDER;
            img.dataset.ref = h;
            window.ensureLocalImageByHash(h).then(ok => {
              if (!img.isConnected || img.dataset.healDone === '1') return;
              const u = ok ? (hashToUrl.get(h) || '') : '';
              if (u) {
                img.src = u;
                img.removeAttribute('data-ref');
              } else {
                replaceWithPlaceholder(img);
              }
            }).catch(() => { if (img.isConnected) replaceWithPlaceholder(img); });
            return;
          }
        } else if (fbData !== curAttr && fbData !== curUrl) {
          img.src = fbData;
          return;
        }
      }

      if (fbPath) {
        if (window.WebBridge && WebBridge.isAssetRef && WebBridge.isAssetRef(fbPath)) {
          const peeked = (WebBridge.peekAssetUrl && WebBridge.peekAssetUrl(fbPath)) || '';
          if (peeked && peeked !== curAttr && peeked !== curUrl) {
            img.src = peeked;
            return;
          }
          if (typeof WebBridge.getAssetUrl === 'function' && !img.dataset.idbAsset) {
            img.src = PLACEHOLDER;
            img.dataset.idbAsset = fbPath;
            WebBridge.getAssetUrl(fbPath).then(u => {
              if (!img.isConnected || img.dataset.healDone === '1') return;
              if (u && u !== curUrl) {
                img.src = u;
                img.removeAttribute('data-idb-asset');
              } else {
                replaceWithPlaceholder(img);
              }
            }).catch(() => { if (img.isConnected) replaceWithPlaceholder(img); });
            return;
          }
        } else {
          const fu = toFileUrlSafe(fbPath);
          if (fu && fu !== curAttr && fu !== curUrl) {
            img.src = fu;
            return;
          }
        }
      }

      if (fbCloud && !img.dataset.cloudAsset && window.CloudSync && typeof CloudSync.readCloudAssetBytes === 'function') {
        img.src = PLACEHOLDER;
        img.dataset.cloudAsset = fbCloud;
        CloudSync.readCloudAssetBytes(fbCloud, { download: true }).then(u8 => {
          if (!img.isConnected || img.dataset.healDone === '1') return;
          if (u8 && u8.length) {
            const parsed = CloudSync.parseCloudAssetRef ? CloudSync.parseCloudAssetRef(fbCloud) : null;
            const mime = (window.WebBridge && parsed && WebBridge.mimeFromName && parsed.name) ? WebBridge.mimeFromName(parsed.name) : 'image/webp';
            img.src = URL.createObjectURL(new Blob([u8], { type: mime || 'image/webp' }));
            img.removeAttribute('data-cloud-asset');
          } else {
            replaceWithPlaceholder(img);
          }
        }).catch(() => { if (img.isConnected) replaceWithPlaceholder(img); });
        return;
      }

      replaceWithPlaceholder(img);
    }

    function onDocImgError(e) {
      const img = e && e.target;
      if (!img || img.tagName !== 'IMG' || !img.isConnected) return;
      if (!img.closest || !img.closest(SCOPE_SELECTOR)) return;
      const curAttr = String(img.getAttribute('src') || '');
      if (curAttr === PLACEHOLDER && (img.dataset.ref || img.dataset.thumbRef || img.dataset.cloudAsset || img.dataset.idbAsset)) {
        return;
      }
      handleImageFailure(img);
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('error', onDocImgError, true);
    }

    window.TakuImgSelfHeal = {
      handleError: handleImageFailure,
      showPlaceholder: replaceWithPlaceholder,
      onRefFailed: h => {
        if (!h || typeof document === 'undefined') return;
        const escH = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(h) : h;
        document.querySelectorAll(`img[data-ref="${escH}"]`).forEach(img => {
          if (img.closest && img.closest(SCOPE_SELECTOR)) handleImageFailure(img);
        });
      },
      onThumbRefFailed: h => {
        if (!h || typeof document === 'undefined') return;
        const escH = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(h) : h;
        document.querySelectorAll(`img[data-thumb-ref="${escH}"]`).forEach(img => {
          if (img.closest && img.closest(SCOPE_SELECTOR)) handleImageFailure(img);
        });
      }
    };
  })();
