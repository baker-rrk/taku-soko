/* ccf_main.js — ココフォリア特化ツールの「メインプロセス側」
 *   1. _TRPG_Data（データ保存用ルート）の自動作成
 *   2. 独自プロトコル zipview://<zipId>/<エントリのパス> … ZIP の中の画像・音声を解凍せずにそのまま表示する
 *   3. ネイティブの「開く」ダイアログ（ccf:pick）
 *   4. PDF ビューアの別ウィンドウ（ポップアウト）とメイン画面の IPC 中継
 *        メイン画面 ──ccf:popout──▶ [main] ──ccf:pdf-open──▶ ポップアウト
 *        ポップアウト ──ccf:extract / ccf:pdf-state──▶ [main] ──(同名)──▶ メイン画面（抽出テキストがメイン側のバッファへ入る）
 *        ポップアウトを閉じる ─▶ メイン画面へ ccf:popout-closed（PDF をメイン側のビューアへ戻す）          */
'use strict';
const { BrowserWindow, ipcMain, dialog, protocol, shell } = require('electron');
const { Readable } = require('stream');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), zlib = require('zlib');
const zipStore = require('./zip_store.js');

const DATA_SUBDIRS = [path.join('ccfolia', 'projects'), path.join('ccfolia', 'exports')];

// ---- 非同期FS・SHA-256・ID3バッチIPC用ユーティリティ（メインプロセス実行・UIスレッド完全分離） ----
const ID3_GENRES = 'Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,AlternRock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychadelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock'.split(',');
const ID3_SYS_COMM_DESC = /^(?:iTunNORM|iTunPGAP|iTunSMPB|iTunes_CDDB|replaygain_|MusicMatch|UFID|PRIV|WXXX|Encoding)/i;
const DEFAULT_SKIP_DIRS = new Set(['node_modules', '_trpg_data', '__macosx', '.git']);

async function runWithConcurrency(items, limit, worker) {
  const arr = Array.isArray(items) ? items : [];
  if (!arr.length) return;
  const maxConc = Math.max(1, Math.min(Number(limit) || 8, arr.length));
  let idx = 0;
  const runners = [];
  for (let i = 0; i < maxConc; i++) {
    runners.push((async () => {
      while (idx < arr.length) {
        const cur = idx++;
        try {
          await worker(arr[cur], cur);
        } catch (_) { /* 個別エラーはスキップ */ }
      }
    })());
  }
  await Promise.all(runners);
}

async function scanDirAsync(opts) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const rawRoot = String(o.rootPath || '').trim();
  if (!rawRoot) return [];
  const rootPath = path.resolve(rawRoot);
  try {
    const st = await fs.promises.stat(rootPath);
    if (!st.isDirectory()) return [];
  } catch (_) {
    return [];
  }

  const maxDepth = Number.isFinite(Number(o.maxDepth)) ? Math.max(0, Math.min(16, Number(o.maxDepth))) : 8;
  const maxFiles = Number.isFinite(Number(o.maxFiles)) ? Math.max(1, Number(o.maxFiles)) : 50000;
  const includeMeta = o.includeMeta !== false;
  const includeDirs = !!o.includeDirs;
  const extSet = (Array.isArray(o.exts) && o.exts.length)
    ? new Set(o.exts.map(e => {
        const s = String(e || '').trim().toLowerCase();
        return s ? (s.startsWith('.') ? s : '.' + s) : '';
      }).filter(Boolean))
    : null;
  const skipSet = new Set(DEFAULT_SKIP_DIRS);
  if (Array.isArray(o.skipDirs)) {
    for (const d of o.skipDirs) {
      const s = String(d || '').trim().toLowerCase();
      if (s) skipSet.add(s);
    }
  }

  const collected = [];
  const needStat = [];
  const visitedDirs = new Set([process.platform === 'win32' ? rootPath.toLowerCase() : rootPath]);
  let fileCount = 0;

  let levelQueue = [{ dir: rootPath, depth: 0 }];
  while (levelQueue.length && fileCount < maxFiles) {
    const nextQueue = [];
    const symlinkChecks = [];

    await runWithConcurrency(levelQueue, 8, async ({ dir, depth }) => {
      if (fileCount >= maxFiles) return;
      let entries;
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (_) {
        return;
      }
      for (const ent of entries) {
        if (fileCount >= maxFiles) break;
        const name = ent.name || '';
        if (!name || name.startsWith('.') || name === 'desktop.ini' || name === 'Thumbs.db' || /^~\$/.test(name)) continue;
        const full = path.join(dir, name);
        const relPath = path.relative(rootPath, full).replace(/\\/g, '/');
        const folderRaw = path.dirname(relPath);
        const folder = (!folderRaw || folderRaw === '.') ? '' : folderRaw.replace(/\\/g, '/');

        if (ent.isDirectory()) {
          if (skipSet.has(name.toLowerCase())) continue;
          if (includeDirs) {
            const item = { path: full, relPath, name, ext: '', size: 0, mtimeMs: 0, folder, isDir: true };
            collected.push(item);
            if (includeMeta) needStat.push(item);
          }
          if (depth < maxDepth) {
            const key = process.platform === 'win32' ? full.toLowerCase() : full;
            if (!visitedDirs.has(key)) {
              visitedDirs.add(key);
              nextQueue.push({ dir: full, depth: depth + 1 });
            }
          }
        } else if (ent.isFile()) {
          const ext = path.extname(name).toLowerCase();
          if (extSet && !extSet.has(ext)) continue;
          const item = includeDirs
            ? { path: full, relPath, name, ext, size: 0, mtimeMs: 0, folder, isDir: false }
            : { path: full, relPath, name, ext, size: 0, mtimeMs: 0, folder };
          collected.push(item);
          if (includeMeta) needStat.push(item);
          fileCount++;
        } else if (ent.isSymbolicLink()) {
          symlinkChecks.push({ full, relPath, name, folder, depth });
        }
      }
    });

    if (symlinkChecks.length && fileCount < maxFiles) {
      await runWithConcurrency(symlinkChecks, 8, async (sc) => {
        if (fileCount >= maxFiles) return;
        try {
          const st = await fs.promises.stat(sc.full);
          if (st.isDirectory()) {
            if (skipSet.has(sc.name.toLowerCase())) return;
            if (includeDirs) {
              collected.push({
                path: sc.full, relPath: sc.relPath, name: sc.name, ext: '',
                size: 0, mtimeMs: Number(st.mtimeMs || 0), folder: sc.folder, isDir: true
              });
            }
            if (sc.depth < maxDepth) {
              let real = sc.full;
              try { real = await fs.promises.realpath(sc.full); } catch (_) { }
              const key = process.platform === 'win32' ? real.toLowerCase() : real;
              if (!visitedDirs.has(key)) {
                visitedDirs.add(key);
                nextQueue.push({ dir: sc.full, depth: sc.depth + 1 });
              }
            }
          } else if (st.isFile()) {
            const ext = path.extname(sc.name).toLowerCase();
            if (extSet && !extSet.has(ext)) return;
            const item = includeDirs
              ? { path: sc.full, relPath: sc.relPath, name: sc.name, ext, size: Number(st.size || 0), mtimeMs: Number(st.mtimeMs || 0), folder: sc.folder, isDir: false }
              : { path: sc.full, relPath: sc.relPath, name: sc.name, ext, size: Number(st.size || 0), mtimeMs: Number(st.mtimeMs || 0), folder: sc.folder };
            collected.push(item);
            fileCount++;
          }
        } catch (_) { /* 壊れたシンボリックリンク等はスキップ */ }
      });
    }

    levelQueue = nextQueue;
  }

  if (includeMeta && needStat.length) {
    const failed = new Set();
    await runWithConcurrency(needStat, 8, async (item) => {
      try {
        const st = await fs.promises.stat(item.path);
        item.size = st.isDirectory() ? 0 : Number(st.size || 0);
        item.mtimeMs = Number(st.mtimeMs || 0);
      } catch (_) {
        failed.add(item);
      }
    });
    if (failed.size) {
      return collected.filter(it => !failed.has(it));
    }
  }
  return collected;
}

async function pathsExistsBatch(rawPaths) {
  const list = Array.isArray(rawPaths) ? rawPaths : (rawPaths && Array.isArray(rawPaths.paths) ? rawPaths.paths : []);
  const out = {};
  const unique = [];
  const seen = new Set();
  for (const p of list) {
    if (typeof p !== 'string') continue;
    const s = p.trim();
    if (!s || seen.has(p)) continue;
    seen.add(p);
    unique.push(p);
  }
  await runWithConcurrency(unique, 16, async (p) => {
    try {
      await fs.promises.access(p, fs.constants.F_OK);
      out[p] = true;
    } catch (_) {
      out[p] = false;
    }
  });
  return out;
}

function hashFileSha256(filePath) {
  return new Promise((resolve) => {
    const fp = typeof filePath === 'string' ? filePath.trim() : String((filePath && filePath.filePath) || '').trim();
    if (!fp) return resolve('');
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };
    try {
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(fp, { highWaterMark: 256 * 1024 });
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => done(hash.digest('hex').toLowerCase()));
      stream.on('error', () => done(''));
    } catch (_) {
      done('');
    }
  });
}

function decodeId3Text(b) {
  if (!b || !b.length) return '';
  const enc = b[0], d = b.subarray(1);
  let s;
  if (enc === 1 || enc === 2) {
    let x = Buffer.from(d);
    if (x[0] === 0xFE && x[1] === 0xFF) { x = x.subarray(2); if (x.length % 2) x = x.subarray(0, -1); x.swap16(); }
    else if (x[0] === 0xFF && x[1] === 0xFE) x = x.subarray(2);
    else if (enc === 2) { if (x.length % 2) x = x.subarray(0, -1); x.swap16(); }
    s = x.toString('utf16le');
  } else {
    s = enc === 3 ? d.toString('utf8') : d.toString('latin1');
  }
  return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+$/g, '').replace(/\0/g, ';').trim();
}

function decodeId3Comment(b) {
  if (!b || b.length < 5) return '';
  const enc = b[0], rest = b.subarray(4), wide = enc === 1 || enc === 2;
  let i = -1;
  for (let k = 0; k < rest.length; k += wide ? 2 : 1) {
    if (rest[k] === 0 && (!wide || rest[k + 1] === 0)) { i = k; break; }
  }
  const descRaw = i < 0 ? Buffer.alloc(0) : rest.subarray(0, i);
  const desc = decodeId3Text(Buffer.concat([Buffer.from([enc]), descRaw]));
  if (desc && ID3_SYS_COMM_DESC.test(desc)) return '';
  const text = i < 0 ? rest : rest.subarray(i + (wide ? 2 : 1));
  return decodeId3Text(Buffer.concat([Buffer.from([enc]), text]));
}

async function readSingleAudioId3(filePath) {
  const out = { title: '', artist: '', album: '', genre: '', comment: '' };
  const comments = [];
  let fh = null;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const st = await fh.stat();
    if (!st.isFile() || st.size <= 0) return out;
    const h = Buffer.alloc(10);
    if (st.size >= 10) {
      await fh.read(h, 0, 10, 0);
      if (h.toString('latin1', 0, 3) === 'ID3') {
        const ver = h[3];
        const size = ((h[6] & 127) << 21) | ((h[7] & 127) << 14) | ((h[8] & 127) << 7) | (h[9] & 127);
        const len = Math.max(0, Math.min(size, 1024 * 1024, st.size - 10));
        if (len > 0) {
          const b = Buffer.alloc(len);
          const rr = await fh.read(b, 0, len, 10);
          const actualLen = rr.bytesRead || 0;
          const idl = ver === 2 ? 3 : 4;
          const hl = ver === 2 ? 6 : 10;
          const map = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TCON: 'genre', TCO: 'genre' };
          let o = 0;
          while (o + hl <= actualLen) {
            const id = b.toString('latin1', o, o + idl);
            if (!/^[A-Z0-9]+$/.test(id)) break;
            const sz = ver === 2
              ? (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5]
              : ver === 4
                ? ((b[o + 4] & 127) << 21) | ((b[o + 5] & 127) << 14) | ((b[o + 6] & 127) << 7) | (b[o + 7] & 127)
                : b.readUInt32BE(o + 4);
            if (sz <= 0 || o + hl + sz > actualLen) break;
            const d = b.subarray(o + hl, o + hl + sz);
            o += hl + sz;
            if (map[id]) {
              const v = decodeId3Text(d);
              if (v && !out[map[id]]) out[map[id]] = v;
            } else if (id === 'COMM' || id === 'COM') {
              const c = decodeId3Comment(d);
              if (c) comments.push(c);
            }
          }
        }
      }
    }
    if (st.size >= 128) {
      const t = Buffer.alloc(128);
      const rr = await fh.read(t, 0, 128, st.size - 128);
      if ((rr.bytesRead || 0) >= 128 && t.toString('latin1', 0, 3) === 'TAG') {
        const s = (a, z) => t.toString('latin1', a, z).replace(/\0.*$/, '').trim();
        out.title = out.title || s(3, 33);
        out.artist = out.artist || s(33, 63);
        out.album = out.album || s(63, 93);
        const c1 = s(97, 127);
        if (c1) comments.push(c1);
        if (!out.genre && t[127] < ID3_GENRES.length) out.genre = ID3_GENRES[t[127]];
      }
    }
  } catch (_) {
    /* 個別ファイル読取失敗は無視して空タグを返す */
  } finally {
    if (fh) { try { await fh.close(); } catch (_) { } }
  }
  out.comment = comments.join(' ').trim();
  out.genre = out.genre
    .replace(/\((\d{1,3})\)/g, (_m, n) => (ID3_GENRES[+n] ? ID3_GENRES[+n] + ';' : ''))
    .replace(/\((RX|CR)\)/g, '')
    .replace(/^\d{1,3}$/, n => ID3_GENRES[+n] || '')
    .replace(/;+$/, '');
  return out;
}

async function readAudioId3Batch(rawPaths) {
  const list = Array.isArray(rawPaths) ? rawPaths : (rawPaths && Array.isArray(rawPaths.filePaths) ? rawPaths.filePaths : []);
  const out = {};
  const unique = [];
  const seen = new Set();
  for (const p of list) {
    if (typeof p !== 'string' || !p.trim() || seen.has(p)) continue;
    seen.add(p);
    unique.push(p);
  }
  await runWithConcurrency(unique, 8, async (fp) => {
    out[fp] = await readSingleAudioId3(fp);
  });
  return out;
}

// ---- 非同期 GZIP / ZIP パック・展開（zlib スレッドプール + チャンク譲歩） ----
const ZIP_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function yieldImmediate() {
  return new Promise(resolve => setImmediate(resolve));
}

function toNodeBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  return Buffer.from(input || []);
}

async function crc32Chunked(buf) {
  let c = 0xFFFFFFFF;
  const CHUNK = 2 * 1024 * 1024;
  for (let off = 0; off < buf.length; off += CHUNK) {
    const end = Math.min(buf.length, off + CHUNK);
    for (let i = off; i < end; i++) {
      c = ZIP_CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    }
    if (end < buf.length) await yieldImmediate();
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function gzipCompressAsync(input) {
  const buf = toNodeBuffer(input);
  return new Promise((resolve, reject) => {
    zlib.gzip(buf, (err, res) => err ? reject(err) : resolve(res));
  });
}

function gzipDecompressAsync(input) {
  const buf = toNodeBuffer(input);
  if (buf.length < 2 || buf[0] !== 0x1f || buf[1] !== 0x8b) return Promise.resolve(buf);
  return new Promise((resolve, reject) => {
    zlib.gunzip(buf, (err, res) => err ? reject(err) : resolve(res));
  });
}

function deflateRawAsync(buf, level = 6) {
  return new Promise((resolve, reject) => {
    zlib.deflateRaw(buf, { level }, (err, res) => err ? reject(err) : resolve(res));
  });
}

function inflateRawAsync(buf) {
  return new Promise((resolve, reject) => {
    zlib.inflateRaw(buf, (err, res) => err ? reject(err) : resolve(res));
  });
}

function dosDateTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF,
    date: (((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF
  };
}

function safeZipEntryName(n) {
  const s = String(n == null ? '' : n).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!s || s.split('/').some(p => p === '..')) throw new Error('ZIPに入れられないファイル名です: ' + n);
  return s;
}

async function writeHandleAll(fh, buf) {
  let off = 0;
  while (off < buf.length) {
    const r = await fh.write(buf, off, buf.length - off);
    if (!r || !r.bytesWritten) throw new Error('ZIP書き込みに失敗しました');
    off += r.bytesWritten;
  }
}

async function packZipAsync(payload) {
  const o = (payload && typeof payload === 'object') ? payload : {};
  const list = Array.isArray(o.entries) ? o.entries : [];
  if (list.length > 65534) throw new Error('エントリが多すぎます（' + list.length + '）');
  const outFile = o.outFile ? path.resolve(String(o.outFile)) : '';
  const storeAll = !!o.storeAll;
  const now = dosDateTime(o.mtime ? new Date(o.mtime) : new Date());

  const central = [];
  const seen = new Set();
  const parts = outFile ? null : [];
  let offset = 0;
  let fh = null;
  let tmpFile = '';
  let writeOk = false;

  try {
    if (outFile) {
      await fs.promises.mkdir(path.dirname(outFile), { recursive: true });
      tmpFile = outFile + '.tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      fh = await fs.promises.open(tmpFile, 'w');
    }

    for (let idx = 0; idx < list.length; idx++) {
      const e = list[idx] || {};
      const name = safeZipEntryName(e.name);
      const key = name.toLowerCase();
      if (seen.has(key)) throw new Error('ZIP内のファイル名が重複しています: ' + name);
      seen.add(key);

      let raw = null;
      if (e.data !== undefined && e.data !== null) {
        raw = toNodeBuffer(e.data);
      } else if (e.filePath) {
        raw = await fs.promises.readFile(String(e.filePath));
      } else {
        raw = Buffer.alloc(0);
      }
      if (raw.length >= 0xFFFFFFFF) throw new Error('4GB以上のファイルは入れられません: ' + name);

      const crc = await crc32Chunked(raw);
      let body = raw;
      let method = 0;
      if (!e.store && !storeAll && raw.length >= 64) {
        try {
          const z = await deflateRawAsync(raw, 6);
          if (z && z.length < raw.length) {
            body = z;
            method = 8;
          }
        } catch (_) { /* 圧縮失敗時は無圧縮(store)へフォールバック */ }
      }

      const nameBuf = Buffer.from(name, 'utf8');
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(0x0800, 6);
      h.writeUInt16LE(method, 8);
      h.writeUInt16LE(now.time, 10);
      h.writeUInt16LE(now.date, 12);
      h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(body.length, 18);
      h.writeUInt32LE(raw.length, 22);
      h.writeUInt16LE(nameBuf.length, 26);
      h.writeUInt16LE(0, 28);

      if (fh) {
        await writeHandleAll(fh, h);
        await writeHandleAll(fh, nameBuf);
        if (body.length) await writeHandleAll(fh, body);
      } else {
        parts.push(h, nameBuf);
        if (body.length) parts.push(body);
      }

      central.push({ nameBuf, method, crc, csize: body.length, usize: raw.length, offset });
      offset += 30 + nameBuf.length + body.length;
      if (offset >= 0xFFFFFFFF) throw new Error('ZIPが4GBを超えます');

      raw = null;
      if ((idx & 3) === 3) await yieldImmediate();
    }

    const cdStart = offset;
    let cdSize = 0;
    for (const c of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(c.method, 10);
      h.writeUInt16LE(now.time, 12);
      h.writeUInt16LE(now.date, 14);
      h.writeUInt32LE(c.crc, 16);
      h.writeUInt32LE(c.csize, 20);
      h.writeUInt32LE(c.usize, 24);
      h.writeUInt16LE(c.nameBuf.length, 28);
      h.writeUInt32LE(c.offset, 42);
      if (fh) {
        await writeHandleAll(fh, h);
        await writeHandleAll(fh, c.nameBuf);
      } else {
        parts.push(h, c.nameBuf);
      }
      cdSize += 46 + c.nameBuf.length;
    }

    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdStart, 16);

    const totalBytes = cdStart + cdSize + 22;
    if (fh) {
      await writeHandleAll(fh, end);
      await fh.close();
      fh = null;
      await fs.promises.rename(tmpFile, outFile);
      writeOk = true;
      return { ok: true, bytes: totalBytes, count: central.length, path: outFile };
    }

    parts.push(end);
    const outBuf = Buffer.concat(parts, totalBytes);
    parts.length = 0;
    return { ok: true, bytes: totalBytes, count: central.length, buffer: outBuf };
  } finally {
    if (fh) { try { await fh.close(); } catch (_) {} }
    if (tmpFile && !writeOk) { try { await fs.promises.unlink(tmpFile); } catch (_) {} }
  }
}

async function unpackZipAsync(payload) {
  const o = (payload && typeof payload === 'object') ? payload : {};
  let buf = null;
  if (o.zipPath) {
    buf = await fs.promises.readFile(String(o.zipPath));
  } else if (o.zipBytes != null) {
    buf = toNodeBuffer(o.zipBytes);
  }
  if (!buf || !buf.length) throw new Error('ZIPデータを読み込めません');

  let eocd = -1;
  const minOff = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('有効なZIPファイルではありません');

  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOff = buf.readUInt32LE(eocd + 16);
  const tdUtf8 = new TextDecoder('utf-8', { fatal: false });
  let tdSjis = null;
  try { tdSjis = new TextDecoder('shift_jis'); } catch (_) {}

  const filterNames = (Array.isArray(o.entryNames) && o.entryNames.length) ? new Set(o.entryNames) : null;
  const entriesOnly = !!o.entriesOnly;
  const entries = [];
  let p = cdOff;
  for (let i = 0; i < total && p + 46 <= buf.length && p < cdOff + cdSize; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lhoff = buf.readUInt32LE(p + 42);
    const nameBytes = buf.subarray(p + 46, p + 46 + nlen);
    let name = tdUtf8.decode(nameBytes);
    if (!(flags & 0x0800) && /\uFFFD/.test(name) && tdSjis) {
      try { name = tdSjis.decode(nameBytes); } catch (_) {}
    }
    name = name.replace(/\\/g, '/');
    const dir = name.endsWith('/');
    p += 46 + nlen + elen + clen;

    const item = { name, dir, size: usize, csize, method, lhoff };
    if (!entriesOnly && !dir && (!filterNames || filterNames.has(name))) {
      if (lhoff + 30 > buf.length || buf.readUInt32LE(lhoff) !== 0x04034b50) {
        throw new Error('ZIPファイル内のデータが壊れているか読み込めません: ' + name);
      }
      const lnlen = buf.readUInt16LE(lhoff + 26);
      const lelen = buf.readUInt16LE(lhoff + 28);
      const start = lhoff + 30 + lnlen + lelen;
      const comp = buf.subarray(start, start + csize);
      if (method === 0) {
        item.data = Buffer.from(comp);
      } else if (method === 8) {
        item.data = await inflateRawAsync(comp);
      } else {
        throw new Error('未対応のZIP圧縮方式です (' + method + ')');
      }
      if ((entries.length & 3) === 3) await yieldImmediate();
    }
    entries.push(item);
  }
  return { ok: true, entries };
}

let takuFsIpcRegistered = false;
let takuCodecZipIpcRegistered = false;
function registerTakuCodecZipIpc() {
  if (takuCodecZipIpcRegistered) return;
  takuCodecZipIpcRegistered = true;
  ipcMain.handle('taku:gzip-compress', async (_e, input) => gzipCompressAsync(input));
  ipcMain.handle('taku:gzip-decompress', async (_e, input) => gzipDecompressAsync(input));
  ipcMain.handle('taku:pack-zip-async', async (_e, payload) => packZipAsync(payload));
  ipcMain.handle('taku:unpack-zip-async', async (_e, payload) => unpackZipAsync(payload));
}
function registerTakuFsIpc() {
  registerTakuCodecZipIpc();
  if (takuFsIpcRegistered) return;
  takuFsIpcRegistered = true;
  ipcMain.handle('taku:scan-dir-async', async (_e, opts) => scanDirAsync(opts));
  ipcMain.handle('taku:paths-exists-batch', async (_e, paths) => pathsExistsBatch(paths));
  ipcMain.handle('taku:hash-file-sha256', async (_e, filePath) => hashFileSha256(filePath));
  ipcMain.handle('taku:read-audio-id3-batch', async (_e, filePaths) => readAudioId3Batch(filePaths));
}

/** app が ready になる「前」に呼ぶこと（独自プロトコルの権限登録） */
function registerSchemes() {
  protocol.registerSchemesAsPrivileged([{ scheme: 'zipview', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
}

/** _TRPG_Data とその下の標準フォルダを（無ければ）作る。作れなければ例外を投げず false を返す */
function ensureDataDirs(root) {
  try { fs.mkdirSync(root, { recursive: true }); DATA_SUBDIRS.forEach(d => fs.mkdirSync(path.join(root, d), { recursive: true })); return true; }
  catch (e) { console.error('[ccf] _TRPG_Data を作成できません:', root, e); return false; }
}

function setup({ appDir, dataRoot, getMainWindow, webPreferences }) {
  ensureDataDirs(dataRoot);
  registerTakuFsIpc();
  let popout = null, pending = null, lastState = null;
  const sendMain = (ch, payload) => { const w = getMainWindow(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload); };

  // ---- 1. 基本情報・ダイアログ ----
  ipcMain.handle('ccf:data-root', () => dataRoot);
  ipcMain.handle('ccf:proj:del', (_e, key) => {
    const safe = String(key || '').replace(/[^\w-]/g, '_');
    if (!safe) return { ok: false, deleted: false };
    const target = path.join(dataRoot, 'ccfolia', 'projects', safe + '.json');
    try {
      if (fs.existsSync(target)) { fs.unlinkSync(target); return { ok: true, deleted: true }; }
      return { ok: true, deleted: false };
    } catch (err) {
      return { ok: false, deleted: false, error: String(err && err.message || err) };
    }
  });
  ipcMain.handle('ccf:pick', async (e, opts) => {
    const o = opts || {};
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: String(o.title || ''), properties: Array.isArray(o.properties) ? o.properties : ['openFile'], filters: Array.isArray(o.filters) ? o.filters : undefined
    });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('ccf:show-item', async (e, targetPath) => {
    const p = String(targetPath || '').trim();
    if (!p) return { ok: false, error: 'パスが空です' };
    const full = path.resolve(p);
    try {
      const win = BrowserWindow.fromWebContents(e.sender) || getMainWindow();
      if (win && !win.isDestroyed() && process.platform === 'win32') {
        try { win.blur(); } catch (_) { /* noop */ }
      }
      if (fs.existsSync(full)) {
        shell.showItemInFolder(full);
      } else {
        const dir = path.dirname(full);
        if (fs.existsSync(dir)) await shell.openPath(dir);
        else return { ok: false, error: 'パスが見つかりません' };
      }
      return { ok: true, path: full };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  });

  // ---- 2. ZIP（非解凍）----
  ipcMain.handle('ccf:zip-open', async (e, p) => {
    try { const r = await zipStore.open(String(p || '')); return { ok: true, id: r.id, path: r.path, entries: r.entries, truncated: !!r.truncated }; }
    catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });
  ipcMain.handle('ccf:zip-read', async (_e, id, name) => {
    try { const r = await zipStore.readBuffer(String(id || ''), String(name || '')); return { ok: true, buf: r.buf, mime: r.mime }; }
    catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });
  ipcMain.handle('ccf:zip-close', (e, id) => { zipStore.closeZip(String(id || '')); return true; });

  // ---- 2b. HTML → しおり（アウトライン）付き PDF。見えないウィンドウで描画し、見出し（h1〜h3）を PDF の目次ツリーにする。保存先は _TRPG_Data 配下に限定 ----
  ipcMain.handle('ccf:print-pdf', async (e, o) => {
    const html = String(o && o.html || ''), out = path.resolve(String(o && o.outPath || ''));
    const root = path.resolve(dataRoot) + path.sep;
    if (!html) return { ok: false, error: 'HTML が空です' };
    if (!out.toLowerCase().startsWith(root.toLowerCase()) || !/\.pdf$/i.test(out)) return { ok: false, error: '保存先が不正です（_TRPG_Data 内の .pdf のみ）' };
    let win = null, tmp = '';
    try {
      tmp = path.join(os.tmpdir(), 'ccf_print_' + Date.now() + '_' + Math.random().toString(36).slice(2) + '.html');
      fs.writeFileSync(tmp, html, 'utf8');
      win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false } });
      await win.loadFile(tmp);
      const buf = await win.webContents.printToPDF({
        pageSize: 'A4', printBackground: true, preferCSSPageSize: true, generateDocumentOutline: true, generateTaggedPDF: true, displayHeaderFooter: true,
        headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;text-align:center;font-size:8px;color:#666;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
      });
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, buf);
      return { ok: true, path: out, bytes: buf.length };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
    finally {
      if (win && !win.isDestroyed()) win.destroy();
      if (tmp) { try { fs.unlinkSync(tmp); } catch (er) { /* noop */ } }
    }
  });
  protocol.handle('zipview', async req => {
    try {
      const u = new URL(req.url), id = u.hostname.toLowerCase();
      const name = u.pathname.replace(/^\/+/, '').split('/').map(s => decodeURIComponent(s)).join('/');
      const stream = await zipStore.openStream(id, name);
      return new Response(Readable.toWeb(stream), { status: 200, headers: { 'content-type': zipStore.mimeOf(name), 'cache-control': 'private, max-age=3600' } });
    } catch (err) { return new Response(String(err && err.message || err), { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }
  });

  // ---- 3. PDF ビューアのポップアウト ----
  function openPopout(payload) {
    pending = payload || null;
    if (popout && !popout.isDestroyed()) { if (popout.isMinimized()) popout.restore(); popout.focus(); if (pending) { popout.webContents.send('ccf:pdf-open', pending); pending = null; } return true; }
    const main = getMainWindow(), b = main && !main.isDestroyed() ? main.getBounds() : { x: 80, y: 60, width: 1200, height: 820 };
    popout = new BrowserWindow({
      x: b.x + 40, y: b.y + 40, width: 880, height: Math.max(600, b.height - 40), minWidth: 480, minHeight: 400,
      backgroundColor: '#6b6f7a', title: 'PDFビューア（切り離し）', webPreferences
    });
    popout.setMenuBarVisibility(false);
    const mine = popout;
    popout.on('closed', () => { if (popout === mine) popout = null; const st = lastState; lastState = null; sendMain('ccf:popout-closed', st); });
    popout.loadFile(path.join(appDir, 'ccfolia', 'pdf_window.html'));
    return true;
  }
  ipcMain.handle('ccf:popout', (e, payload) => openPopout(payload));
  ipcMain.handle('ccf:popout-state', () => !!(popout && !popout.isDestroyed()));
  ipcMain.on('ccf:popout-ready', e => { if (popout && e.sender === popout.webContents && pending) { popout.webContents.send('ccf:pdf-open', pending); pending = null; } });
  ipcMain.on('ccf:popout-close', () => { if (popout && !popout.isDestroyed()) popout.close(); });
  ipcMain.on('ccf:popout-docs', (e, p) => { if (popout && !popout.isDestroyed()) popout.webContents.send('ccf:pdf-open', p || {}); });   // 表示PDF一覧の更新（前面化しない）
  ipcMain.on('ccf:clear-selection', () => { if (popout && !popout.isDestroyed()) popout.webContents.send('ccf:clear-selection'); });   // メイン → ポップアウト
  ipcMain.on('ccf:extract', (e, p) => sendMain('ccf:extract', p));                                   // ポップアウト → メイン
  ipcMain.on('ccf:pdf-state', (e, p) => { lastState = p; sendMain('ccf:pdf-state', p); });
  ipcMain.on('ccf:bookmarks', (e, p) => sendMain('ccf:bookmarks', p));      // 別ウィンドウで編集したしおり → メイン画面（部屋データへ保存）
  ipcMain.on('ccf:save-image', (e, p) => sendMain('ccf:save-image', p));    // 別ウィンドウで切り抜いたPNG → メイン画面（登録素材へ追加）          // ポップアウト → メイン

  return { closePopout() { if (popout && !popout.isDestroyed()) popout.destroy(); }, getPopout: () => popout, zipStore };
}

module.exports = { registerSchemes, ensureDataDirs, registerTakuFsIpc, registerTakuCodecZipIpc, setup };
