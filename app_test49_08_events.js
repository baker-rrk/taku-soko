/* app_test49_08_events.js — ブロック編集画面のイベント（インライン onclick 等の代わり）
 * HTML側の data-ba（クリック）/ data-bi（入力）/ data-bc（変更）属性を見て、document で一括して受け取ります。
 * 各ブロックは data-bid（ブロックID）で特定し、その時点の並び順を blockIdx() で引きます。 */
(function () {
  const idxOf = el => blockIdx(el.dataset.bid);
  const cpBlock = lbl => {
    if (window.AppHistory && typeof window.AppHistory.checkpoint === 'function') {
      const sid = (typeof currentScenarioId !== 'undefined' && currentScenarioId) ? currentScenarioId : null;
      window.AppHistory.checkpoint(lbl || 'ブロック編集', sid ? { scenarioId: sid } : undefined);
    }
  };
  const autoRecBlock = () => {
    if (window.AppHistory && typeof window.AppHistory.autoRecord === 'function') {
      window.AppHistory.autoRecord('ブロック編集');
    }
  };
  document.addEventListener('click', e => {
    const el = e.target.closest && e.target.closest('[data-ba]'); if (!el) return;
    const act = el.dataset.ba, i = idxOf(el);
    if (act === 'pick') { if (e.target.matches && e.target.matches('input[type=file]')) return; const fi = document.getElementById('fileInput_' + el.dataset.bid); if (fi) fi.click(); return; }
    if (act === 'sub-pick') { if (e.target.matches && e.target.matches('input[type=file]')) return; const fi = document.getElementById('subFileInput_' + el.dataset.bid + '_' + el.dataset.i); if (fi) fi.click(); return; }
    if (i < 0) return;   // ブロックが既に無い
    if (act === 'toggle') { const inner = e.target.closest('input,textarea,select,button,label,.sort-controls'); if (inner && inner !== el) return; toggleBlockCollapse(i); }
    else if (act === 'up') { cpBlock('ブロック移動'); moveBlock(i, -1); }
    else if (act === 'down') { cpBlock('ブロック移動'); moveBlock(i, 1); }
    else if (act === 'del') { cpBlock('ブロック削除'); deleteCustomBlock(i); }
    else if (act === 'item-add') { cpBlock('概要項目を追加'); addSummaryItem(i); }
    else if (act === 'item-del') { cpBlock('概要項目を削除'); deleteSummaryItem(i, Number(el.dataset.i)); }
    else if (act === 'img-clear') { cpBlock('画像をクリア'); clearImageFile(i); }
    else if (act === 'gallery') { const bid = el.dataset.bid; pickGalleryImage().then(url => { const j = blockIdx(bid); if (url && j >= 0) { cpBlock('ギャラリー画像を設定'); blockOrder[j].previewUrl = url; blockOrder[j].file = null; renderBlockUI(); renderPreview(); } }); }
    else if (act === 'sub-add') { cpBlock('サブ項目を追加'); const b = blockOrder[i]; (b.subItems = b.subItems || []).push(newSub()); renderBlockUI(); renderPreview(); }
    else if (act === 'sub-add-split') { cpBlock('分割線を追加'); const b = blockOrder[i]; (b.subItems = b.subItems || []).push(newSubSplit()); renderBlockUI(); renderPreview(); }
    else if (act === 'sub-add-img') { cpBlock('サブ画像を追加'); const b = blockOrder[i]; (b.subItems = b.subItems || []).push(newSubImage()); renderBlockUI(); renderPreview(); }
    else if (act === 'sub-ins-text' || act === 'sub-ins-split' || act === 'sub-ins-img') {
      cpBlock('サブ項目を挿入');
      const b = blockOrder[i], si = Math.max(0, Number(el.dataset.i) || 0);
      const item = act === 'sub-ins-split' ? newSubSplit() : act === 'sub-ins-img' ? newSubImage() : newSub();
      (b.subItems = b.subItems || []).splice(si, 0, item);
      renderBlockUI(); renderPreview();
    }
    else if (act === 'sub-up') { cpBlock('サブ項目を移動'); const b = blockOrder[i]; if (moveItem(b.subItems || [], Number(el.dataset.i), -1)) { renderBlockUI(); renderPreview(); } }
    else if (act === 'sub-down') { cpBlock('サブ項目を移動'); const b = blockOrder[i]; if (moveItem(b.subItems || [], Number(el.dataset.i), 1)) { renderBlockUI(); renderPreview(); } }
    else if (act === 'sub-del') {
      cpBlock('サブ項目を削除');
      const b = blockOrder[i], si = Number(el.dataset.i), removed = (b.subItems || []).splice(si, 1)[0];
      revokeFileUrl(removed && removed.file);
      renderBlockUI(); renderPreview();
    }
    else if (act === 'sub-img-clear') {
      const b = blockOrder[i], s = (b.subItems || [])[Number(el.dataset.i)];
      if (s && isSubImage(s)) { cpBlock('サブ画像をクリア'); revokeFileUrl(s.file); s.file = null; s.previewUrl = ''; renderBlockUI(); renderPreview(); }
    }
    else if (act === 'sub-gallery') {
      const bid = el.dataset.bid, si = Number(el.dataset.i);
      pickGalleryImage().then(url => {
        const j = blockIdx(bid);
        if (url && j >= 0) {
          const s = (blockOrder[j].subItems || [])[si];
          if (s && isSubImage(s)) { cpBlock('サブ画像を設定'); revokeFileUrl(s.file); s.file = null; s.previewUrl = url; renderBlockUI(); renderPreview(); }
        }
      });
    }
    else if (act === 'fmt') { cpBlock('装飾を適用'); insertFmt(el.dataset.bid, el.dataset.fb, el.dataset.fa || ''); }
  });
  const applyBlockInput = (el, skipPreview) => {
    const i = idxOf(el); if (i < 0) return;
    const b = blockOrder[i], v = el.value, k = el.dataset.bi, it = b.items && b.items[Number(el.dataset.i)];
    if (k === 'key') { b.keyName = v; if (!skipPreview) { renderPreview(); autoRecBlock(); } }
    else if (k === 'item-key' && it) { it.keyName = v; if (!skipPreview) { renderPreview(); autoRecBlock(); } }
    else if (k === 'item-val' && it) { it.val = v; if (!skipPreview) { renderPreview(); autoRecBlock(); } }
    else if (k === 'sub-title' || k === 'sub-text' || k === 'sub-style') {
      const s = (b.subItems || [])[Number(el.dataset.i)];
      if (s) {
        s[SUB_FIELD[k.slice(4)]] = (k === 'sub-style' && typeof normalizeSubStyle === 'function') ? normalizeSubStyle(v) : v;
        if (!skipPreview) { renderPreview(); autoRecBlock(); }
      }
    }
    else if (k === 'sub-url') {
      const s = (b.subItems || [])[Number(el.dataset.i)];
      if (s && isSubImage(s)) {
        revokeFileUrl(s.file); s.file = null; s.previewUrl = v.trim();
        if (!skipPreview) { renderPreview(); autoRecBlock(); }
      }
    }
    else if (k === 'free') { b.freeText = v; if (!skipPreview) { renderPreview(); autoRecBlock(); } }
    else if (k === 'img-url') {
      if (skipPreview) { b.file = null; b.previewUrl = v.trim(); }
      else { handleImageUrlInput(i, v); autoRecBlock(); }
    }
    else if (k === 'val') {
      if (skipPreview) { b.val = v; }
      else { updateBlockValue(i, v); autoRecBlock(); }
    }
  };
  document.addEventListener('input', e => {
    const el = e.target.closest && e.target.closest('[data-bi]'); if (!el) return;
    if (e.isComposing || window.__postFormComposing) {
      applyBlockInput(el, true);
      return;
    }
    applyBlockInput(el, false);
  });
  document.addEventListener('compositionend', e => {
    const el = e.target.closest && e.target.closest('[data-bi]'); if (!el) return;
    applyBlockInput(el, false);
  });
  document.addEventListener('change', e => {
    const subStyleEl = e.target.closest && e.target.closest('[data-bi="sub-style"]');
    if (subStyleEl) {
      const i = idxOf(subStyleEl);
      if (i >= 0) {
        const s = (blockOrder[i].subItems || [])[Number(subStyleEl.dataset.i)];
        const nv = typeof normalizeSubStyle === 'function' ? normalizeSubStyle(subStyleEl.value) : subStyleEl.value;
        if (s && s.style !== nv) { cpBlock('サブ項目スタイル変更'); s.style = nv; renderPreview(); }
      }
    }
    const el = e.target.closest && e.target.closest('[data-bc]'); if (!el) return;
    const i = idxOf(el); if (i < 0) return;
    if (el.dataset.bc === 'decor') { cpBlock('ブロック装飾変更'); blockOrder[i].decorStyle = el.value; renderPreview(); }
    else if (el.dataset.bc === 'file') handleFileSelect(e, i);
    else if (el.dataset.bc === 'sub-file') handleSubFileSelect(e, el.dataset.bid, Number(el.dataset.i));
  });
  const zone = e => e.target.closest && e.target.closest('[data-ba="pick"],[data-ba="sub-pick"]');
  document.addEventListener('dragover', e => { if (zone(e)) handleDragOver(e); }, true);
  document.addEventListener('dragleave', e => { if (zone(e)) handleDragLeave(e); }, true);
  document.addEventListener('drop', e => {
    const z = zone(e);
    if (!z) return;
    if (z.dataset.ba === 'sub-pick') handleSubFileDrop(e, z.dataset.bid, Number(z.dataset.i));
    else handleFileDrop(e, blockIdx(z.dataset.bid));
  }, true);   // キャプチャ段階で受けて伝播を止める（親コンテナの handleContainerDrop と二重にならないように）
})();

// 固定ヘッダーの高さをCSS変数に反映（プレビュー枠などをヘッダーの下に置くため。折り返しで高さが変わっても追従）
(function () {
  const h = document.querySelector('.app-header'); if (!h) return;
  const set = () => document.documentElement.style.setProperty('--app-header-h', h.offsetHeight + 'px');
  set(); window.addEventListener('resize', set); if (window.ResizeObserver) new ResizeObserver(set).observe(h);
})();
