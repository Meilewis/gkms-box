import { HifParams, el, escapeHtml, hasOwn, showToast, state } from './core.js?v=20261229-v26';
import { renderHeaderActions, renderStatsPanel, updateHifParamsPanelUi } from './panels.js?v=20261229-v26';
import { saveCidolState, saveHifParamsState, saveSupportState } from './storage.js?v=20261229-v26';

export function getFilteredSupportCards() {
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

export function getFilteredCidolSkins() {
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
    const isMatch = Number(btn.getAttribute('data-quick-lv')) === lv;
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
  });
  return true;
}

export function setSupportBreakLevel(key, nextLv) {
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

export function toggleCidolOwned(key) {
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

export function renderCardGrid() {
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
                    `<button type="button" class="quick-lv-btn ${lv === qIdx ? 'active' : ''}" data-quick-lv="${qIdx}" aria-pressed="${lv === qIdx ? 'true' : 'false'}" aria-label="${escapeHtml(c.name)} 设为 ${base + qIdx * 5} 级">${base + qIdx * 5}</button>`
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
          <div class="c-card ${owned ? 'is-owned' : 'is-unowned'}${deferClass}" data-c-card="${escapeHtml(s.key)}" tabindex="0" role="button" aria-label="${escapeHtml(charName)} ${escapeHtml(s.name)}" aria-pressed="${owned ? 'true' : 'false'}">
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
              <h2 class="hp-group-title">${escapeHtml(grp.title)}</h2>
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
                  : spec.control === 'checkbox'
                    ? spec.defLabel || '默认关闭'
                    : spec.control === 'select' && Array.isArray(spec.options)
                      ? `默认 ${(spec.options.find((o) => o.value === spec.defaultVal) || {}).shortLabel || spec.defaultVal}`
                      : `默认 ${spec.defaultVal}${unit}`;
                if (spec.locked) {
                  return `
                    <div class="hp-item is-locked" data-hp-item="${escapeHtml(spec.key)}">
                      <div class="hp-item-top">
                        <span class="hp-item-label">${escapeHtml(spec.label)}</span>
                        <span class="hp-lock-badge"><span aria-hidden="true">🔒</span> 固定</span>
                      </div>
                      <div class="hp-locked-val">${spec.defaultVal}${escapeHtml(unit)} <small>(不可修改)</small></div>
                    </div>
                  `;
                }
                if (spec.control === 'checkbox') {
                  const checked = curVal === 1;
                  return `
                    <div class="hp-item hp-item-toggle ${isMod ? 'is-modified' : ''}" data-hp-item="${escapeHtml(spec.key)}">
                      <div class="hp-item-top">
                        <span class="hp-item-label">${escapeHtml(spec.label)}</span>
                        <span class="hp-item-def">${escapeHtml(defLabel)}</span>
                      </div>
                      <label class="hp-toggle-box ${checked ? 'is-checked' : ''}" data-hp-toggle-box="${escapeHtml(spec.key)}">
                        <input
                          type="checkbox"
                          class="hp-checkbox"
                          data-hp-checkbox="${escapeHtml(spec.key)}"
                          aria-label="${escapeHtml(spec.label)}"
                          ${checked ? 'checked' : ''}
                        >
                        <span class="hp-toggle-text" data-hp-toggle-text="${escapeHtml(spec.key)}">${escapeHtml(checked ? spec.checkedLabel || '已开启' : spec.uncheckedLabel || '未开启')}</span>
                      </label>
                    </div>
                  `;
                }
                if (spec.control === 'select' && Array.isArray(spec.options)) {
                  const isBinary = spec.options.length === 2;
                  return `
                    <div class="hp-item hp-item-choice ${isMod ? 'is-modified' : ''}" data-hp-item="${escapeHtml(spec.key)}">
                      <div class="hp-item-top">
                        <span class="hp-item-label">${escapeHtml(spec.label)}</span>
                        <span class="hp-item-def">${escapeHtml(defLabel)}</span>
                      </div>
                      <div class="hp-choice-group ${isBinary ? 'is-binary' : ''}" data-hp-choice-group="${escapeHtml(spec.key)}">
                        ${spec.options
                          .map(
                            (opt) => `
                          <button
                            type="button"
                            class="hp-choice-btn attr-${escapeHtml(opt.attrClass || 'auto')} ${curVal === opt.value ? 'is-active' : ''}"
                            data-hp-choice-key="${escapeHtml(spec.key)}"
                            data-hp-choice-val="${opt.value}"
                            aria-pressed="${curVal === opt.value ? 'true' : 'false'}"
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
                      <button type="button" class="hp-step-btn" data-hp-step="-1" data-hp-key="${escapeHtml(spec.key)}" title="减少" aria-label="减少 ${escapeHtml(spec.label)}" ${Number(curVal) <= spec.min ? 'disabled' : ''}>−</button>
                      <input
                        type="number"
                        class="hp-input"
                        data-hp-input="${escapeHtml(spec.key)}"
                        aria-label="${escapeHtml(spec.label)}"
                        value="${curVal}"
                        min="${spec.min}"
                        max="${spec.max}"
                        step="${spec.step}"
                      >
                      <button type="button" class="hp-step-btn" data-hp-step="1" data-hp-key="${escapeHtml(spec.key)}" title="增加" aria-label="增加 ${escapeHtml(spec.label)}" ${Number(curVal) >= spec.max ? 'disabled' : ''}>+</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </section>
      `
    ).join('');

    const MEMORY_VALUE_KEYS = ['mp1', 'mp2', 'mp3', 'mf1', 'mf2', 'mf3'];

    const syncParamItemUi = (targetKey, syncInput) => {
      const targetSpec = hasOwn(HifParams.PARAM_SPECS, targetKey) ? HifParams.PARAM_SPECS[targetKey] : null;
      if (!targetSpec) return;
      const val = state.hifParams[targetKey];
      const itemEl = grid.querySelector(`[data-hp-item="${targetKey}"]`);
      const inputEl = grid.querySelector(`[data-hp-input="${targetKey}"]`);
      if (syncInput && inputEl) {
        inputEl.value = val;
      }
      if (itemEl) {
        itemEl.classList.toggle('is-modified', val !== targetSpec.defaultVal);
        const decBtn = itemEl.querySelector('[data-hp-step="-1"]');
        const incBtn = itemEl.querySelector('[data-hp-step="1"]');
        if (decBtn) decBtn.disabled = val <= targetSpec.min;
        if (incBtn) incBtn.disabled = val >= targetSpec.max;
      }
      const choiceGroupEl = grid.querySelector(`[data-hp-choice-group="${targetKey}"]`);
      if (choiceGroupEl) {
        choiceGroupEl.querySelectorAll('[data-hp-choice-val]').forEach((btn) => {
          const isMatch = Number(btn.getAttribute('data-hp-choice-val')) === val;
          btn.classList.toggle('is-active', isMatch);
          btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        });
      }
      const toggleBoxEl = grid.querySelector(`[data-hp-toggle-box="${targetKey}"]`);
      if (toggleBoxEl) {
        const checked = val === 1;
        toggleBoxEl.classList.toggle('is-checked', checked);
        const chkEl = toggleBoxEl.querySelector(`[data-hp-checkbox="${targetKey}"]`);
        if (chkEl) chkEl.checked = checked;
        const txtEl = toggleBoxEl.querySelector(`[data-hp-toggle-text="${targetKey}"]`);
        if (txtEl) {
          txtEl.textContent = checked ? targetSpec.checkedLabel || '已开启' : targetSpec.uncheckedLabel || '未开启';
        }
      }
    };

    const applyParamChange = (key, rawVal, syncInput) => {
      const spec = hasOwn(HifParams.PARAM_SPECS, key) ? HifParams.PARAM_SPECS[key] : null;
      if (!spec || spec.locked) return;
      const norm = HifParams.normalizeValue(spec, rawVal);
      const inputEl = grid.querySelector(`[data-hp-input="${key}"]`);
      if (!norm.ok) {
        if (syncInput && inputEl) {
          inputEl.value = state.hifParams[key];
          showToast(norm.error, 2600);
        }
        return;
      }
      state.hifParams[key] = norm.value;
      syncParamItemUi(key, syncInput);

      // 回忆模式 mm 与 mp1~mf3 双向联动
      if (MEMORY_VALUE_KEYS.includes(key) && norm.value !== spec.defaultVal && state.hifParams.mm === 0) {
        state.hifParams.mm = 1;
        syncParamItemUi('mm', true);
      } else if (key === 'mm' && norm.value === 0) {
        for (const mk of MEMORY_VALUE_KEYS) {
          const mSpec = hasOwn(HifParams.PARAM_SPECS, mk) ? HifParams.PARAM_SPECS[mk] : null;
          if (!mSpec) continue;
          state.hifParams[mk] = mSpec.defaultVal;
          syncParamItemUi(mk, true);
        }
      }

      saveHifParamsState();
      updateHifParamsPanelUi();
    };

    grid.querySelectorAll('[data-hp-checkbox]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const key = chk.getAttribute('data-hp-checkbox');
        applyParamChange(key, chk.checked ? 1 : 0, true);
      });
    });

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
