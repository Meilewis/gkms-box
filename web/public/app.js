(function () {
  'use strict';

  const STORAGE_SUPPORT_KEY = 'gkms_box_support_v1';
  const STORAGE_CIDOL_KEY = 'gkms_box_cidol_v1';
  const STORAGE_HIF_PARAMS_KEY = 'gkms_box_hif_params_v2';
  const LEGACY_HIF_PARAMS_KEY = 'gkms_box_hif_params_v1';
  const STORAGE_HIF_ATTACH_KEY = 'gkms_box_hif_attach_v1';
  const LEGACY_SUPPORT_KEY = 'gakuen_box_data_v5';
  const LEGACY_CIDOL_KEY = 'gakuen_cidol_box_data_v1';

  const Codec = window.GkmsCodec;
  const HifParams = window.GkmsHifParamsCodec;
  const CanvasExport = window.GkmsCanvasExport;
  const ScreenshotImporter = window.GkmsScreenshotImporter;

  const state = {
    activeTab: 'support',
    characters: {},
    supportCatalog: [],
    supportByKey: {},
    cidolCatalog: [],
    cidolByKey: {},
    meta: null,
    manifest: { cards: [], cidol: {} },
    manifestCardSet: new Set(),
    supportOwned: {}, // key -> breakLevel (0..4)
    cidolOwned: {},   // key -> true
    filters: {
      supportRarity: [],
      supportAttr: [],
      supportPlan: [],
      supportOwnedMode: 'all', // all | owned | unowned
      supportQuery: '',
      cidolCharacter: 'all',
      cidolVariant: '1',
      cidolPlan: [],
      cidolOwnedMode: 'all',
      cidolQuery: '',
    },
    shortBusy: false,
    exportBusy: false,
    importBusy: false,
    catalogReady: false,
    hifParams: HifParams.getDefaultParams(),
    hifAttachParamsToCopy: true,
    hifParamImportOpen: false,
    fingerprintDb: null,
    shotBusy: false,
    shotRunId: 0,
    shotItems: [],
    shotScannedFiles: 0,
    toastTimer: null,
    toastHideTimer: null,
  };

  function el(id) {
    return document.getElementById(id);
  }

  function isReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  let _supportsDisplayTransition;
  function canTransitionDisplay() {
    if (_supportsDisplayTransition !== undefined) return _supportsDisplayTransition;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
      return false;
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    _supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return _supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
  }

  function openModal(id, focusTarget) {
    const dialog = el(id);
    if (!dialog) return;
    dialog.removeAttribute('data-closing');
    if (!dialog.open) {
      dialog.showModal();
    }
    if (focusTarget && typeof focusTarget.focus === 'function') {
      focusTarget.focus();
    }
  }

  async function closeModal(id) {
    const dialog = el(id);
    if (!dialog || !dialog.open || dialog.hasAttribute('data-closing')) return;
    if (id === 'screenshotModal') {
      state.shotRunId += 1;
      state.shotBusy = false;
    }
    if (!supportsTopLayerExit() && !isReducedMotion()) {
      dialog.setAttribute('data-closing', '');
      const animations = typeof dialog.getAnimations === 'function' ? dialog.getAnimations({ subtree: true }) : [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 320)),
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }
    if (dialog.open) dialog.close();
  }

  function wireNativeModals() {
    const hasNativeClosedBy = 'closedBy' in HTMLDialogElement.prototype;
    document.querySelectorAll('dialog.native-modal').forEach((dialog) => {
      dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        closeModal(dialog.id);
      });
      dialog.addEventListener('close', () => {
        dialog.removeAttribute('data-closing');
        if (dialog.id === 'screenshotModal') {
          state.shotRunId += 1;
          state.shotBusy = false;
        }
      });
      if (!hasNativeClosedBy && dialog.getAttribute('closedby') === 'any') {
        const isOutsideCard = (e) => {
          const card = dialog.querySelector('.modal-card') || dialog;
          const r = card.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => {
          pressedOutside = isOutsideCard(e);
        });
        dialog.addEventListener('pointerup', (e) => {
          if (pressedOutside && isOutsideCard(e)) closeModal(dialog.id);
          pressedOutside = false;
        });
      }
    });
  }

  function showToast(msg, duration = 2600) {
    const t = el('toast');
    if (!t) return;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    if (state.toastHideTimer) clearTimeout(state.toastHideTimer);
    t.textContent = msg;
    t.classList.remove('hidden', 'is-closing');
    void t.offsetWidth;
    t.classList.add('is-open');
    state.toastTimer = setTimeout(() => {
      if (isReducedMotion()) {
        t.classList.remove('is-open', 'is-closing');
        t.classList.add('hidden');
        return;
      }
      t.classList.remove('is-open');
      t.classList.add('is-closing');
      state.toastHideTimer = setTimeout(() => {
        t.classList.remove('is-closing');
        t.classList.add('hidden');
      }, 250);
    }, duration);
  }

  async function copyClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    } finally {
      if (ta.parentNode) ta.parentNode.removeChild(ta);
    }
    return ok;
  }

  function hasOwn(obj, key) {
    return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function loadLocalState() {
    try {
      const savedSup = localStorage.getItem(STORAGE_SUPPORT_KEY) || localStorage.getItem(LEGACY_SUPPORT_KEY);
      if (savedSup) {
        const parsed = JSON.parse(savedSup);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, v]) => {
            if (hasOwn(state.supportByKey, k) && Number.isInteger(v) && v >= 0 && v <= 4) {
              state.supportOwned[k] = v;
            }
          });
        }
      }
    } catch { /* ignore */ }

    try {
      const savedCid = localStorage.getItem(STORAGE_CIDOL_KEY) || localStorage.getItem(LEGACY_CIDOL_KEY);
      if (savedCid) {
        const parsed = JSON.parse(savedCid);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, v]) => {
            if (hasOwn(state.cidolByKey, k) && v) {
              state.cidolOwned[k] = true;
            }
          });
        }
      }
    } catch { /* ignore */ }

    try {
      const defaults = HifParams.getDefaultParams();
      const savedHp = localStorage.getItem(STORAGE_HIF_PARAMS_KEY);
      if (savedHp) {
        const parsed = JSON.parse(savedHp);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, v]) => {
            const spec = hasOwn(HifParams.PARAM_SPECS, k) ? HifParams.PARAM_SPECS[k] : null;
            if (!spec || spec.locked) return;
            const norm = HifParams.normalizeValue(spec, v);
            if (norm.ok) defaults[k] = norm.value;
          });
          state.hifParams = defaults;
        }
      } else {
        const legacyHp = localStorage.getItem(LEGACY_HIF_PARAMS_KEY);
        if (legacyHp) {
          const parsed = JSON.parse(legacyHp);
          if (parsed && typeof parsed === 'object') {
            Object.entries(parsed).forEach(([k, v]) => {
              const spec = hasOwn(HifParams.PARAM_SPECS, k) ? HifParams.PARAM_SPECS[k] : null;
              if (!spec || spec.locked) return;
              const norm = HifParams.normalizeValue(spec, v);
              if (!norm.ok) return;
              // 兼容历史旧版全量持久化：旧默认 mf3=120 / B39=0 / B40=20 视为未修改，自动迁移为新默认
              if ((k === 'mf3' && norm.value === 120) || (k === 'B39' && norm.value === 0) || (k === 'B40' && norm.value === 20)) return;
              defaults[k] = norm.value;
            });
            state.hifParams = defaults;
          }
          const { overrides } = HifParams.getChangedParams(state.hifParams);
          if (Object.keys(overrides).length > 0) {
            localStorage.setItem(STORAGE_HIF_PARAMS_KEY, JSON.stringify(overrides));
          }
          localStorage.removeItem(LEGACY_HIF_PARAMS_KEY);
        }
      }
    } catch { /* ignore */ }

    try {
      const savedAttach = localStorage.getItem(STORAGE_HIF_ATTACH_KEY);
      if (savedAttach === '0') state.hifAttachParamsToCopy = false;
    } catch { /* ignore */ }
  }

  function saveHifParamsState() {
    try {
      const { overrides } = HifParams.getChangedParams(state.hifParams);
      if (Object.keys(overrides).length === 0) {
        localStorage.removeItem(STORAGE_HIF_PARAMS_KEY);
      } else {
        localStorage.setItem(STORAGE_HIF_PARAMS_KEY, JSON.stringify(overrides));
      }
    } catch {
      showToast('本地保存失败（浏览器存储受限或空间不足）', 3600);
    }
  }

  function saveHifAttachState() {
    try {
      localStorage.setItem(STORAGE_HIF_ATTACH_KEY, state.hifAttachParamsToCopy ? '1' : '0');
    } catch { /* ignore */ }
  }

  function saveSupportState() {
    try {
      localStorage.setItem(STORAGE_SUPPORT_KEY, JSON.stringify(state.supportOwned));
    } catch {
      showToast('本地保存失败（浏览器存储受限或空间不足）', 3600);
    }
  }

  function saveCidolState() {
    try {
      localStorage.setItem(STORAGE_CIDOL_KEY, JSON.stringify(state.cidolOwned));
    } catch {
      showToast('本地保存失败（浏览器存储受限或空间不足）', 3600);
    }
  }

  function getSupportExportString() {
    const entries = Object.entries(state.supportOwned)
      .map(([key, breakLevel]) => {
        const card = state.supportByKey[key];
        return card ? { rarity: card.rarity, number: card.number, breakLevel } : null;
      })
      .filter(Boolean);
    return Codec.encodeSupportBox(entries);
  }

  function getAllMaxSupportExportString() {
    const entries = state.supportCatalog.map((card) => ({
      rarity: card.rarity,
      number: card.number,
      breakLevel: 4,
    }));
    return Codec.encodeSupportBox(entries);
  }

  function getCidolExportString() {
    const entries = Object.keys(state.cidolOwned)
      .map((key) => state.cidolByKey[key])
      .filter(Boolean);
    return Codec.encodeCidolBox(entries);
  }

  function getFilteredSupportCards() {
    const f = state.filters;
    const q = f.supportQuery.trim().toLowerCase();
    return state.supportCatalog.filter((c) => {
      if (f.supportRarity.length && !f.supportRarity.includes(c.rarity)) return false;
      if (f.supportAttr.length && !f.supportAttr.includes(c.attr)) return false;
      if (f.supportPlan.length && !f.supportPlan.includes(c.plan)) return false;
      const owned = Object.prototype.hasOwnProperty.call(state.supportOwned, c.key);
      if (f.supportOwnedMode === 'owned' && !owned) return false;
      if (f.supportOwnedMode === 'unowned' && owned) return false;
      if (q) {
        const matchName = (c.name || '').toLowerCase().includes(q);
        const matchId = c.key.includes(q) || c.id.toLowerCase().includes(q);
        if (!matchName && !matchId) return false;
      }
      return true;
    });
  }

  function getFilteredCidolSkins() {
    const f = state.filters;
    const q = f.cidolQuery.trim().toLowerCase();
    const charOrder = Object.keys(state.characters);
    return state.cidolCatalog
      .filter((s) => {
        if (f.cidolCharacter !== 'all' && s.character !== f.cidolCharacter) return false;
        if (f.cidolPlan.length && !f.cidolPlan.includes(s.plan)) return false;
        const owned = !!state.cidolOwned[s.key];
        if (f.cidolOwnedMode === 'owned' && !owned) return false;
        if (f.cidolOwnedMode === 'unowned' && owned) return false;
        if (q) {
          const charName = (state.characters[s.character] || '').toLowerCase();
          const hit =
            (s.name || '').toLowerCase().includes(q) ||
            (s.baseName || '').toLowerCase().includes(q) ||
            charName.includes(q) ||
            s.key.includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ia = charOrder.indexOf(a.character);
        const ib = charOrder.indexOf(b.character);
        return (
          (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) ||
          Number(b.rarity) - Number(a.rarity) ||
          b.number.localeCompare(a.number)
        );
      });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderHeaderActions() {
    const supCode = getSupportExportString();
    const cidCode = getCidolExportString();
    const supCount = Object.keys(state.supportOwned).length;
    const cidCount = Object.keys(state.cidolOwned).length;
    const changedHp = HifParams.getChangedParams(state.hifParams);

    el('tabCountSupport').textContent = `${supCount}/${state.supportCatalog.length}`;
    el('tabCountCidol').textContent = `${cidCount}/${state.cidolCatalog.length}`;
    if (el('tabCountHifParams')) {
      el('tabCountHifParams').textContent = changedHp.changedKeys.length
        ? `已改 ${changedHp.changedKeys.length} 项`
        : '默认';
    }

    el('supportCodePreview').textContent = supCode || '暂无持有支援卡';
    el('cidolCodePreview').textContent = cidCode || '暂无持有角色皮肤';

    if (state.activeTab === 'hifParams') {
      el('btnExportCurrentImg').disabled = true;
      if (!state.exportBusy && el('btnExportCurrentLabel')) {
        el('btnExportCurrentLabel').textContent = '参数页无需导出图';
      }
      el('btnResetCurrent').textContent = '恢复默认参数';
    } else {
      const curCount = state.activeTab === 'support' ? supCount : cidCount;
      el('btnExportCurrentImg').disabled = state.exportBusy || curCount === 0;
      if (!state.exportBusy && el('btnExportCurrentLabel')) {
        el('btnExportCurrentLabel').textContent =
          state.activeTab === 'support' ? '生成 S卡汇总长图' : '生成 P卡汇总长图';
      }
      el('btnResetCurrent').textContent = '清空当前页';
    }
    el('btnExportAllImg').disabled = state.exportBusy || (supCount === 0 && cidCount === 0);
    if (!state.exportBusy && el('btnExportAllLabel')) {
      el('btnExportAllLabel').textContent = '导出 S+P 总览图';
    }
    el('btnShortCode').disabled = state.shortBusy || (!supCode && !cidCode);
    if (el('btnCopyAllMaxSupport')) {
      el('btnCopyAllMaxSupport').disabled = state.supportCatalog.length === 0;
    }
  }

  function updateHifParamsPanelUi() {
    const changed = HifParams.getChangedParams(state.hifParams);
    const code = HifParams.encodeHifParams(state.hifParams);
    const summary = HifParams.formatParamsSummary(changed.overrides);

    if (el('tabCountHifParams')) {
      el('tabCountHifParams').textContent = changed.changedKeys.length
        ? `已改 ${changed.changedKeys.length} 项`
        : '默认';
    }
    const codeNode = el('hpCodeValue');
    if (codeNode) {
      codeNode.textContent = code || '当前全为默认常量，查配卡无需附带代码';
      codeNode.classList.toggle('is-empty', !code);
    }
    const copyBtn = el('btnCopyHifParamsCode');
    if (copyBtn) copyBtn.disabled = !code;
    const exBtn = el('btnCopyHifExample');
    if (exBtn) {
      const exCmd = code ? `hif配卡 姬崎莉波 ガラクタロード ${code}` : 'hif配卡 姬崎莉波 ガラクタロード';
      exBtn.setAttribute('data-example-cmd', exCmd);
      if (el('hpExampleCmd')) el('hpExampleCmd').textContent = exCmd;
    }
    const sumNode = el('hpChangedSummary');
    if (sumNode) {
      sumNode.textContent = summary
        ? `已修改（${changed.changedKeys.length} 项）：${summary}`
        : '所有常量均处于默认值；修改任意数值即可在上方自动生成参数码。';
    }
  }

  function renderHifParamsStatsPanel(panel) {
    const code = HifParams.encodeHifParams(state.hifParams);
    const changed = HifParams.getChangedParams(state.hifParams);
    const summary = HifParams.formatParamsSummary(changed.overrides);
    const exCmd = code ? `hif配卡 姬崎莉波 ガラクタロード ${code}` : 'hif配卡 姬崎莉波 ガラクタロード';

    panel.innerHTML = `
      <div class="hp-code-panel">
        <div class="hp-code-top">
          <div>
            <div class="stat-label">HIF 自定义常量参数代码（无状态 · 仅打包改动项）</div>
            <div class="hp-code-box">
              <code id="hpCodeValue" class="hp-code-val ${code ? '' : 'is-empty'}">${escapeHtml(
                code || '当前全为默认常量，查配卡无需附带代码'
              )}</code>
            </div>
          </div>
          <div class="hp-code-actions">
            <button id="btnCopyHifParamsCode" type="button" class="btn btn-primary btn-sm" ${code ? '' : 'disabled'}>
              📋 复制参数码
            </button>
            <button id="btnToggleHpImport" type="button" class="btn btn-ghost btn-sm">📥 导入参数码</button>
            <button id="btnResetHpInline" type="button" class="btn btn-danger-soft btn-sm">↺ 恢复默认</button>
          </div>
        </div>

        <div id="hpImportBar" class="hp-import-bar ${state.hifParamImportOpen ? '' : 'hidden'}">
          <input id="hpImportInput" class="search-input" type="text" placeholder="粘贴 hp1_... 参数代码...">
          <button id="btnApplyHpImport" type="button" class="btn btn-emerald btn-sm">应用参数码</button>
        </div>

        <div class="hp-meta-row">
          <div class="hp-example-wrap">
            <span class="hp-meta-label">机器人指令格式：</span>
            <code id="hpExampleCmd" class="bot-cmd">${escapeHtml(exCmd)}</code>
            <button id="btnCopyHifExample" type="button" class="btn-mini" data-example-cmd="${escapeHtml(exCmd)}">复制示例</button>
          </div>
          <label class="hp-attach-toggle">
            <input id="chkAttachHifParams" type="checkbox" ${state.hifAttachParamsToCopy ? 'checked' : ''}>
            <span>P卡页「复制配卡指令」自动附带当前参数码</span>
          </label>
        </div>

        <div id="hpChangedSummary" class="hp-summary-line">${escapeHtml(
          summary
            ? `已修改（${changed.changedKeys.length} 项）：${summary}`
            : '所有常量均处于默认值；修改任意数值即可在上方自动生成参数码。'
        )}</div>
        <div class="hp-rule-note">💡 提示：下方除「回忆加成」外的各项常数均指 <strong>S 卡对应词条的触发次数</strong>，每个词条彼此独立、互不影响（例如「相谈买饮料」与「除开S卡道具获得的所有饮料数量」、「删 A/M 卡」与「删卡总数」均独立计算）。</div>
      </div>
    `;

    el('btnCopyHifParamsCode').addEventListener('click', async () => {
      const cur = HifParams.encodeHifParams(state.hifParams);
      if (!cur) return showToast('当前全为默认常量，无需参数码');
      const ok = await copyClipboard(cur);
      showToast(ok ? `已复制参数代码：${cur}` : `复制失败：${cur}`);
    });

    el('btnToggleHpImport').addEventListener('click', () => {
      state.hifParamImportOpen = !state.hifParamImportOpen;
      el('hpImportBar').classList.toggle('hidden', !state.hifParamImportOpen);
      if (state.hifParamImportOpen) el('hpImportInput').focus();
    });

    el('btnApplyHpImport').addEventListener('click', () => {
      const raw = el('hpImportInput').value.trim();
      const dec = HifParams.decodeHifParams(raw);
      if (!dec.ok) {
        return showToast(`参数码无效：${dec.error}`, 3400);
      }
      state.hifParams = { ...dec.fullParams };
      state.hifParamImportOpen = false;
      saveHifParamsState();
      renderAll();
      showToast(`已导入 ${dec.changedKeys.length} 项自定义参数`);
    });

    el('btnResetHpInline').addEventListener('click', () => {
      state.hifParams = HifParams.getDefaultParams();
      saveHifParamsState();
      renderAll();
      showToast('已恢复全部 HIF 默认参数');
    });

    el('btnCopyHifExample').addEventListener('click', async () => {
      const cmd = el('btnCopyHifExample').getAttribute('data-example-cmd') || '';
      if (!cmd) return;
      const ok = await copyClipboard(cmd);
      showToast(ok ? `已复制示例：${cmd}` : `复制失败：${cmd}`);
    });

    el('chkAttachHifParams').addEventListener('change', (e) => {
      state.hifAttachParamsToCopy = Boolean(e.target.checked);
      saveHifAttachState();
    });
  }

  function renderStatsPanel() {
    const panel = el('statsPanel');
    if (state.activeTab === 'hifParams') {
      renderHifParamsStatsPanel(panel);
      return;
    }

    const summary = Codec.summarizeBox({
      supportMap: state.supportOwned,
      cidolSet: state.cidolOwned,
      supportCatalog: state.supportCatalog,
      cidolCatalog: state.cidolCatalog,
      characters: state.characters,
    });

    if (state.activeTab === 'support') {
      const s = summary.support;
      const attrTitles = { vo: 'VOCAL 声乐', da: 'DANCE 舞蹈', vi: 'VISUAL 视觉', as: 'ASSIST 辅助' };
      const chips = [
        { name: 'SSR 支援卡', owned: s.ssrOwned, total: s.ssrTotal, pct: s.ssrTotal ? Math.round((s.ssrOwned / s.ssrTotal) * 100) : 0, extra: `满破 ${s.maxBreakSsr}` },
        { name: 'SR 支援卡', owned: s.srOwned, total: s.srTotal, pct: s.srTotal ? Math.round((s.srOwned / s.srTotal) * 100) : 0, extra: `满破 ${s.maxBreakSr}` },
        ...['vo', 'da', 'vi', 'as'].map((k) => ({
          name: attrTitles[k],
          owned: s.byAttr[k].owned,
          total: s.byAttr[k].total,
          pct: s.byAttr[k].percent,
          extra: `满破 ${s.byAttr[k].maxBreak}`,
        })),
      ];

      panel.innerHTML = `
        <div class="stats-layout">
          <div class="stat-main-card">
            <div class="stat-main-top">
              <div>
                <div class="stat-label">支援卡总收集率</div>
                <div class="stat-big">${s.owned}<span style="font-size:15px;color:#94a3b8">/${s.total}</span></div>
              </div>
              <div class="stat-pct">${s.percent}%</div>
            </div>
            <div class="stat-subline">其中满破共 <strong>${s.maxBreakTotal}</strong> 张（SSR ${s.maxBreakSsr} / SR ${s.maxBreakSr}）</div>
            <div class="meter-track"><div class="meter-fill" style="width:${s.percent}%"></div></div>
          </div>
          <div class="stat-sub-grid">
            ${chips
              .map(
                (ch) => `
              <div class="stat-chip">
                <div class="stat-chip-row">
                  <span class="stat-chip-name">${ch.name}</span>
                  <span class="stat-chip-pct">${ch.pct}%</span>
                </div>
                <div class="stat-chip-num">${ch.owned}/${ch.total} · ${ch.extra}</div>
                <div class="meter-track"><div class="meter-fill" style="width:${ch.pct}%"></div></div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    } else {
      const c = summary.cidol;
      panel.innerHTML = `
        <div class="stats-layout">
          <div class="stat-main-card">
            <div class="stat-main-top">
              <div>
                <div class="stat-label">P卡与皮肤总收集</div>
                <div class="stat-big">${c.owned}<span style="font-size:15px;color:#94a3b8">/${c.total}</span></div>
              </div>
              <div class="stat-pct">${c.percent}%</div>
            </div>
            <div class="stat-subline">SSR ${c.ssrOwned}/${c.ssrTotal} · SR ${c.srOwned}/${c.srTotal} · R ${c.rOwned}/${c.rTotal}</div>
            <div class="meter-track"><div class="meter-fill" style="width:${c.percent}%"></div></div>
          </div>
          <div class="stat-sub-grid">
            ${c.byCharacter
              .map(
                (ch) => `
              <div class="stat-chip clickable ${state.filters.cidolCharacter === ch.code ? 'active-char' : ''}" data-stat-char="${escapeHtml(ch.code)}">
                <div class="stat-chip-row">
                  <span class="stat-chip-name">${escapeHtml(ch.name)}</span>
                  <span class="stat-chip-pct">${ch.percent}%</span>
                </div>
                <div class="stat-chip-num">${ch.owned}/${ch.total}（点按筛选）</div>
                <div class="meter-track"><div class="meter-fill" style="width:${ch.percent}%"></div></div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
      panel.querySelectorAll('[data-stat-char]').forEach((node) => {
        node.addEventListener('click', () => {
          const code = node.getAttribute('data-stat-char');
          state.filters.cidolCharacter = state.filters.cidolCharacter === code ? 'all' : code;
          renderAll();
        });
      });
    }
  }

  function toggleArrayItem(arr, val) {
    const idx = arr.indexOf(val);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(val);
  }

  function renderFilterBar() {
    const bar = el('filterBar');
    if (state.activeTab === 'hifParams') {
      bar.classList.add('hidden');
      bar.replaceChildren();
      return;
    }
    bar.classList.remove('hidden');
    const f = state.filters;

    if (state.activeTab === 'support') {
      bar.innerHTML = `
        <div class="filter-row">
          <div class="filter-group">
            <span class="filter-group-label">稀有度</span>
            <button class="f-btn ${f.supportRarity.includes('3') ? 'active-ssr' : ''}" data-s-rarity="3">SSR</button>
            <button class="f-btn ${f.supportRarity.includes('2') ? 'active-sr' : ''}" data-s-rarity="2">SR</button>
          </div>
          <div class="filter-group">
            <span class="filter-group-label">属性</span>
            <button class="f-btn ${f.supportAttr.includes('vo') ? 'active-vo' : ''}" data-s-attr="vo">VOCAL</button>
            <button class="f-btn ${f.supportAttr.includes('da') ? 'active-da' : ''}" data-s-attr="da">DANCE</button>
            <button class="f-btn ${f.supportAttr.includes('vi') ? 'active-vi' : ''}" data-s-attr="vi">VISUAL</button>
            <button class="f-btn ${f.supportAttr.includes('as') ? 'active-as' : ''}" data-s-attr="as">ASSIST</button>
          </div>
          <div class="filter-group">
            <span class="filter-group-label">流派</span>
            <button class="f-btn ${f.supportPlan.includes('Sense') ? 'active-sense' : ''}" data-s-plan="Sense">感性 Sense</button>
            <button class="f-btn ${f.supportPlan.includes('Logic') ? 'active-logic' : ''}" data-s-plan="Logic">理性 Logic</button>
            <button class="f-btn ${f.supportPlan.includes('Anomaly') ? 'active-anomaly' : ''}" data-s-plan="Anomaly">非凡 Anomaly</button>
            <button class="f-btn ${f.supportPlan.includes('Common') ? 'active-common' : ''}" data-s-plan="Common">通用</button>
          </div>
        </div>
        <div class="filter-row">
          <div class="filter-group">
            <span class="filter-group-label">持有</span>
            <button class="f-btn ${f.supportOwnedMode === 'all' ? 'active' : ''}" data-s-owned="all">全部</button>
            <button class="f-btn ${f.supportOwnedMode === 'owned' ? 'active' : ''}" data-s-owned="owned">已持有</button>
            <button class="f-btn ${f.supportOwnedMode === 'unowned' ? 'active' : ''}" data-s-owned="unowned">未持有</button>
          </div>
          <input id="supportSearchInput" class="search-input" type="search" placeholder="搜索卡名或编号..." value="${escapeHtml(f.supportQuery)}">
          <button id="btnResetSupportFilter" class="f-btn">重置筛选</button>
        </div>
      `;

      bar.querySelectorAll('[data-s-rarity]').forEach((b) =>
        b.addEventListener('click', () => {
          toggleArrayItem(f.supportRarity, b.getAttribute('data-s-rarity'));
          renderFilterBar();
          renderCardGrid();
        })
      );
      bar.querySelectorAll('[data-s-attr]').forEach((b) =>
        b.addEventListener('click', () => {
          toggleArrayItem(f.supportAttr, b.getAttribute('data-s-attr'));
          renderFilterBar();
          renderCardGrid();
        })
      );
      bar.querySelectorAll('[data-s-plan]').forEach((b) =>
        b.addEventListener('click', () => {
          toggleArrayItem(f.supportPlan, b.getAttribute('data-s-plan'));
          renderFilterBar();
          renderCardGrid();
        })
      );
      bar.querySelectorAll('[data-s-owned]').forEach((b) =>
        b.addEventListener('click', () => {
          f.supportOwnedMode = b.getAttribute('data-s-owned');
          renderFilterBar();
          renderCardGrid();
        })
      );
      el('supportSearchInput').addEventListener('input', (e) => {
        f.supportQuery = e.target.value;
        renderCardGrid();
      });
      el('btnResetSupportFilter').addEventListener('click', () => {
        f.supportRarity = [];
        f.supportAttr = [];
        f.supportPlan = [];
        f.supportOwnedMode = 'all';
        f.supportQuery = '';
        renderFilterBar();
        renderCardGrid();
      });
    } else {
      const chars = Object.entries(state.characters);
      bar.innerHTML = `
        <div class="filter-row">
          <div class="filter-group" style="flex:1">
            <span class="filter-group-label">偶像</span>
            <button class="f-btn ${f.cidolCharacter === 'all' ? 'active' : ''}" data-c-char="all">全部角色</button>
            ${chars
              .map(
                ([code, name]) =>
                  `<button class="f-btn ${f.cidolCharacter === code ? 'active' : ''}" data-c-char="${escapeHtml(code)}">${escapeHtml(name)}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="filter-row">
          <div class="filter-group">
            <span class="filter-group-label">立绘</span>
            <button class="f-btn ${f.cidolVariant === '1' ? 'active-ssr' : ''}" data-c-var="1">特训后</button>
            <button class="f-btn ${f.cidolVariant === '0' ? 'active-ssr' : ''}" data-c-var="0">特训前</button>
          </div>
          <div class="filter-group">
            <span class="filter-group-label">流派</span>
            <button class="f-btn ${f.cidolPlan.includes('Sense') ? 'active-sense' : ''}" data-c-plan="Sense">感性</button>
            <button class="f-btn ${f.cidolPlan.includes('Logic') ? 'active-logic' : ''}" data-c-plan="Logic">理性</button>
            <button class="f-btn ${f.cidolPlan.includes('Anomaly') ? 'active-anomaly' : ''}" data-c-plan="Anomaly">非凡</button>
          </div>
          <div class="filter-group">
            <span class="filter-group-label">持有</span>
            <button class="f-btn ${f.cidolOwnedMode === 'all' ? 'active' : ''}" data-c-owned="all">全部</button>
            <button class="f-btn ${f.cidolOwnedMode === 'owned' ? 'active' : ''}" data-c-owned="owned">已持有</button>
            <button class="f-btn ${f.cidolOwnedMode === 'unowned' ? 'active' : ''}" data-c-owned="unowned">未持有</button>
          </div>
          <input id="cidolSearchInput" class="search-input" type="search" placeholder="搜索皮肤名或偶像..." value="${escapeHtml(f.cidolQuery)}">
          <button id="btnResetCidolFilter" class="f-btn">重置筛选</button>
        </div>
      `;

      bar.querySelectorAll('[data-c-char]').forEach((b) =>
        b.addEventListener('click', () => {
          f.cidolCharacter = b.getAttribute('data-c-char');
          renderStatsPanel();
          renderFilterBar();
          renderCardGrid();
        })
      );
      bar.querySelectorAll('[data-c-var]').forEach((b) =>
        b.addEventListener('click', () => {
          f.cidolVariant = b.getAttribute('data-c-var');
          renderFilterBar();
          renderCardGrid();
        })
      );
      bar.querySelectorAll('[data-c-plan]').forEach((b) =>
        b.addEventListener('click', () => {
          toggleArrayItem(f.cidolPlan, b.getAttribute('data-c-plan'));
          renderFilterBar();
          renderCardGrid();
        })
      );
      bar.querySelectorAll('[data-c-owned]').forEach((b) =>
        b.addEventListener('click', () => {
          f.cidolOwnedMode = b.getAttribute('data-c-owned');
          renderFilterBar();
          renderCardGrid();
        })
      );
      el('cidolSearchInput').addEventListener('input', (e) => {
        f.cidolQuery = e.target.value;
        renderCardGrid();
      });
      el('btnResetCidolFilter').addEventListener('click', () => {
        f.cidolCharacter = 'all';
        f.cidolPlan = [];
        f.cidolOwnedMode = 'all';
        f.cidolQuery = '';
        renderStatsPanel();
        renderFilterBar();
        renderCardGrid();
      });
    }
  }

  function renderTipBanner() {
    const tip = el('tipBanner');
    const hasSupImg = state.manifestCardSet.size > 0;
    const hasCidImg = Object.keys(state.manifest.cidol || {}).length > 0;
    const imgStatus =
      hasSupImg || hasCidImg
        ? `已检测到本地卡面图资源（S卡 ${state.manifestCardSet.size} 张 / P卡 ${Object.keys(state.manifest.cidol || {}).length} 组）。`
        : '当前运行于无图轻量模式（未放入卡面图，自动显示流派渐变卡片）；后续使用 scripts/import_assets.py 导入图包后会自动切换高清卡面。';

    if (state.activeTab === 'support') {
      tip.innerHTML =
        `操作提示：点击卡片 <strong>左半边</strong> 降级，<strong>右半边</strong> 升级；或点上方「📷 截图导入 S卡」（支持长图与分段截图）。${imgStatus}`;
    } else if (state.activeTab === 'cidol') {
      tip.innerHTML = `操作提示：点击角色卡即可切换持有状态，点卡片下方「复制配卡指令」可一键复制 HIF 配卡指令发给机器人（若在「HIF 参数」页调整了常量会一并附带），点顶部统计条中的偶像名可快速筛出该角色。${imgStatus}`;
    } else {
      tip.innerHTML =
        '操作提示：在此修改任意 HIF 常量后，顶部会实时生成专属 <code>hp1_...</code> 参数代码；发 <code>hif配卡 角色+P卡名 参数码</code> 给机器人即可按你的参数算分出图（营业固定 6 次不可改）。';
    }
  }

  function patchSupportCardDom(key) {
    const c = state.supportByKey[key];
    if (!c) return false;
    const escKey = window.CSS && typeof CSS.escape === 'function' ? CSS.escape(key) : key;
    const wrap = el('cardGrid')?.querySelector(`[data-s-card="${escKey}"]`);
    if (!wrap) return false;
    const hasLevel = hasOwn(state.supportOwned, key);
    const lv = hasLevel ? state.supportOwned[key] : -1;
    const base = c.rarity === '3' ? 40 : 30;
    const lvLabel = lv === -1 ? '未持有' : `LV.${base + lv * 5}`;
    const box = wrap.querySelector('.s-card-box');
    if (box) {
      box.classList.toggle('is-owned', lv >= 0);
      box.classList.toggle('is-unowned', lv < 0);
      box.classList.toggle('is-max', lv === 4);
    }
    const badge = wrap.querySelector('.lv-badge');
    if (badge) {
      badge.textContent = lvLabel;
      badge.className = `lv-badge ${lv === -1 ? 'off' : lv === 4 ? 'max' : 'on'}`;
    }
    wrap.querySelectorAll('.quick-lv-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.getAttribute('data-quick-lv')) === lv);
    });
    return true;
  }

  function setSupportBreakLevel(key, nextLv) {
    if (nextLv < 0 || nextLv > 4) {
      delete state.supportOwned[key];
    } else {
      state.supportOwned[key] = nextLv;
    }
    saveSupportState();
    renderHeaderActions();
    renderStatsPanel();
    if (state.filters.supportOwnedMode === 'all' && patchSupportCardDom(key)) {
      return;
    }
    renderCardGrid();
  }

  function patchCidolCardDom(key) {
    const escKey = window.CSS && typeof CSS.escape === 'function' ? CSS.escape(key) : key;
    const cardEl = el('cardGrid')?.querySelector(`[data-c-card="${escKey}"]`);
    if (!cardEl) return false;
    const owned = Boolean(state.cidolOwned[key]);
    cardEl.classList.toggle('is-owned', owned);
    cardEl.classList.toggle('is-unowned', !owned);
    cardEl.setAttribute('aria-pressed', owned ? 'true' : 'false');
    const media = cardEl.querySelector('.c-card-media');
    if (media) {
      const flag = media.querySelector('.owned-flag');
      if (owned && !flag) {
        const span = document.createElement('span');
        span.className = 'owned-flag';
        span.textContent = '已拥有';
        media.appendChild(span);
      } else if (!owned && flag) {
        flag.remove();
      }
    }
    return true;
  }

  function toggleCidolOwned(key) {
    if (!key) return;
    if (state.cidolOwned[key]) delete state.cidolOwned[key];
    else state.cidolOwned[key] = true;
    saveCidolState();
    renderHeaderActions();
    renderStatsPanel();
    if (state.filters.cidolOwnedMode === 'all' && patchCidolCardDom(key)) {
      return;
    }
    renderCardGrid();
  }

  function buildImgPriorityAttrs(idx) {
    if (idx < 2) return 'fetchpriority="high" decoding="async"';
    if (idx < 8) return 'decoding="async"';
    return 'loading="lazy" decoding="async"';
  }

  function renderCardGrid() {
    const grid = el('cardGrid');
    grid.className = `card-grid mode-${state.activeTab}`;

    if (state.activeTab === 'support') {
      const list = getFilteredSupportCards();
      if (list.length === 0) {
        grid.innerHTML = '<div class="empty-state">没有符合筛选条件的支援卡</div>';
        return;
      }

      grid.innerHTML = list
        .map((c, idx) => {
          const hasLevel = Object.prototype.hasOwnProperty.call(state.supportOwned, c.key);
          const lv = hasLevel ? state.supportOwned[c.key] : -1;
          const base = c.rarity === '3' ? 40 : 30;
          const lvLabel = lv === -1 ? '未持有' : `LV.${base + lv * 5}`;
          const quickLevels = [0, 1, 2, 3, 4];
          const hasImg = state.manifestCardSet.has(c.key);
          const attrUpper = (c.attr || '').toUpperCase();
          const deferClass = idx >= 12 ? ' is-deferred' : '';

          const mediaHtml = hasImg
            ? `<img class="card-real-img" ${buildImgPriorityAttrs(idx)} src="./${escapeHtml(c.image)}" alt="${escapeHtml(c.name)}">`
            : `<div class="vector-card-art plan-${escapeHtml(c.plan)}">
                 <div class="vector-stripe"></div>
                 <div class="vector-card-title">${escapeHtml(c.name)}</div>
                 <div class="vector-card-sub">${escapeHtml(c.plan)} · #${escapeHtml(c.number)}</div>
               </div>`;

          return `
            <div class="s-card-wrap${deferClass}" data-s-card="${escapeHtml(c.key)}">
              <div class="s-card-box rarity-${escapeHtml(c.rarity)} ${lv >= 0 ? 'is-owned' : 'is-unowned'} ${lv === 4 ? 'is-max' : ''}">
                ${mediaHtml}
                <div class="card-badges-top">
                  <span class="rarity-pill r-${escapeHtml(c.rarity)}">${c.rarity === '3' ? 'SSR' : 'SR'}</span>
                  <span class="attr-pill attr-${escapeHtml(c.attr)}">${escapeHtml(attrUpper)}</span>
                </div>
                <div class="card-bottom-overlay">
                  <span class="lv-badge ${lv === -1 ? 'off' : lv === 4 ? 'max' : 'on'}">${lvLabel}</span>
                  <span class="card-mini-meta">${escapeHtml(c.name)}</span>
                </div>
                <div class="tap-zones">
                  <div class="tap-zone" data-step="-1" title="降级"></div>
                  <div class="tap-zone" data-step="1" title="升级"></div>
                </div>
              </div>
              <div class="quick-lv-bar">
                ${quickLevels
                  .map(
                    (qIdx) =>
                      `<button type="button" class="quick-lv-btn ${lv === qIdx ? 'active' : ''}" data-quick-lv="${qIdx}">${base + qIdx * 5}</button>`
                  )
                  .join('')}
              </div>
            </div>
          `;
        })
        .join('');
    } else if (state.activeTab === 'cidol') {
      const list = getFilteredCidolSkins();
      if (list.length === 0) {
        grid.innerHTML = '<div class="empty-state">没有符合筛选条件的角色或皮肤</div>';
        return;
      }
      const paramsCode = state.hifAttachParamsToCopy ? HifParams.encodeHifParams(state.hifParams) : '';

      grid.innerHTML = list
        .map((s, idx) => {
          const owned = !!state.cidolOwned[s.key];
          const charName = state.characters[s.character] || s.character.toUpperCase();
          const availVariants = (state.manifest.cidol && state.manifest.cidol[s.key]) || [];
          const chosenVar = availVariants.includes(state.filters.cidolVariant)
            ? state.filters.cidolVariant
            : availVariants[0] || '';
          const hasImg = Boolean(chosenVar && s.images && s.images[chosenVar]);
          const deferClass = idx >= 12 ? ' is-deferred' : '';

          const mediaHtml = hasImg
            ? `<img ${buildImgPriorityAttrs(idx)} src="./${escapeHtml(s.images[chosenVar])}" alt="${escapeHtml(s.name)}">`
            : `<div class="vector-card-art plan-${escapeHtml(s.plan)}">
                 <div class="vector-stripe"></div>
                 <div class="vector-card-title">${escapeHtml(s.name)}</div>
                 <div class="vector-card-sub">${escapeHtml(charName)} · ${escapeHtml(s.plan)}</div>
               </div>`;

          const targetName = s.isSkinVariant && s.baseName ? s.baseName : s.name;
          const baseCmd = `hif配卡 ${charName} ${targetName}`;
          const hifCmd = paramsCode ? `${baseCmd} ${paramsCode}` : baseCmd;
          const btnLabel = paramsCode ? '📋 复制配卡指令 (含参数)' : '📋 复制配卡指令';

          return `
            <div class="c-card ${owned ? 'is-owned' : 'is-unowned'}${deferClass}" data-c-card="${escapeHtml(s.key)}" tabindex="0" role="button" aria-pressed="${owned ? 'true' : 'false'}">
              <div class="c-card-media">
                ${mediaHtml}
                <div class="card-badges-top">
                  <span class="rarity-pill r-${escapeHtml(s.rarity)}">${s.rarity === '3' ? 'SSR' : s.rarity === '2' ? 'SR' : 'R'}</span>
                </div>
                ${owned ? '<span class="owned-flag">已拥有</span>' : ''}
              </div>
              <div class="c-card-footer">
                <div class="c-card-top">
                  <span class="c-char-name">${escapeHtml(charName)}</span>
                  <span class="c-plan-tag plan-badge-${escapeHtml(s.plan)}">${escapeHtml(s.plan)}</span>
                </div>
                <div class="c-skin-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</div>
                <button
                  type="button"
                  class="c-hif-copy-btn ${paramsCode ? 'has-params' : ''}"
                  data-copy-hif="${escapeHtml(hifCmd)}"
                  data-default-label="${escapeHtml(btnLabel)}"
                  title="复制指令：${escapeHtml(hifCmd)}"
                >${btnLabel}</button>
              </div>
            </div>
          `;
        })
        .join('');
    } else {
      grid.className = 'card-grid mode-hif-params';
      grid.innerHTML = HifParams.PARAM_GROUPS.map(
        (grp) => `
          <section class="hp-group-card glass-panel">
            <div class="hp-group-head">
              <div>
                <h3 class="hp-group-title">${escapeHtml(grp.title)}</h3>
                <p class="hp-group-desc">${escapeHtml(grp.desc)}</p>
              </div>
            </div>
            <div class="hp-items-grid">
              ${grp.items
                .map((spec) => {
                  const curVal = state.hifParams[spec.key];
                  const isMod = !spec.locked && curVal !== spec.defaultVal;
                  const unit = spec.unit || '';
                  const defLabel = spec.locked
                    ? `固定 ${spec.defaultVal}${unit}`
                    : spec.control === 'select' && Array.isArray(spec.options)
                      ? `默认 ${(spec.options.find((o) => o.value === spec.defaultVal) || {}).shortLabel || spec.defaultVal}`
                      : `默认 ${spec.defaultVal}${unit}`;
                  if (spec.locked) {
                    return `
                      <div class="hp-item is-locked" data-hp-item="${escapeHtml(spec.key)}">
                        <div class="hp-item-top">
                          <span class="hp-item-label">${escapeHtml(spec.label)}</span>
                          <span class="hp-lock-badge">🔒 固定</span>
                        </div>
                        <div class="hp-locked-val">${spec.defaultVal}${escapeHtml(unit)} <small>(不可修改)</small></div>
                      </div>
                    `;
                  }
                  if (spec.control === 'select' && Array.isArray(spec.options)) {
                    return `
                      <div class="hp-item hp-item-choice ${isMod ? 'is-modified' : ''}" data-hp-item="${escapeHtml(spec.key)}">
                        <div class="hp-item-top">
                          <span class="hp-item-label">${escapeHtml(spec.label)}</span>
                          <span class="hp-item-def">${escapeHtml(defLabel)}</span>
                        </div>
                        <div class="hp-choice-group" data-hp-choice-group="${escapeHtml(spec.key)}">
                          ${spec.options
                            .map(
                              (opt) => `
                            <button
                              type="button"
                              class="hp-choice-btn attr-${escapeHtml(opt.attrClass || 'auto')} ${curVal === opt.value ? 'is-active' : ''}"
                              data-hp-choice-key="${escapeHtml(spec.key)}"
                              data-hp-choice-val="${opt.value}"
                            >${escapeHtml(opt.label)}</button>
                          `
                            )
                            .join('')}
                        </div>
                      </div>
                    `;
                  }
                  return `
                    <div class="hp-item ${isMod ? 'is-modified' : ''}" data-hp-item="${escapeHtml(spec.key)}">
                      <div class="hp-item-top">
                        <span class="hp-item-label">${escapeHtml(spec.label)}</span>
                        <span class="hp-item-def">${escapeHtml(defLabel)}</span>
                      </div>
                      <div class="hp-stepper">
                        <button type="button" class="hp-step-btn" data-hp-step="-1" data-hp-key="${escapeHtml(spec.key)}" title="减少">−</button>
                        <input
                          type="number"
                          class="hp-input"
                          data-hp-input="${escapeHtml(spec.key)}"
                          value="${curVal}"
                          min="${spec.min}"
                          max="${spec.max}"
                          step="${spec.step}"
                        >
                        <button type="button" class="hp-step-btn" data-hp-step="1" data-hp-key="${escapeHtml(spec.key)}" title="增加">+</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>
        `
      ).join('');

      const applyParamChange = (key, rawVal, syncInput) => {
        const spec = hasOwn(HifParams.PARAM_SPECS, key) ? HifParams.PARAM_SPECS[key] : null;
        if (!spec || spec.locked) return;
        const norm = HifParams.normalizeValue(spec, rawVal);
        const itemEl = grid.querySelector(`[data-hp-item="${key}"]`);
        const inputEl = grid.querySelector(`[data-hp-input="${key}"]`);
        if (!norm.ok) {
          if (syncInput && inputEl) {
            inputEl.value = state.hifParams[key];
            showToast(norm.error, 2600);
          }
          return;
        }
        state.hifParams[key] = norm.value;
        saveHifParamsState();
        if (syncInput && inputEl) {
          inputEl.value = norm.value;
        }
        if (itemEl) {
          itemEl.classList.toggle('is-modified', norm.value !== spec.defaultVal);
        }
        const choiceGroupEl = grid.querySelector(`[data-hp-choice-group="${key}"]`);
        if (choiceGroupEl) {
          choiceGroupEl.querySelectorAll('[data-hp-choice-val]').forEach((btn) => {
            btn.classList.toggle('is-active', Number(btn.getAttribute('data-hp-choice-val')) === norm.value);
          });
        }
        updateHifParamsPanelUi();
      };

      grid.querySelectorAll('[data-hp-choice-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-hp-choice-key');
          const val = Number(btn.getAttribute('data-hp-choice-val'));
          applyParamChange(key, val, true);
        });
      });

      grid.querySelectorAll('[data-hp-step]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-hp-key');
          const spec = hasOwn(HifParams.PARAM_SPECS, key) ? HifParams.PARAM_SPECS[key] : null;
          if (!spec || spec.locked) return;
          const dir = Number(btn.getAttribute('data-hp-step'));
          const cur = Number(state.hifParams[key]);
          const nextRaw = spec.type === 'float' ? Math.round((cur + dir * spec.step) * 100) / 100 : cur + dir * spec.step;
          const clamped = Math.max(spec.min, Math.min(spec.max, nextRaw));
          applyParamChange(key, clamped, true);
        });
      });

      grid.querySelectorAll('[data-hp-input]').forEach((inp) => {
        const key = inp.getAttribute('data-hp-input');
        inp.addEventListener('input', () => {
          if (inp.value === '') return;
          applyParamChange(key, inp.value, false);
        });
        inp.addEventListener('change', () => {
          applyParamChange(key, inp.value, true);
        });
        inp.addEventListener('blur', () => {
          applyParamChange(key, inp.value, true);
        });
      });
    }
  }

  function renderAll() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === state.activeTab);
    });
    renderHeaderActions();
    renderStatsPanel();
    renderFilterBar();
    renderTipBanner();
    renderCardGrid();
  }

  async function publishShortCode() {
    const box = getSupportExportString();
    const cidol = getCidolExportString();
    if (!box && !cidol) return;

    state.shortBusy = true;
    el('btnShortCode').textContent = '正在写入云端短码...';
    renderHeaderActions();

    try {
      const res = await fetch('./api/binds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ box, cidol }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 || res.status === 404 || res.status === 405) {
          throw new Error(
            data.message ||
              '短码云端服务尚未启用（需先部署到 Cloudflare Pages 并绑定 BOX_BINDS KV）；现在可先直接复制下方的 Base64 代码发给机器人绑定！'
          );
        }
        throw new Error(data.message || `请求失败 (${res.status})`);
      }

      const code = typeof data.code === 'string' ? data.code.trim().toLowerCase() : '';
      if (!Codec.SHORT_CODE_RE.test(code)) {
        throw new Error('短码服务返回格式异常，请稍后重试或改用 Base64 长码。');
      }
      const botCmd = `@机器人 绑定box ${code}`;
      el('shortCodeValue').textContent = code;
      el('botCmdPreview').textContent = botCmd;
      el('shortCodeBanner').classList.remove('hidden');

      const copied = await copyClipboard(code);
      showToast(
        copied ? `短码 ${code} 已生成并复制到剪贴板！` : `短码 ${code} 已生成，请点击下方复制指令或手动复制`,
        3400
      );
    } catch (err) {
      alert(err && err.message ? err.message : String(err));
    } finally {
      state.shortBusy = false;
      el('btnShortCode').textContent = '生成并复制 9 位短码 (g########)';
      renderHeaderActions();
    }
  }

  async function handleImport() {
    if (!state.catalogReady) {
      showToast('卡池目录尚未加载完成，请稍后再试');
      return;
    }
    if (state.importBusy) return;
    const raw = el('importTextarea').value.trim();
    const errEl = el('importError');
    const confirmBtn = el('btnConfirmImport');
    errEl.classList.add('hidden');
    if (!raw) {
      errEl.textContent = '请先粘贴代码或短码';
      errEl.classList.remove('hidden');
      return;
    }

    state.importBusy = true;
    confirmBtn.disabled = true;
    confirmBtn.textContent = '正在解析...';

    try {
      const detected = Codec.detectCodePayload(raw, state.supportByKey, state.cidolByKey);
      if (detected.kind === 'short') {
        const res = await fetch(`./api/binds/${encodeURIComponent(detected.code)}`, { cache: 'no-store' });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload.message || `短码读取失败 (${res.status})`);
        }
        if (!el('importModal').open || el('importModal').hasAttribute('data-closing')) {
          return;
        }

        const decSup = payload.box
          ? Codec.decodeSupportBox(payload.box, state.supportByKey)
          : { ok: true, items: [], map: {} };
        if (!decSup.ok) throw new Error(decSup.error);

        const decCid = payload.cidol
          ? Codec.decodeCidolBox(payload.cidol, state.cidolByKey)
          : { ok: true, items: [], set: {} };
        if (!decCid.ok) throw new Error(decCid.error);

        if (decSup.items.length === 0 && decCid.items.length === 0) {
          throw new Error('该短码中没有任何有效卡片数据');
        }

        const hasLocalAny =
          Object.keys(state.supportOwned).length > 0 || Object.keys(state.cidolOwned).length > 0;
        if (
          hasLocalAny &&
          !confirm('导入短码将用云端完整快照覆盖当前本地的支援卡与角色皮肤记录（未含分区将清空），确定继续吗？')
        ) {
          return;
        }

        state.supportOwned = decSup.map;
        saveSupportState();
        state.cidolOwned = decCid.set;
        saveCidolState();

        closeModal('importModal');
        renderAll();
        showToast(`短码导入成功：S卡 ${decSup.items.length} 张、P卡 ${decCid.items.length} 项`);
        return;
      }

      if (detected.kind === 'support') {
        if (
          Object.keys(state.supportOwned).length > 0 &&
          !confirm('当前已有已勾选的支援卡，导入将覆盖现有支援卡记录，确定继续吗？')
        ) {
          return;
        }
        state.supportOwned = detected.decoded.map;
        saveSupportState();
        state.activeTab = 'support';
        closeModal('importModal');
        renderAll();
        showToast(`支援卡导入成功：共 ${detected.decoded.items.length} 张`);
        return;
      }

      if (detected.kind === 'cidol') {
        if (
          Object.keys(state.cidolOwned).length > 0 &&
          !confirm('当前已有已勾选的角色与皮肤，导入将覆盖现有角色皮肤记录，确定继续吗？')
        ) {
          return;
        }
        state.cidolOwned = detected.decoded.set;
        saveCidolState();
        state.activeTab = 'cidol';
        closeModal('importModal');
        renderAll();
        showToast(`角色皮肤导入成功：共 ${detected.decoded.items.length} 项`);
        return;
      }

      throw new Error(detected.error || '无法识别的代码格式');
    } catch (err) {
      errEl.textContent = err && err.message ? err.message : String(err);
      errEl.classList.remove('hidden');
    } finally {
      state.importBusy = false;
      confirmBtn.disabled = false;
      confirmBtn.textContent = '解析并导入';
    }
  }

  function resetScreenshotModalState() {
    state.shotRunId += 1;
    state.shotBusy = false;
    state.shotItems = [];
    state.shotScannedFiles = 0;
    el('shotFileInput').value = '';
    el('shotProgress').classList.add('hidden');
    el('shotProgress').textContent = '';
    el('shotError').classList.add('hidden');
    el('shotError').textContent = '';
    el('shotReviewSection').classList.add('hidden');
    el('shotResultGrid').replaceChildren();
    el('btnClearShots').classList.add('hidden');
    el('btnConfirmShotImport').disabled = true;
    el('btnConfirmShotImport').textContent = '确认导入支援卡';
  }

  async function ensureFingerprintDb() {
    if (state.fingerprintDb) return state.fingerprintDb;
    if (!ScreenshotImporter) {
      throw new Error('截图识别模块未能加载，请刷新页面后重试。');
    }
    const payload = await fetchJsonSafe('./data/support-fingerprints.json');
    state.fingerprintDb = ScreenshotImporter.decodeFingerprintDb(payload);
    return state.fingerprintDb;
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`无法读取图片文件：${file.name}`));
      };
      img.src = url;
    });
  }

  function updateShotConfirmButton() {
    const enabledCount = state.shotItems.filter((it) => it.enabled).length;
    const btn = el('btnConfirmShotImport');
    btn.disabled = state.shotBusy || enabledCount === 0;
    btn.textContent = enabledCount > 0 ? `确认导入 ${enabledCount} 张支援卡` : '确认导入支援卡';
  }

  function renderShotResults() {
    const reviewSection = el('shotReviewSection');
    const summaryEl = el('shotSummaryText');
    const grid = el('shotResultGrid');

    if (!state.shotItems.length) {
      reviewSection.classList.add('hidden');
      updateShotConfirmButton();
      return;
    }

    reviewSection.classList.remove('hidden');
    el('btnClearShots').classList.remove('hidden');

    const reviewCount = state.shotItems.filter((it) => it.needsReview).length;
    const warnHtml = reviewCount > 0 ? `<span class="warn-badge">${reviewCount} 张建议核对</span>` : '';
    summaryEl.innerHTML =
      `已扫描 <strong>${state.shotScannedFiles}</strong> 张截图，识别到 <strong>${state.shotItems.length}</strong> 张支援卡（已自动去重合并）${warnHtml}`;

    grid.innerHTML = state.shotItems
      .map((item, idx) => {
        const card = state.supportByKey[item.key];
        const cardName = card ? card.name : item.key;
        const rarityTag = card ? (card.rarity === '3' ? 'SSR' : 'SR') : '';
        const attrTag = card ? card.attr.toUpperCase() : '';
        const hasThumbImg = Boolean(card && state.manifestCardSet.has(card.key));
        const imgSrc = hasThumbImg ? `./${card.image}` : '';
        const thumbHtml = hasThumbImg
          ? `<img class="shot-thumb" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(cardName)}" loading="lazy">`
          : `<div class="shot-thumb vector-card-art plan-${escapeHtml((card && card.plan) || 'Common')}">
               <div class="vector-stripe"></div>
               <div class="vector-card-title">${escapeHtml(cardName)}</div>
             </div>`;
        const pctSim = Math.round((item.rawSim || 0) * 100);
        const pillClass = item.needsReview ? 'warn' : 'ok';
        const pillLabel = item.conflict
          ? `位置冲突待核对 ${pctSim}%`
          : item.needsReview
            ? `建议核对 ${pctSim}%`
            : `匹配 ${pctSim}%`;

        const candOptions = (item.candidates || [])
          .map((c) => {
            const cCard = state.supportByKey[c.key];
            const cLabel = cCard
              ? `${cCard.rarity === '3' ? 'SSR' : 'SR'} · ${cCard.name} (${Math.round(c.rawSim * 100)}%)`
              : c.key;
            return `<option value="${escapeHtml(c.key)}" ${c.key === item.key ? 'selected' : ''}>${escapeHtml(cLabel)}</option>`;
          })
          .join('');

        const lvBtns = [0, 1, 2, 3, 4]
          .map(
            (lv) =>
              `<button type="button" class="shot-lv-btn ${item.breakLevel === lv ? 'active' : ''}" data-shot-idx="${idx}" data-shot-lv="${lv}">${lv}破</button>`
          )
          .join('');

        return `
          <div class="shot-item ${item.needsReview ? 'is-review' : ''} ${item.enabled ? '' : 'is-disabled'}" data-shot-card="${idx}">
            <div class="shot-item-head">
              <label class="shot-check-label">
                <input type="checkbox" data-shot-toggle="${idx}" ${item.enabled ? 'checked' : ''}>
                <span>${escapeHtml(rarityTag)} ${escapeHtml(attrTag)}</span>
              </label>
              <span class="shot-conf-pill ${pillClass}">${escapeHtml(pillLabel)}</span>
            </div>
            ${thumbHtml}
            <div class="shot-card-name" title="${escapeHtml(cardName)}">${escapeHtml(cardName)}</div>
            <div class="shot-lv-row">${lvBtns}</div>
            ${candOptions ? `<select class="shot-cand-select" data-shot-cand="${idx}" title="识别偏差时可点此切换候选卡">${candOptions}</select>` : ''}
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-shot-toggle]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const idx = Number(cb.getAttribute('data-shot-toggle'));
        if (!state.shotItems[idx]) return;
        state.shotItems[idx].enabled = cb.checked;
        const cardEl = grid.querySelector(`[data-shot-card="${idx}"]`);
        if (cardEl) cardEl.classList.toggle('is-disabled', !cb.checked);
        updateShotConfirmButton();
      });
    });

    grid.querySelectorAll('[data-shot-lv]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-shot-idx'));
        const lv = Number(btn.getAttribute('data-shot-lv'));
        const item = state.shotItems[idx];
        if (!item) return;
        item.breakLevel = lv;
        item.enabled = true;
        const cardEl = grid.querySelector(`[data-shot-card="${idx}"]`);
        if (cardEl) {
          cardEl.classList.remove('is-disabled');
          const chk = cardEl.querySelector(`[data-shot-toggle="${idx}"]`);
          if (chk) chk.checked = true;
          cardEl.querySelectorAll('.shot-lv-btn').forEach((b) => {
            b.classList.toggle('active', Number(b.getAttribute('data-shot-lv')) === lv);
          });
        }
        updateShotConfirmButton();
      });
    });

    grid.querySelectorAll('[data-shot-cand]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.getAttribute('data-shot-cand'));
        const item = state.shotItems[idx];
        if (!item) return;
        const nextKey = sel.value;
        const dupIdx = state.shotItems.findIndex((other, i) => i !== idx && other.key === nextKey);
        if (dupIdx >= 0) {
          // 候选切换与已有项重名时合并去重，保留当前选中的突破数并提示
          state.shotItems[dupIdx].breakLevel = item.breakLevel;
          state.shotItems[dupIdx].enabled = true;
          state.shotItems[dupIdx].needsReview = false;
          state.shotItems[dupIdx].conflict = false;
          state.shotItems.splice(idx, 1);
          const dupCard = state.supportByKey[nextKey];
          showToast(`列表中已存在「${dupCard ? dupCard.name : nextKey}」，已合并为同一条目`, 2800);
        } else {
          item.key = nextKey;
          item.needsReview = false;
          item.conflict = false;
          item.enabled = true;
        }
        const scrollTop = el('screenshotModal').querySelector('.modal-body').scrollTop;
        renderShotResults();
        el('screenshotModal').querySelector('.modal-body').scrollTop = scrollTop;
      });
    });

    updateShotConfirmButton();
  }

  async function processShotFiles(fileList) {
    if (!state.catalogReady) {
      showToast('卡池目录尚未加载完成，请稍后再试');
      return;
    }
    const files = Array.from(fileList || []).filter((f) => f && (!f.type || /^image\//i.test(f.type)));
    if (!files.length || state.shotBusy) return;

    const runId = ++state.shotRunId;
    const progressEl = el('shotProgress');
    const errEl = el('shotError');
    state.shotBusy = true;
    errEl.classList.add('hidden');
    progressEl.classList.remove('hidden');
    progressEl.textContent = '正在加载支援卡特征指纹库（仅首次需要）...';
    el('btnConfirmShotImport').disabled = true;

    try {
      const db = await ensureFingerprintDb();
      if (runId !== state.shotRunId) return;
      const allDetections = [];
      const fileStatuses = [];
      let validFiles = 0;

      for (let i = 0; i < files.length; i += 1) {
        if (runId !== state.shotRunId) return;
        const file = files[i];
        progressEl.textContent = `正在本地识别第 ${i + 1} / ${files.length} 张截图（长图自动分带扫描）：${file.name}...`;
        await new Promise((r) => setTimeout(r, 16));
        if (runId !== state.shotRunId) return;
        try {
          const img = await loadImageFile(file);
          if (runId !== state.shotRunId) return;
          const res = ScreenshotImporter.scanImageElement(img, db, state.supportByKey, {
            sourceName: `${i}:${file.name}`,
          });
          if (res.detections.length > 0) {
            validFiles += 1;
            allDetections.push(...res.detections);
            fileStatuses.push(`${file.name}（命中 ${res.detections.length} 格）`);
          } else {
            fileStatuses.push(`${file.name}（未检测到网格）`);
          }
        } catch (fileErr) {
          const reason = fileErr && fileErr.message ? fileErr.message : String(fileErr);
          fileStatuses.push(`${file.name}（失败：${reason}）`);
        }
      }

      if (runId !== state.shotRunId) return;
      if (allDetections.length === 0) {
        throw new Error(
          `未能从所选图片中检测到「支援卡一览」的 3 列卡池网格。请使用竖屏手机截取的「支援卡一览」界面（支持长图与分段截图，暂不支持横屏、iPad、深色界面或 P 卡截图）。文件状态：${fileStatuses.join('；')}`
        );
      }

      const merged = ScreenshotImporter.mergeRecognizedDetections(allDetections, state.supportByKey);
      state.shotScannedFiles = files.length;
      state.shotItems = merged.items.map((it) => ({
        ...it,
        enabled: true,
      }));

      progressEl.textContent =
        `识别完成：共读取 ${files.length} 张图片（${validFiles} 张有效命中），累计扫描 ${merged.totalScannedCards} 格，去重后得到 ${merged.uniqueCount} 张支援卡。明细：${fileStatuses.join('；')}`;
      renderShotResults();
    } catch (err) {
      if (runId !== state.shotRunId) return;
      errEl.textContent = err && err.message ? err.message : String(err);
      errEl.classList.remove('hidden');
      progressEl.classList.add('hidden');
    } finally {
      if (runId === state.shotRunId) {
        state.shotBusy = false;
        el('shotFileInput').value = '';
        updateShotConfirmButton();
      }
    }
  }

  function handleConfirmShotImport() {
    const selected = state.shotItems.filter((it) => it.enabled && state.supportByKey[it.key]);
    if (!selected.length) return;

    const modeRadio = document.querySelector('input[name="shotImportMode"]:checked');
    const mode = modeRadio ? modeRadio.value : 'merge';
    const nextOwned = mode === 'replace' ? {} : { ...state.supportOwned };

    for (const item of selected) {
      nextOwned[item.key] = item.breakLevel;
    }

    state.supportOwned = nextOwned;
    saveSupportState();
    state.activeTab = 'support';
    closeModal('screenshotModal');
    renderAll();
    showToast(`已从截图导入 ${selected.length} 张支援卡！点击“生成并复制 9 位短码”即可发给 QQ 机器人绑定`, 3400);
  }

  async function handleExportImage(mode) {
    if (state.exportBusy) return;
    if (mode !== 'support' && mode !== 'cidol' && mode !== 'all') return;
    const btn = mode === 'all' ? el('btnExportAllImg') : el('btnExportCurrentImg');
    const labelEl = mode === 'all' ? el('btnExportAllLabel') : el('btnExportCurrentLabel');
    state.exportBusy = true;
    if (labelEl) labelEl.textContent = '正在生成长图...';
    renderHeaderActions();

    try {
      const allOwnedSupport = state.supportCatalog.filter((c) => hasOwn(state.supportOwned, c.key));
      const charOrder = Object.keys(state.characters);
      const allOwnedCidol = state.cidolCatalog
        .filter((s) => hasOwn(state.cidolOwned, s.key) && !!state.cidolOwned[s.key])
        .sort((a, b) => {
          const ia = charOrder.indexOf(a.character);
          const ib = charOrder.indexOf(b.character);
          return (
            (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) ||
            Number(b.rarity) - Number(a.rarity) ||
            b.number.localeCompare(a.number)
          );
        });

      const filteredSupport = getFilteredSupportCards().filter((c) => hasOwn(state.supportOwned, c.key));
      const filteredCidol = getFilteredCidolSkins().filter((s) => !!state.cidolOwned[s.key]);

      const exportSupportList =
        mode === 'cidol'
          ? []
          : mode === 'all'
            ? allOwnedSupport
            : filteredSupport.length
              ? filteredSupport
              : allOwnedSupport;
      const exportCidolList =
        mode === 'support'
          ? []
          : mode === 'all'
            ? allOwnedCidol
            : filteredCidol.length
              ? filteredCidol
              : allOwnedCidol;

      const summary = Codec.summarizeBox({
        supportMap: state.supportOwned,
        cidolSet: state.cidolOwned,
        supportCatalog: state.supportCatalog,
        cidolCatalog: state.cidolCatalog,
        characters: state.characters,
      });

      const dataUrl = await CanvasExport.renderSummaryCanvas({
        mode,
        supportList: exportSupportList,
        supportMap: state.supportOwned,
        cidolList: exportCidolList,
        characters: state.characters,
        cidolVariant: state.filters.cidolVariant,
        manifest: state.manifest,
        summary,
      });

      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        throw new Error('图片生成结果异常，请稍后重试。');
      }

      el('generatedPreviewImg').src = dataUrl;
      el('btnDownloadImage').href = dataUrl;
      el('btnDownloadImage').download = `gkms_box_${mode}_${Date.now()}.jpg`;
      openModal('imageModal', null, btn);
    } catch (err) {
      alert(err && err.message ? err.message : String(err));
    } finally {
      state.exportBusy = false;
      renderHeaderActions();
    }
  }

  function bindGlobalEvents() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.getAttribute('data-tab');
        renderAll();
      });
    });

    const bindCopyChip = (id, getCode, emptyMsg, okMsg) => {
      const node = el(id);
      const trigger = async () => {
        const code = getCode();
        if (!code) return showToast(emptyMsg);
        const ok = await copyClipboard(code);
        showToast(ok ? okMsg : '复制失败，请检查浏览器剪贴板权限', ok ? 2600 : 3400);
      };
      node.addEventListener('click', trigger);
      node.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          trigger();
        }
      });
    };
    bindCopyChip('chipCopySupport', getSupportExportString, '请先至少勾选 1 张支援卡', '已复制支援卡 Base64 代码');
    bindCopyChip('chipCopyCidol', getCidolExportString, '请先至少勾选 1 张角色卡', '已复制角色皮肤 Base64 代码');

    el('btnCopyBotCmd').addEventListener('click', async () => {
      const cmd = el('botCmdPreview').textContent;
      if (cmd) {
        const ok = await copyClipboard(cmd);
        showToast(ok ? '已复制 QQ 机器人绑定指令' : `复制失败，请手动复制：${cmd}`, ok ? 2600 : 3600);
      }
    });

    el('btnShortCode').addEventListener('click', publishShortCode);
    el('btnExportCurrentImg').addEventListener('click', () => handleExportImage(state.activeTab));
    el('btnExportAllImg').addEventListener('click', () => handleExportImage('all'));

    el('btnOpenImport').addEventListener('click', () => {
      if (!state.catalogReady) return showToast('卡池目录尚未加载完成，请稍后再试');
      el('importError').classList.add('hidden');
      el('importTextarea').value = '';
      openModal('importModal', el('importTextarea'));
    });
    el('btnConfirmImport').addEventListener('click', handleImport);

    if (el('btnCopyAllMaxSupport')) {
      el('btnCopyAllMaxSupport').addEventListener('click', async () => {
        const count = state.supportCatalog.length;
        if (!count) return showToast('卡池目录尚未加载完成');
        const code = getAllMaxSupportExportString();
        if (!code) return showToast('生成全解锁 S卡代码失败');
        const ok = await copyClipboard(code);
        showToast(
          ok
            ? `已生成并复制全解锁 S卡代码（共 ${count} 张全 4 破，未改动当前 BOX）`
            : '复制失败，请检查浏览器剪贴板权限',
          3200
        );
      });
    }

    el('btnOpenScreenshotImport').addEventListener('click', () => {
      if (!state.catalogReady) return showToast('卡池目录尚未加载完成，请稍后再试');
      resetScreenshotModalState();
      openModal('screenshotModal');
    });
    el('btnPickShots').addEventListener('click', (e) => {
      e.stopPropagation();
      el('shotFileInput').click();
    });
    el('shotDropZone').addEventListener('click', () => {
      el('shotFileInput').click();
    });
    el('shotDropZone').addEventListener('dragover', (e) => {
      e.preventDefault();
      el('shotDropZone').classList.add('is-dragover');
    });
    el('shotDropZone').addEventListener('dragleave', () => {
      el('shotDropZone').classList.remove('is-dragover');
    });
    el('shotDropZone').addEventListener('drop', (e) => {
      e.preventDefault();
      el('shotDropZone').classList.remove('is-dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        processShotFiles(e.dataTransfer.files);
      }
    });
    el('shotFileInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) {
        processShotFiles(e.target.files);
      }
    });
    el('btnClearShots').addEventListener('click', resetScreenshotModalState);
    el('btnConfirmShotImport').addEventListener('click', handleConfirmShotImport);

    el('btnResetCurrent').addEventListener('click', () => {
      if (state.activeTab === 'support') {
        if (!state.catalogReady) return showToast('卡池目录尚未加载完成，无法清空');
        if (!confirm('确定要清空当前所有已勾选的支援卡吗？')) return;
        state.supportOwned = {};
        saveSupportState();
        renderAll();
        showToast('当前页数据已清空');
      } else if (state.activeTab === 'cidol') {
        if (!state.catalogReady) return showToast('卡池目录尚未加载完成，无法清空');
        if (!confirm('确定要清空当前所有已勾选的角色与皮肤吗？')) return;
        state.cidolOwned = {};
        saveCidolState();
        renderAll();
        showToast('当前页数据已清空');
      } else {
        state.hifParams = HifParams.getDefaultParams();
        saveHifParamsState();
        renderAll();
        showToast('已恢复全部 HIF 默认参数');
      }
    });

    const cardGridEl = el('cardGrid');
    cardGridEl.addEventListener('click', async (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;

      const copyBtn = target.closest('[data-copy-hif]');
      if (copyBtn) {
        e.stopPropagation();
        const cmd = copyBtn.getAttribute('data-copy-hif') || '';
        const defaultLabel = copyBtn.getAttribute('data-default-label') || '📋 复制配卡指令';
        const ok = await copyClipboard(cmd);
        if (ok) {
          showToast(`已复制：${cmd}`);
          if (copyBtn._copyTimer) clearTimeout(copyBtn._copyTimer);
          copyBtn.classList.add('is-copied');
          copyBtn.textContent = '✓ 已复制';
          copyBtn._copyTimer = setTimeout(() => {
            copyBtn.classList.remove('is-copied');
            copyBtn.textContent = defaultLabel;
            copyBtn._copyTimer = null;
          }, 1400);
        } else {
          showToast(`复制失败，请手动复制：${cmd}`, 4000);
        }
        return;
      }

      const quickBtn = target.closest('[data-quick-lv]');
      if (quickBtn) {
        const wrap = quickBtn.closest('[data-s-card]');
        const key = wrap?.getAttribute('data-s-card');
        if (!key) return;
        const nextLv = Number(quickBtn.getAttribute('data-quick-lv'));
        const cur = hasOwn(state.supportOwned, key) ? state.supportOwned[key] : -1;
        setSupportBreakLevel(key, cur === nextLv ? -1 : nextLv);
        return;
      }

      const zone = target.closest('.tap-zone[data-step]');
      if (zone) {
        const wrap = zone.closest('[data-s-card]');
        const key = wrap?.getAttribute('data-s-card');
        if (!key) return;
        const cur = hasOwn(state.supportOwned, key) ? state.supportOwned[key] : -1;
        const step = Number(zone.getAttribute('data-step'));
        const next = Math.max(-1, Math.min(4, cur + step));
        if (next !== cur) setSupportBreakLevel(key, next);
        return;
      }

      const cidolCard = target.closest('[data-c-card]');
      if (cidolCard) {
        toggleCidolOwned(cidolCard.getAttribute('data-c-card'));
      }
    });

    cardGridEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target;
      if (!(target instanceof Element) || target.closest('[data-copy-hif]')) return;
      const cidolCard = target.closest('[data-c-card]');
      if (cidolCard) {
        e.preventDefault();
        toggleCidolOwned(cidolCard.getAttribute('data-c-card'));
      }
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });
    wireNativeModals();
  }

  async function fetchJsonSafe(path, fallback) {
    try {
      const res = await fetch(path);
      if (!res.ok) {
        if (fallback !== undefined) return fallback;
        throw new Error(`${path} HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      if (fallback !== undefined) return fallback;
      throw err;
    }
  }

  async function init() {
    bindGlobalEvents();
    try {
      const [meta, characters, support, cidol, manifest] = await Promise.all([
        fetchJsonSafe('./data/meta.json', null),
        fetchJsonSafe('./data/characters.json'),
        fetchJsonSafe('./data/support.json'),
        fetchJsonSafe('./data/cidol.json'),
        fetchJsonSafe('./data/asset-manifest.json', { cards: [], cidol: {} }),
      ]);

      state.meta = meta;
      state.characters = characters || {};
      state.supportCatalog = support || [];
      state.cidolCatalog = cidol || [];
      state.manifest = manifest || { cards: [], cidol: {} };
      state.manifestCardSet = new Set(state.manifest.cards || []);

      state.supportByKey = {};
      state.supportCatalog.forEach((c) => {
        state.supportByKey[c.key] = c;
      });
      state.cidolByKey = {};
      state.cidolCatalog.forEach((s) => {
        state.cidolByKey[s.key] = s;
      });

      if (meta && meta.counts) {
        const genDate = meta.generatedAt ? meta.generatedAt.slice(0, 10) : '';
        el('metaSummary').textContent = `收录 S卡 ${meta.counts.support} / P卡 ${meta.counts.cidol}（更新于 ${genDate}）`;
      }

      loadLocalState();
      state.catalogReady = true;
      renderAll();
    } catch (err) {
      el('metaSummary').textContent = '目录加载失败';
      el('cardGrid').innerHTML = `<div class="empty-state">加载卡池数据失败：${escapeHtml(
        err && err.message ? err.message : String(err)
      )}<br>请勿用 file:// 直接双击打开，请通过 HTTP 服务器访问（如 python -m http.server 或 Cloudflare Pages）。</div>`;
    }
  }

  init();
})();
