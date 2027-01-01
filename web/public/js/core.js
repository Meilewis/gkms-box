export const STORAGE_SUPPORT_KEY = 'gkms_box_support_v1';
export const STORAGE_CIDOL_KEY = 'gkms_box_cidol_v1';
export const STORAGE_HIF_PARAMS_KEY = 'gkms_box_hif_params_v2';
export const LEGACY_HIF_PARAMS_KEY = 'gkms_box_hif_params_v1';
export const STORAGE_HIF_ATTACH_KEY = 'gkms_box_hif_attach_v1';
export const LEGACY_SUPPORT_KEY = 'gakuen_box_data_v5';
export const LEGACY_CIDOL_KEY = 'gakuen_cidol_box_data_v1';

export const Codec = window.GkmsCodec;
export const HifParams = window.GkmsHifParamsCodec;
export const CanvasExport = window.GkmsCanvasExport;
export const ScreenshotImporter = window.GkmsScreenshotImporter;

export const state = {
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
  publishedShortCode: '',
  publishedShortSnapshot: '',
  currentExportBlobUrl: '',
  toastTimer: null,
  toastHideTimer: null,
};

export function el(id) {
  return document.getElementById(id);
}

export function isReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function showToast(msg, duration = 2600) {
  const t = el('toast');
  if (!t) return;
  if (state.toastTimer) clearTimeout(state.toastTimer);
  if (state.toastHideTimer) clearTimeout(state.toastHideTimer);
  t.textContent = msg;
  t.classList.remove('hidden', 'is-closing');
  if (typeof t.showPopover === 'function') {
    try {
      if (t.matches(':popover-open')) t.hidePopover();
      t.showPopover();
    } catch {
      // 兼容不支持 Popover API 的旧环境或无 DOM 测试
    }
  }
  void t.offsetWidth;
  t.classList.add('is-open');
  state.toastTimer = setTimeout(() => {
    if (isReducedMotion()) {
      t.classList.remove('is-open', 'is-closing');
      t.classList.add('hidden');
      try {
        t.hidePopover?.();
      } catch { /* ignore */ }
      return;
    }
    t.classList.remove('is-open');
    t.classList.add('is-closing');
    state.toastHideTimer = setTimeout(() => {
      t.classList.remove('is-closing');
      t.classList.add('hidden');
      try {
        t.hidePopover?.();
      } catch { /* ignore */ }
    }, 250);
  }, duration);
}

export async function copyClipboard(text) {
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

export function hasOwn(obj, key) {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}


export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


export function toggleArrayItem(arr, val) {
  const idx = arr.indexOf(val);
  if (idx >= 0) arr.splice(idx, 1);
  else arr.push(val);
}


export async function fetchJsonSafe(path, fallback) {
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
