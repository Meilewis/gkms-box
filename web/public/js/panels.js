import { renderCardGrid } from './card-grid.js?v=20261229-v26';
import { Codec, HifParams, copyClipboard, el, escapeHtml, showToast, state, toggleArrayItem } from './core.js?v=20261229-v26';
import { getCidolExportString, getSupportExportString, saveHifAttachState, saveHifParamsState } from './storage.js?v=20261229-v26';

export function renderHeaderActions() {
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

export function updateHifParamsPanelUi() {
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
            <span aria-hidden="true">📋</span> 复制参数码
          </button>
          <button id="btnToggleHpImport" type="button" class="btn btn-ghost btn-sm" aria-expanded="${state.hifParamImportOpen ? 'true' : 'false'}" aria-controls="hpImportBar"><span aria-hidden="true">📥</span> 导入参数码</button>
          <button id="btnResetHpInline" type="button" class="btn btn-danger-soft btn-sm"><span aria-hidden="true">↺</span> 恢复默认</button>
        </div>
      </div>

      <div id="hpImportBar" class="hp-import-bar ${state.hifParamImportOpen ? '' : 'hidden'}">
        <input id="hpImportInput" class="search-input" type="text" aria-label="粘贴 hp1 参数代码" placeholder="粘贴 hp1_... 参数代码...">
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
      <div class="hp-rule-note"><span aria-hidden="true">💡</span> 提示：下方除「回忆与 P 卡加成」、「三次选拔控分颜色」与「理性带小饮料」等模式/开关配置外，其余次数常数均指 <strong>S 卡对应词条的触发次数</strong>，每个词条彼此独立、互不影响（例如「相谈买饮料」与「除开S卡道具获得的所有饮料数量」、「删 A/M 卡」与「删卡总数」均独立计算）。</div>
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
    el('btnToggleHpImport').setAttribute('aria-expanded', state.hifParamImportOpen ? 'true' : 'false');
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

export function renderStatsPanel() {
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
              <div class="stat-big">${s.owned}<span class="stat-big-denom">/${s.total}</span></div>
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
              <div class="stat-big">${c.owned}<span class="stat-big-denom">/${c.total}</span></div>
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
            <button type="button" class="stat-chip clickable ${state.filters.cidolCharacter === ch.code ? 'active-char' : ''}" data-stat-char="${escapeHtml(ch.code)}" aria-pressed="${state.filters.cidolCharacter === ch.code ? 'true' : 'false'}">
              <div class="stat-chip-row">
                <span class="stat-chip-name">${escapeHtml(ch.name)}</span>
                <span class="stat-chip-pct">${ch.percent}%</span>
              </div>
              <div class="stat-chip-num">${ch.owned}/${ch.total}（点按筛选）</div>
              <div class="meter-track"><div class="meter-fill" style="width:${ch.percent}%"></div></div>
            </button>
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

function captureFilterFocusSelector(bar) {
  const active = document.activeElement;
  if (!(active instanceof Element) || !bar.contains(active)) return '';
  const esc = (v) => (window.CSS && typeof CSS.escape === 'function' ? CSS.escape(v) : v);
  if (active.id) return `#${esc(active.id)}`;
  for (const attr of [
    'data-s-rarity',
    'data-s-attr',
    'data-s-plan',
    'data-s-owned',
    'data-c-char',
    'data-c-var',
    'data-c-plan',
    'data-c-owned',
  ]) {
    if (active.hasAttribute(attr)) {
      return `[${attr}="${esc(active.getAttribute(attr) || '')}"]`;
    }
  }
  return '';
}

function renderFilterBar(restoreSelector = '') {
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
          <button type="button" class="f-btn ${f.supportRarity.includes('3') ? 'active-ssr' : ''}" data-s-rarity="3" aria-pressed="${f.supportRarity.includes('3') ? 'true' : 'false'}">SSR</button>
          <button type="button" class="f-btn ${f.supportRarity.includes('2') ? 'active-sr' : ''}" data-s-rarity="2" aria-pressed="${f.supportRarity.includes('2') ? 'true' : 'false'}">SR</button>
        </div>
        <div class="filter-group">
          <span class="filter-group-label">属性</span>
          <button type="button" class="f-btn ${f.supportAttr.includes('vo') ? 'active-vo' : ''}" data-s-attr="vo" aria-pressed="${f.supportAttr.includes('vo') ? 'true' : 'false'}">VOCAL</button>
          <button type="button" class="f-btn ${f.supportAttr.includes('da') ? 'active-da' : ''}" data-s-attr="da" aria-pressed="${f.supportAttr.includes('da') ? 'true' : 'false'}">DANCE</button>
          <button type="button" class="f-btn ${f.supportAttr.includes('vi') ? 'active-vi' : ''}" data-s-attr="vi" aria-pressed="${f.supportAttr.includes('vi') ? 'true' : 'false'}">VISUAL</button>
          <button type="button" class="f-btn ${f.supportAttr.includes('as') ? 'active-as' : ''}" data-s-attr="as" aria-pressed="${f.supportAttr.includes('as') ? 'true' : 'false'}">ASSIST</button>
        </div>
        <div class="filter-group">
          <span class="filter-group-label">流派</span>
          <button type="button" class="f-btn ${f.supportPlan.includes('Sense') ? 'active-sense' : ''}" data-s-plan="Sense" aria-pressed="${f.supportPlan.includes('Sense') ? 'true' : 'false'}">感性 Sense</button>
          <button type="button" class="f-btn ${f.supportPlan.includes('Logic') ? 'active-logic' : ''}" data-s-plan="Logic" aria-pressed="${f.supportPlan.includes('Logic') ? 'true' : 'false'}">理性 Logic</button>
          <button type="button" class="f-btn ${f.supportPlan.includes('Anomaly') ? 'active-anomaly' : ''}" data-s-plan="Anomaly" aria-pressed="${f.supportPlan.includes('Anomaly') ? 'true' : 'false'}">非凡 Anomaly</button>
          <button type="button" class="f-btn ${f.supportPlan.includes('Common') ? 'active-common' : ''}" data-s-plan="Common" aria-pressed="${f.supportPlan.includes('Common') ? 'true' : 'false'}">通用</button>
        </div>
      </div>
      <div class="filter-row">
        <div class="filter-group">
          <span class="filter-group-label">持有</span>
          <button type="button" class="f-btn ${f.supportOwnedMode === 'all' ? 'active' : ''}" data-s-owned="all" aria-pressed="${f.supportOwnedMode === 'all' ? 'true' : 'false'}">全部</button>
          <button type="button" class="f-btn ${f.supportOwnedMode === 'owned' ? 'active' : ''}" data-s-owned="owned" aria-pressed="${f.supportOwnedMode === 'owned' ? 'true' : 'false'}">已持有</button>
          <button type="button" class="f-btn ${f.supportOwnedMode === 'unowned' ? 'active' : ''}" data-s-owned="unowned" aria-pressed="${f.supportOwnedMode === 'unowned' ? 'true' : 'false'}">未持有</button>
        </div>
        <input id="supportSearchInput" class="search-input" type="search" aria-label="搜索支援卡卡名或编号" placeholder="搜索卡名或编号..." value="${escapeHtml(f.supportQuery)}">
        <button id="btnResetSupportFilter" type="button" class="f-btn">重置筛选</button>
      </div>
    `;

    bar.querySelectorAll('[data-s-rarity]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        toggleArrayItem(f.supportRarity, b.getAttribute('data-s-rarity'));
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    bar.querySelectorAll('[data-s-attr]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        toggleArrayItem(f.supportAttr, b.getAttribute('data-s-attr'));
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    bar.querySelectorAll('[data-s-plan]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        toggleArrayItem(f.supportPlan, b.getAttribute('data-s-plan'));
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    bar.querySelectorAll('[data-s-owned]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        f.supportOwnedMode = b.getAttribute('data-s-owned');
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    el('supportSearchInput').addEventListener('input', (e) => {
      f.supportQuery = e.target.value;
      renderCardGrid();
    });
    el('btnResetSupportFilter').addEventListener('click', () => {
      const focusSel = captureFilterFocusSelector(bar);
      f.supportRarity = [];
      f.supportAttr = [];
      f.supportPlan = [];
      f.supportOwnedMode = 'all';
      f.supportQuery = '';
      renderFilterBar(focusSel);
      renderCardGrid();
    });
  } else {
    const chars = Object.entries(state.characters);
    bar.innerHTML = `
      <div class="filter-row">
        <div class="filter-group filter-group-grow">
          <span class="filter-group-label">偶像</span>
          <button type="button" class="f-btn ${f.cidolCharacter === 'all' ? 'active' : ''}" data-c-char="all" aria-pressed="${f.cidolCharacter === 'all' ? 'true' : 'false'}">全部角色</button>
          ${chars
            .map(
              ([code, name]) =>
                `<button type="button" class="f-btn ${f.cidolCharacter === code ? 'active' : ''}" data-c-char="${escapeHtml(code)}" aria-pressed="${f.cidolCharacter === code ? 'true' : 'false'}">${escapeHtml(name)}</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="filter-row">
        <div class="filter-group">
          <span class="filter-group-label">立绘</span>
          <button type="button" class="f-btn ${f.cidolVariant === '1' ? 'active-ssr' : ''}" data-c-var="1" aria-pressed="${f.cidolVariant === '1' ? 'true' : 'false'}">特训后</button>
          <button type="button" class="f-btn ${f.cidolVariant === '0' ? 'active-ssr' : ''}" data-c-var="0" aria-pressed="${f.cidolVariant === '0' ? 'true' : 'false'}">特训前</button>
        </div>
        <div class="filter-group">
          <span class="filter-group-label">流派</span>
          <button type="button" class="f-btn ${f.cidolPlan.includes('Sense') ? 'active-sense' : ''}" data-c-plan="Sense" aria-pressed="${f.cidolPlan.includes('Sense') ? 'true' : 'false'}">感性</button>
          <button type="button" class="f-btn ${f.cidolPlan.includes('Logic') ? 'active-logic' : ''}" data-c-plan="Logic" aria-pressed="${f.cidolPlan.includes('Logic') ? 'true' : 'false'}">理性</button>
          <button type="button" class="f-btn ${f.cidolPlan.includes('Anomaly') ? 'active-anomaly' : ''}" data-c-plan="Anomaly" aria-pressed="${f.cidolPlan.includes('Anomaly') ? 'true' : 'false'}">非凡</button>
        </div>
        <div class="filter-group">
          <span class="filter-group-label">持有</span>
          <button type="button" class="f-btn ${f.cidolOwnedMode === 'all' ? 'active' : ''}" data-c-owned="all" aria-pressed="${f.cidolOwnedMode === 'all' ? 'true' : 'false'}">全部</button>
          <button type="button" class="f-btn ${f.cidolOwnedMode === 'owned' ? 'active' : ''}" data-c-owned="owned" aria-pressed="${f.cidolOwnedMode === 'owned' ? 'true' : 'false'}">已持有</button>
          <button type="button" class="f-btn ${f.cidolOwnedMode === 'unowned' ? 'active' : ''}" data-c-owned="unowned" aria-pressed="${f.cidolOwnedMode === 'unowned' ? 'true' : 'false'}">未持有</button>
        </div>
        <input id="cidolSearchInput" class="search-input" type="search" aria-label="搜索角色皮肤名或偶像" placeholder="搜索皮肤名或偶像..." value="${escapeHtml(f.cidolQuery)}">
        <button id="btnResetCidolFilter" type="button" class="f-btn">重置筛选</button>
      </div>
    `;

    bar.querySelectorAll('[data-c-char]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        f.cidolCharacter = b.getAttribute('data-c-char');
        renderStatsPanel();
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    bar.querySelectorAll('[data-c-var]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        f.cidolVariant = b.getAttribute('data-c-var');
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    bar.querySelectorAll('[data-c-plan]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        toggleArrayItem(f.cidolPlan, b.getAttribute('data-c-plan'));
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    bar.querySelectorAll('[data-c-owned]').forEach((b) =>
      b.addEventListener('click', () => {
        const focusSel = captureFilterFocusSelector(bar);
        f.cidolOwnedMode = b.getAttribute('data-c-owned');
        renderFilterBar(focusSel);
        renderCardGrid();
      })
    );
    el('cidolSearchInput').addEventListener('input', (e) => {
      f.cidolQuery = e.target.value;
      renderCardGrid();
    });
    el('btnResetCidolFilter').addEventListener('click', () => {
      const focusSel = captureFilterFocusSelector(bar);
      f.cidolCharacter = 'all';
      f.cidolPlan = [];
      f.cidolOwnedMode = 'all';
      f.cidolQuery = '';
      renderStatsPanel();
      renderFilterBar(focusSel);
      renderCardGrid();
    });
  }
  if (restoreSelector) {
    bar.querySelector(restoreSelector)?.focus({ preventScroll: true });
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


export function renderAll() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const isActive = btn.getAttribute('data-tab') === state.activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  renderHeaderActions();
  renderStatsPanel();
  renderFilterBar();
  renderTipBanner();
  renderCardGrid();
}
