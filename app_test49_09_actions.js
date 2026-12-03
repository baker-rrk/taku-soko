/* app_test49_09_actions.js — 画面の操作（クリック・入力など）の受け口
 * HTMLの data-on-◯◯ 属性に書いた名前をキーに、下の HANDLERS から処理を呼びます（旧インライン onclick の代わり）。
 * ・処理の中の this は、その属性を持つ要素。event.currentTarget も同じ要素になります。
 * ・チャンネル設定の行は data-ci（チャンネル番号）/ data-ti（タグ番号）で対象を渡します。 */
const HANDLERS = {
  /* resetForm() */ "resetForm": function (event) { resetForm()
  },
  /* resetInputs() */ "resetInputs": function (event) { resetInputs()
  },
  /* switchTab('postTab', event) */ "switchTab-postTab-event": function (event) { switchTab('postTab', event)
  },
  /* switchTab('databaseTab', event) */ "switchTab-databaseTab-event": function (event) { switchTab('databaseTab', event)
  },
  /* switchTab('historyTab', event) */ "switchTab-historyTab-event": function (event) { switchTab('historyTab', event)
  },
  /* loadScenarioFromDB(this.value) */ "loadScenarioFromDB-this-value": async function (event) {
    const val = this.value;
    if (val !== "" && typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) {
      const k = String(val);
      let idx = appState.scenarios.findIndex(s => s && String(s.id) === k);
      if (idx < 0 && /^\d+$/.test(k)) idx = Number(k);
      const sc = appState.scenarios[idx];
      if (sc && sc.id && sc._detailHydrated === false && typeof window.ensureScenarioHydrated === 'function') {
        try { await window.ensureScenarioHydrated(sc.id); } catch (_) { }
      }
    }
    loadScenarioFromDB(val);
  },
  /* saveCurrentToDB() */ "saveCurrentToDB": async function (event) {
    const sid = (typeof currentScenarioId !== 'undefined' && currentScenarioId) ? currentScenarioId : null;
    if (sid && typeof window.ensureScenarioHydrated === 'function') {
      try { await window.ensureScenarioHydrated(sid); } catch (_) { }
    }
    if (window.AppHistory && typeof window.AppHistory.checkpoint === 'function') {
      window.AppHistory.checkpoint('シナリオ保存', sid ? { scenarioId: sid } : undefined);
    }
    if (sid && typeof window.markScenarioDirty === 'function') window.markScenarioDirty(sid);
    return saveCurrentToDB();
  },
  /* handlePost(event) */ "handlePost-event": function (event) { handlePost(event)
  },
  /* renderPreview() */ "renderPreview": function (event) { renderPreview()
  },
  /* checkDuplicateStatus(); renderPreview(); */ "checkDuplicateStatus-renderPreview": function (event) { checkDuplicateStatus(); renderPreview();
  },
  /* renderPreview(); */ "renderPreview-2": function (event) { renderPreview();
  },
  /* toggleAllBlocks(false) */ "toggleAllBlocks-false": function (event) { toggleAllBlocks(false)
  },
  /* toggleAllBlocks(true) */ "toggleAllBlocks-true": function (event) { toggleAllBlocks(true)
  },
  /* addSplitBlock() */ "addSplitBlock": function (event) { addSplitBlock()
  },
  /* autoSplitBlocks() */ "autoSplitBlocks": function (event) { autoSplitBlocks()
  },
  /* addImageBlock() */ "addImageBlock": function (event) { addImageBlock()
  },
  /* addCustomBlock() */ "addCustomBlock": function (event) { addCustomBlock()
  },
  /* handleContainerDragOver(event) */ "handleContainerDragOver-event": function (event) { handleContainerDragOver(event)
  },
  /* handleContainerDragLeave(event) */ "handleContainerDragLeave-event": function (event) { handleContainerDragLeave(event)
  },
  /* handleContainerDrop(event) */ "handleContainerDrop-event": function (event) { handleContainerDrop(event)
  },
  /* copyPostContent() */ "copyPostContent": function (event) { copyPostContent()
  },
  /* debouncedDB() */ "debouncedDB": function (event) { debouncedDB()
  },
  /* renderDBView() */ "renderDBView": function (event) { renderDBView()
  },
  /* try{localStorage.setItem('discord_forum_tool_db_favfirst', this.checked ? '1' : '0')}catch(e){logSoft('favfirst',e)} renderDBView() */ "try-localStorage-setItem-discord_forum_t": function (event) { try{localStorage.setItem('discord_forum_tool_db_favfirst', this.checked ? '1' : '0')}catch(e){logSoft('favfirst',e)} renderDBView()
  },
  /* setDBViewMode('card') */ "setDBViewMode-card": function (event) { setDBViewMode('card')
  },
  /* setDBViewMode('table') */ "setDBViewMode-table": function (event) { setDBViewMode('table')
  },
  /* openAddScenarioModal() */ "openAddScenarioModal": function (event) { openAddScenarioModal()
  },
  /* closeEditScenarioModal() */ "closeEditScenarioModal": function (event) { closeEditScenarioModal()
  },
  /* handleEditScenarioSubmit(event) */ "handleEditScenarioSubmit-event": async function (event) {
    if (event && event.preventDefault) event.preventDefault();
    const ei = document.getElementById('editIndex');
    const sc = (ei && ei.value !== "" && typeof appState !== 'undefined' && Array.isArray(appState.scenarios)) ? appState.scenarios[ei.value] : null;
    if (sc && sc.id && sc._detailHydrated === false && typeof window.ensureScenarioHydrated === 'function') {
      try { await window.ensureScenarioHydrated(sc.id); } catch (_) { }
    }
    if (window.AppHistory && typeof window.AppHistory.checkpoint === 'function') {
      window.AppHistory.checkpoint('シナリオ編集', (sc && sc.id) ? { scenarioId: sc.id } : undefined);
    }
    if (sc && sc.id && typeof window.markScenarioDirty === 'function') window.markScenarioDirty(sc.id);
    handleEditScenarioSubmit(event);
  },
  /* document.getElementById('eFileInput').click() */ "document-getElementById-eFileInput-click": function (event) { const el = document.getElementById('eFileInput'); if (el) el.click();
  },
  /* handleDragOver(event) */ "handleDragOver-event": function (event) { handleDragOver(event)
  },
  /* handleDragLeave(event) */ "handleDragLeave-event": function (event) { handleDragLeave(event)
  },
  /* handleEditImageDrop(event) */ "handleEditImageDrop-event": function (event) { handleEditImageDrop(event)
  },
  /* handleEditImageSelect(event) */ "handleEditImageSelect-event": function (event) { handleEditImageSelect(event)
  },
  /* clearEditScenarioImage() */ "clearEditScenarioImage": function (event) { clearEditScenarioImage()
  },
  /* closeAddScenarioModal() */ "closeAddScenarioModal": function (event) { closeAddScenarioModal()
  },
  /* handleManualAddScenario(event) */ "handleManualAddScenario-event": function (event) {
    if (window.AppHistory && typeof window.AppHistory.checkpoint === 'function') window.AppHistory.checkpoint('シナリオ追加');
    handleManualAddScenario(event);
  },
  /* document.getElementById('mFileInput').click() */ "document-getElementById-mFileInput-click": function (event) { const el = document.getElementById('mFileInput'); if (el) el.click();
  },
  /* handleManualImageDrop(event) */ "handleManualImageDrop-event": function (event) { handleManualImageDrop(event)
  },
  /* handleManualImageSelect(event) */ "handleManualImageSelect-event": function (event) { handleManualImageSelect(event)
  },
  /* clearHistory() */ "clearHistory": function (event) { clearHistory()
  },
  /* renderHistoryTable() */ "renderHistoryTable": function (event) { renderHistoryTable()
  },
  /* document.getElementById('historySearchInput').value=''; renderHistoryTable(); */ "document-getElementById-historySearchInp": function (event) { const el = document.getElementById('historySearchInput'); if (el) el.value=''; renderHistoryTable();
  },
  /* appState.botName=this.value; saveState(true); renderPreview() */ "appState-botName-this-value-saveState-tr": function (event) { appState.botName=this.value; saveState(true); renderPreview()
  },
  /* document.getElementById('botAvatarInput').click() */ "document-getElementById-botAvatarInput-click": function (event) { const el = document.getElementById('botAvatarInput'); if (el) el.click();
  },
  /* handleBotAvatarDrop(event) */ "handleBotAvatarDrop-event": function (event) { handleBotAvatarDrop(event)
  },
  /* handleBotAvatarSelect(event) */ "handleBotAvatarSelect-event": function (event) { handleBotAvatarSelect(event)
  },
  /* clearBotAvatar() */ "clearBotAvatar": function (event) { clearBotAvatar()
  },
  /* saveFormatConfig(); renderPreview(); */ "saveFormatConfig-renderPreview": function (event) { saveFormatConfig(); renderPreview();
  },
  /* addChannelConfig() */ "addChannelConfig": function (event) { addChannelConfig()
  },
  /* saveSettings() */ "saveSettings": function (event) { saveSettings()
  },
  /* saveMaxAttach(this.value) */ "saveMaxAttach-this-value": function (event) { saveMaxAttach(this.value)
  },
  /* exportData() */ "exportData": function (event) { exportData()
  },
  /* document.getElementById('importFile').click() */ "document-getElementById-importFile-click": function (event) { document.getElementById('importFile').click()
  },
  /* importData(event) */ "importData-event": function (event) { importData(event)
  },
  /* exportPreV3Backup() */ "exportPreV3Backup": function (event) { exportPreV3Backup()
  }
};
Object.assign(HANDLERS, {
  'ch-rename': function () { const c = appState.channels[Number(this.dataset.ci)]; if (!c) return; renameChannel(Number(this.dataset.ci), this.value); const nm = this.closest('.ch-acc') && this.closest('.ch-acc').querySelector('.ch-acc-name'); if (nm) nm.textContent = this.value || '（名称未設定）'; saveState(true); if (window.AppHistory) window.AppHistory.autoRecord('チャンネル設定編集'); },
  'ch-webhook': function () { const c = appState.channels[Number(this.dataset.ci)]; if (!c) return; c.webhookUrl = this.value.trim(); saveState(true); if (window.AppHistory) window.AppHistory.autoRecord('チャンネル設定編集'); },
  'tag-name': function () { const c = appState.channels[Number(this.dataset.ci)], t = c && c.tags[Number(this.dataset.ti)]; if (!t) return; t.name = this.value; saveState(true); if (window.AppHistory) window.AppHistory.autoRecord('チャンネル設定編集'); },
  'tag-id': function () { const c = appState.channels[Number(this.dataset.ci)], t = c && c.tags[Number(this.dataset.ti)]; if (!t) return; t.id = this.value.trim(); saveState(true); if (window.AppHistory) window.AppHistory.autoRecord('チャンネル設定編集'); },
  'tag-del': function () { deleteTagConfig(Number(this.dataset.ci), Number(this.dataset.ti)); },
  'tag-add': function () { addTagConfig(Number(this.dataset.ci)); },
  'ch-test': function () { testWebhook(Number(this.dataset.ci)); },
  'preview-zoom': function () { togglePreviewZoom(); },
  'switchTab-galleryTab-event': function (event) { switchTab('galleryTab', event); },
  'open-history-modal': function () { openHistoryModal(); },
  'open-settings-modal': function () { openSettingsModal(); },
  'close-settings-modal': function () { closeSettingsModal(); },
  'open-settings-appearance': function () { openSettingsModal('appearance'); },
  'rederive-tags': function () { reDeriveTagsForForm(); },
  'pick-bot-avatar': function () { pickBotAvatarFromGallery(); },
  'ch-del': function () { deleteChannelConfig(Number(this.dataset.ci)); }
});
(function () {
  const wrap = (e, el) => new Proxy(e, { get: (t, k) => k === 'currentTarget' ? el : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  ['click', 'input', 'change', 'submit', 'dragover', 'dragleave', 'drop'].forEach(type => {
    const attr = 'data-on-' + type, sel = '[' + attr + ']';
    document.addEventListener(type, e => {   // 子→親の順に、該当する要素すべての処理を呼ぶ（stopPropagation されたらそこで止める）
      for (let el = e.target.closest && e.target.closest(sel); el; el = el.parentElement && el.parentElement.closest(sel)) {
        const key = el.getAttribute(attr), fn = HANDLERS[key];
        if (fn) fn.call(el, wrap(e, el)); else console.warn('未登録の操作:', key);
        if (e.cancelBubble) break;
      }
    });
  });
})();
