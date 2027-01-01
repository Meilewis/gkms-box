import { Codec, HifParams, LEGACY_CIDOL_KEY, LEGACY_HIF_PARAMS_KEY, LEGACY_SUPPORT_KEY, STORAGE_CIDOL_KEY, STORAGE_HIF_ATTACH_KEY, STORAGE_HIF_PARAMS_KEY, STORAGE_SUPPORT_KEY, el, hasOwn, showToast, state } from './core.js?v=20261229-v26';

export function loadLocalState() {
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

export function saveHifParamsState() {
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

export function saveHifAttachState() {
  try {
    localStorage.setItem(STORAGE_HIF_ATTACH_KEY, state.hifAttachParamsToCopy ? '1' : '0');
  } catch { /* ignore */ }
}

export function markShortCodeBannerPublished(code, box, cidol) {
  state.publishedShortCode = code;
  state.publishedShortSnapshot = `${box || ''}|${cidol || ''}`;
  const banner = el('shortCodeBanner');
  if (!banner) return;
  const labelEl = banner.querySelector('.short-label');
  const codeEl = el('shortCodeValue');
  const cmdEl = el('botCmdPreview');
  const copyBtn = el('btnCopyBotCmd');
  if (labelEl) labelEl.textContent = '短码已复制';
  if (codeEl) codeEl.textContent = code;
  if (cmdEl) cmdEl.textContent = `@机器人 绑定box ${code}`;
  if (copyBtn) {
    copyBtn.disabled = false;
    copyBtn.textContent = '复制指令';
  }
  banner.classList.remove('is-stale', 'hidden');
}

export function hideShortCodeBanner() {
  state.publishedShortCode = '';
  state.publishedShortSnapshot = '';
  const banner = el('shortCodeBanner');
  if (!banner) return;
  banner.classList.remove('is-stale');
  banner.classList.add('hidden');
  const copyBtn = el('btnCopyBotCmd');
  if (copyBtn) {
    copyBtn.disabled = false;
    copyBtn.textContent = '复制指令';
  }
}

export function syncShortCodeBannerFreshness() {
  const banner = el('shortCodeBanner');
  if (!banner || banner.classList.contains('hidden')) return;
  const curBox = getSupportExportString();
  const curCidol = getCidolExportString();
  if (!curBox && !curCidol) {
    hideShortCodeBanner();
    return;
  }
  const curSnapshot = `${curBox}|${curCidol}`;
  const isFresh = Boolean(state.publishedShortCode && curSnapshot === state.publishedShortSnapshot);
  const labelEl = banner.querySelector('.short-label');
  const copyBtn = el('btnCopyBotCmd');
  banner.classList.toggle('is-stale', !isFresh);
  if (labelEl) {
    labelEl.textContent = isFresh
      ? '短码已复制'
      : 'BOX 已修改，旧短码已过期，请重新点击上方生成短码';
  }
  if (copyBtn) {
    copyBtn.disabled = !isFresh;
    copyBtn.textContent = isFresh ? '复制指令' : '需重新生成';
  }
}

export function saveSupportState() {
  try {
    localStorage.setItem(STORAGE_SUPPORT_KEY, JSON.stringify(state.supportOwned));
  } catch {
    showToast('本地保存失败（浏览器存储受限或空间不足）', 3600);
  }
  syncShortCodeBannerFreshness();
}

export function saveCidolState() {
  try {
    localStorage.setItem(STORAGE_CIDOL_KEY, JSON.stringify(state.cidolOwned));
  } catch {
    showToast('本地保存失败（浏览器存储受限或空间不足）', 3600);
  }
  syncShortCodeBannerFreshness();
}

export function getSupportExportString() {
  const entries = Object.entries(state.supportOwned)
    .map(([key, breakLevel]) => {
      const card = state.supportByKey[key];
      return card ? { rarity: card.rarity, number: card.number, breakLevel } : null;
    })
    .filter(Boolean);
  return Codec.encodeSupportBox(entries);
}

export function getAllMaxSupportExportString() {
  const entries = state.supportCatalog.map((card) => ({
    rarity: card.rarity,
    number: card.number,
    breakLevel: 4,
  }));
  return Codec.encodeSupportBox(entries);
}

export function getCidolExportString() {
  const entries = Object.keys(state.cidolOwned)
    .map((key) => state.cidolByKey[key])
    .filter(Boolean);
  return Codec.encodeCidolBox(entries);
}
