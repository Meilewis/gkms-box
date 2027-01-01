import {
  PLAN_LABELS,
  STAGE_FIELD_ZH,
  STANCE_ZH,
  TURN_TYPE_ZH,
  el,
  beanCountOf,
  beanDots,
  formatRuntimeCardName,
  formatStageShort,
  formatStageTitle,
  iconImg,
  loadCanvasIcon,
  normalizeCustObject,
  numFmt,
  showArenaToast,
} from './arena-i18n.js?v=20261229-v26';

const HISTORY_STORAGE_KEY = 'gkms-box.arena.history.v1';
const SAVED_STORAGE_KEY = 'gkms-box.arena.saved.v1';
const MAX_HISTORY = 20;
const MAX_SAVED = 100;
const SVG_NS = 'http://www.w3.org/2000/svg';
const VALID_PLANS = new Set(['sense', 'logic', 'anomaly', 'free']);
const VALID_TURN_TYPES = new Set(['vocal', 'dance', 'visual']);
const VALID_CUSTOM_STAGE_TYPES = new Set(['contest', 'linkContest', 'event', 'idolRoad', 'produceExam']);
const LEGACY_FIRST_TURN_ALIASES = {
  vocal: 'vocal',
  vo: 'vocal',
  dance: 'dance',
  da: 'dance',
  visual: 'visual',
  vi: 'visual',
};

function safeClone(val) {
  if (val == null || typeof val !== 'object') return val;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(val); } catch {}
  }
  return JSON.parse(JSON.stringify(val));
}

function toSafeInt(v, min = 0, max = 1e9, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const r = Math.round(n);
  if (r < min) return min;
  if (r > max) return max;
  return r;
}

function toFiniteOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

export function buildFallbackFirstTurns(turnCounts, legacyFirstTurn = '') {
  const tc = {
    vocal: Math.max(0, Number(turnCounts?.vocal) || 0),
    dance: Math.max(0, Number(turnCounts?.dance) || 0),
    visual: Math.max(0, Number(turnCounts?.visual) || 0),
  };
  if (typeof legacyFirstTurn === 'string' && legacyFirstTurn.trim()) {
    const mapped = LEGACY_FIRST_TURN_ALIASES[legacyFirstTurn.trim().toLowerCase()];
    if (mapped && (tc[mapped] > 0 || (tc.vocal + tc.dance + tc.visual) === 0)) {
      return {
        vocal: mapped === 'vocal' ? 1 : 0,
        dance: mapped === 'dance' ? 1 : 0,
        visual: mapped === 'visual' ? 1 : 0,
      };
    }
  }
  const total = tc.vocal + tc.dance + tc.visual;
  if (total <= 0) {
    return { vocal: 0.34, dance: 0.33, visual: 0.33 };
  }
  const v = Math.round((tc.vocal / total) * 10000) / 10000;
  const d = Math.round((tc.dance / total) * 10000) / 10000;
  const vi = Math.max(0, Math.round((1 - v - d) * 10000) / 10000);
  if (v + d + vi > 0) {
    return {
      vocal: tc.vocal > 0 ? v : 0,
      dance: tc.dance > 0 ? d : 0,
      visual: tc.visual > 0 ? (vi || Math.round((tc.visual / total) * 10000) / 10000) : 0,
    };
  }
  const firstPositive = ['vocal', 'dance', 'visual'].find((k) => tc[k] > 0) || 'vocal';
  return {
    vocal: firstPositive === 'vocal' ? 1 : 0,
    dance: firstPositive === 'dance' ? 1 : 0,
    visual: firstPositive === 'visual' ? 1 : 0,
  };
}

function splitDefaultLinkTurns(totalTurns) {
  const total = Math.max(1, Math.round(Number(totalTurns) || 0));
  if (total < 3) return Array.from({ length: total }, () => 1);
  const base = Math.floor(total / 3);
  const rem = total - base * 3;
  return [base + (rem > 0 ? 1 : 0), base + (rem > 1 ? 1 : 0), base];
}

export function sanitizeCustomStage(raw, { deserializeEffectSequence } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};

  if (Array.isArray(raw.turnTypes)) {
    const turns = raw.turnTypes.filter((t) => VALID_TURN_TYPES.has(t)).slice(0, 30);
    if (turns.length) out.turnTypes = turns;
  }
  if (Array.isArray(raw.cheers)) {
    out.cheers = safeClone(raw.cheers.slice(0, 30));
  }

  const hasCustomGrid = Boolean(
    (raw.turnCounts && typeof raw.turnCounts === 'object') ||
    raw.id === 'custom' ||
    raw.type === 'custom'
  );

  if (raw.turnCounts && typeof raw.turnCounts === 'object') {
    out.turnCounts = {
      vocal: toSafeInt(raw.turnCounts.vocal, 0, 30, 0),
      dance: toSafeInt(raw.turnCounts.dance, 0, 30, 0),
      visual: toSafeInt(raw.turnCounts.visual, 0, 30, 0),
    };
  }

  if (raw.criteria && typeof raw.criteria === 'object') {
    out.criteria = {
      vocal: Math.max(0, Number(raw.criteria.vocal) || 0),
      dance: Math.max(0, Number(raw.criteria.dance) || 0),
      visual: Math.max(0, Number(raw.criteria.visual) || 0),
    };
  } else if (hasCustomGrid) {
    out.criteria = { vocal: 0.34, dance: 0.33, visual: 0.33 };
  }

  const rawLinkTurns = Array.isArray(raw.linkTurnCounts)
    ? raw.linkTurnCounts.map((n) => toSafeInt(n, 0, 30, 0)).filter((n) => n > 0).slice(0, 6)
    : [];

  if (hasCustomGrid) {
    out.id = 'custom';
    if (typeof raw.type === 'string' && VALID_CUSTOM_STAGE_TYPES.has(raw.type)) {
      out.type = raw.type;
    } else {
      out.type = rawLinkTurns.length ? 'linkContest' : 'contest';
    }
    out.plan = typeof raw.plan === 'string' && VALID_PLANS.has(raw.plan) ? raw.plan : 'free';
    out.season = raw.season != null && Number.isFinite(Number(raw.season)) && Number(raw.season) >= 0
      ? toSafeInt(raw.season, 0, 9999, 58)
      : 58;

    let validFirstTurns = null;
    if (raw.firstTurns && typeof raw.firstTurns === 'object' && !Array.isArray(raw.firstTurns)) {
      const ft = {
        vocal: Math.max(0, Number(raw.firstTurns.vocal) || 0),
        dance: Math.max(0, Number(raw.firstTurns.dance) || 0),
        visual: Math.max(0, Number(raw.firstTurns.visual) || 0),
      };
      if (ft.vocal + ft.dance + ft.visual > 0) {
        validFirstTurns = ft;
      }
    }
    out.firstTurns = validFirstTurns || buildFallbackFirstTurns(out.turnCounts, raw.firstTurn);

    const totalTurns = out.turnCounts
      ? out.turnCounts.vocal + out.turnCounts.dance + out.turnCounts.visual
      : 0;
    if (out.type === 'linkContest') {
      const sumLink = rawLinkTurns.reduce((a, b) => a + b, 0);
      out.linkTurnCounts = rawLinkTurns.length && (totalTurns <= 0 || sumLink === totalTurns)
        ? rawLinkTurns
        : splitDefaultLinkTurns(totalTurns || 12);
    } else {
      out.linkTurnCounts = rawLinkTurns;
    }
  } else {
    if (typeof raw.type === 'string' && VALID_CUSTOM_STAGE_TYPES.has(raw.type)) out.type = raw.type;
    if (typeof raw.plan === 'string' && VALID_PLANS.has(raw.plan)) out.plan = raw.plan;
    if (raw.season != null && Number.isFinite(Number(raw.season)) && Number(raw.season) >= 0) {
      out.season = toSafeInt(raw.season, 0, 9999, 58);
    }
    if (raw.firstTurns && typeof raw.firstTurns === 'object' && !Array.isArray(raw.firstTurns)) {
      out.firstTurns = {
        vocal: Math.max(0, Number(raw.firstTurns.vocal) || 0),
        dance: Math.max(0, Number(raw.firstTurns.dance) || 0),
        visual: Math.max(0, Number(raw.firstTurns.visual) || 0),
      };
    }
    if (rawLinkTurns.length) out.linkTurnCounts = rawLinkTurns;
  }

  if (typeof raw.defaultCardSet === 'string' && raw.defaultCardSet.length <= 32) {
    out.defaultCardSet = raw.defaultCardSet;
  }
  if (raw.passScore != null && Number.isFinite(Number(raw.passScore)) && Number(raw.passScore) >= 0) {
    out.passScore = Math.round(Number(raw.passScore));
  }

  const rawEffects = raw.effects !== undefined ? raw.effects : raw.stageEffects;
  if (Array.isArray(rawEffects)) {
    out.effects = safeClone(rawEffects.slice(0, 40));
  } else if (typeof rawEffects === 'string') {
    const trimmed = rawEffects.trim().slice(0, 4000);
    if (!trimmed) {
      out.effects = [];
    } else if (typeof deserializeEffectSequence === 'function') {
      try {
        const parsed = deserializeEffectSequence(trimmed);
        out.effects = Array.isArray(parsed) ? safeClone(parsed.slice(0, 40)) : [];
      } catch {
        out.effects = [];
      }
    } else {
      out.effects = trimmed;
    }
  } else if (hasCustomGrid) {
    out.effects = [];
  }

  return out;
}

export function sanitizeLoadout(raw, opts = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const stageId = typeof raw.stageId === 'number' && Number.isSafeInteger(raw.stageId) && raw.stageId > 0
    ? raw.stageId
    : (typeof raw.stageId === 'string' && raw.stageId.trim() && raw.stageId.length <= 40 ? raw.stageId.trim() : null);
  if (stageId == null) return null;

  const rawParams = Array.isArray(raw.params) && raw.params.length === 4 ? raw.params : [2700, 800, 2000, 50];
  const params = [
    toSafeInt(rawParams[0], 0, 99999, 2700),
    toSafeInt(rawParams[1], 0, 99999, 800),
    toSafeInt(rawParams[2], 0, 99999, 2000),
    toSafeInt(rawParams[3], 1, 9999, 50),
  ];

  const rawBonus = Number(raw.supportBonus);
  const supportBonus = Number.isFinite(rawBonus)
    ? (Math.round(Math.max(0, Math.min(2, rawBonus)) * 1000) / 1000 || 0)
    : 0.1;

  const rawPItems = Array.isArray(raw.pItemIds) ? raw.pItemIds.slice(0, 12) : [];
  const pLen = Math.max(4, rawPItems.length);
  const pItemIds = Array.from({ length: pLen }, (_, i) => toSafeInt(rawPItems[i], 0, 9999999, 0));

  const pDrinkIds = Array.from({ length: 3 }, (_, i) => toSafeInt(raw.pDrinkIds?.[i], 0, 9999999, 0));
  const pDrinkTurns = Array.from({ length: 3 }, (_, i) => toSafeInt(raw.pDrinkTurns?.[i], 0, 30, 0));
  const parsedStam = raw.startStamina != null && raw.startStamina !== '' ? Number(raw.startStamina) : NaN;
  const startStamina = Number.isFinite(parsedStam) && parsedStam >= 1 ? Math.round(Math.min(9999, parsedStam)) : null;

  const rawGroups = Array.isArray(raw.skillCardIdGroups) && raw.skillCardIdGroups.length
    ? raw.skillCardIdGroups.slice(0, 4)
    : [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  const skillCardIdGroups = rawGroups.map((g) => Array.from({ length: 6 }, (_, i) =>
    toSafeInt(Array.isArray(g) ? g[i] : 0, 0, 9999999, 0)
  ));

  const rawCustGroups = Array.isArray(raw.customizationGroups) ? raw.customizationGroups : [];
  const customizationGroups = skillCardIdGroups.map((_, gIdx) => Array.from({ length: 6 }, (__, sIdx) =>
    normalizeCustObject(Array.isArray(rawCustGroups[gIdx]) ? rawCustGroups[gIdx][sIdx] : null)
  ));

  return {
    stageId,
    enterPercents: Boolean(raw.enterPercents),
    customStage: sanitizeCustomStage(raw.customStage, opts),
    supportBonus,
    params,
    pItemIds,
    pDrinkIds,
    pDrinkTurns,
    startStamina,
    skillCardIdGroups,
    customizationGroups,
  };
}

export function sanitizeDeckEntry(raw, fallbackPrefix = 'sv', opts = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const loadout = sanitizeLoadout(raw.loadout, opts);
  if (!loadout) return null;

  const idStr = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim().slice(0, 64)
    : `${fallbackPrefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  const linkLoadouts = Array.isArray(raw.linkLoadouts) && raw.linkLoadouts.length
    ? raw.linkLoadouts.slice(0, 5).map((ld) => sanitizeLoadout(ld, opts)).filter(Boolean)
    : null;

  const beans = loadout.customizationGroups.flat().reduce((sum, c) => sum + beanCountOf(c), 0);
  const savedAtMs = Number.isFinite(Number(raw.savedAtMs)) && Number(raw.savedAtMs) > 0
    ? Math.round(Number(raw.savedAtMs))
    : Date.now();

  return {
    id: idStr,
    sourceId: typeof raw.sourceId === 'string' ? raw.sourceId.trim().slice(0, 64) : undefined,
    name: typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '',
    stageKey: String(raw.stageKey ?? loadout.stageId).slice(0, 40),
    stageTitle: typeof raw.stageTitle === 'string' && raw.stageTitle.trim() ? raw.stageTitle.trim().slice(0, 80) : `舞台 #${loadout.stageId}`,
    stageShort: typeof raw.stageShort === 'string' && raw.stageShort.trim() ? raw.stageShort.trim().slice(0, 40) : '',
    plan: VALID_PLANS.has(raw.plan) ? raw.plan : 'free',
    idolId: toSafeInt(raw.idolId, 0, 99999, 0),
    mean: toFiniteOrNull(raw.mean),
    median: toFiniteOrNull(raw.median),
    min: toFiniteOrNull(raw.min),
    max: toFiniteOrNull(raw.max),
    q1: toFiniteOrNull(raw.q1),
    q3: toFiniteOrNull(raw.q3),
    runs: toSafeInt(raw.runs, 0, 100000, 0),
    beans,
    savedAtMs,
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt.slice(0, 32) : '',
    loadout,
    linkLoadouts: linkLoadouts && linkLoadouts.length ? linkLoadouts : null,
  };
}

function sanitizeDeckList(rawList, limit, prefix, opts = {}) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const clean = sanitizeDeckEntry(item, prefix, opts);
    if (!clean) continue;
    let uid = clean.id;
    while (seen.has(uid)) uid = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    clean.id = uid;
    seen.add(uid);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

// 回合均值曲线全部可绘指标（对应 Core.S 中的数字枚举键）
const CURVE_METRICS = [
  { key: 'score', label: '分数', axis: 'right', color: '#60a5fa', area: 'rgba(96, 165, 250, 0.14)', plans: ['all'], digits: 0 },
  { key: 'stamina', label: '体力', axis: 'left', color: '#4ade80', area: 'rgba(74, 222, 128, 0.12)', plans: ['all'], digits: 1 },
  { key: 'genki', label: '元气', axis: 'left', color: '#22d3ee', area: 'rgba(34, 211, 238, 0.10)', plans: ['all'], digits: 1 },
  { key: 'goodConditionTurns', label: '好调', axis: 'left', color: '#f472b6', area: 'rgba(244, 114, 182, 0.11)', plans: ['sense'], digits: 1 },
  { key: 'concentration', label: '集中', axis: 'left', color: '#f4b942', area: 'rgba(244, 185, 66, 0.11)', plans: ['sense'], digits: 1 },
  { key: 'goodImpressionTurns', label: '好印象', axis: 'left', color: '#f472b6', area: 'rgba(244, 114, 182, 0.11)', plans: ['logic'], digits: 1 },
  { key: 'motivation', label: '干劲', axis: 'left', color: '#f4b942', area: 'rgba(244, 185, 66, 0.11)', plans: ['logic'], digits: 1 },
  { key: 'prideTurns', label: 'Pride', axis: 'left', color: '#c084fc', area: 'rgba(192, 132, 252, 0.10)', plans: ['logic'], digits: 1 },
  { key: 'cumulativeFullPowerCharge', label: '累计全力', axis: 'left', color: '#f4b942', area: 'rgba(244, 185, 66, 0.11)', plans: ['anomaly'], digits: 1 },
  { key: 'fullPowerTimes', label: '全力次数', axis: 'left', color: '#c084fc', area: 'rgba(192, 132, 252, 0.11)', plans: ['anomaly'], digits: 2 },
  { key: 'strengthTimes', label: '强气次数', axis: 'left', color: '#fb7185', area: 'rgba(251, 113, 133, 0.10)', plans: ['anomaly'], digits: 2 },
  { key: 'preservationTimes', label: '温存次数', axis: 'left', color: '#818cf8', area: 'rgba(129, 140, 248, 0.10)', plans: ['anomaly'], digits: 2 },
];

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

function niceCeiling(maxVal) {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(maxVal)));
  if (!Number.isFinite(exp) || exp <= 0) return maxVal;
  const norm = maxVal / exp;
  let step;
  if (norm <= 1.2) step = 1.2;
  else if (norm <= 1.5) step = 1.5;
  else if (norm <= 2) step = 2;
  else if (norm <= 2.5) step = 2.5;
  else if (norm <= 3) step = 3;
  else if (norm <= 4) step = 4;
  else if (norm <= 5) step = 5;
  else if (norm <= 6) step = 6;
  else if (norm <= 8) step = 8;
  else step = 10;
  const res = step * exp;
  return Number.isFinite(res) ? res : maxVal;
}

export function formatCompactScore(val) {
  const n = Math.round(Number(val) || 0);
  if (n === 0) return '0';
  if (Math.abs(n) >= 10000) {
    const w = n / 10000;
    return (Math.abs(w) >= 100 || Number.isInteger(w) ? Math.round(w) : Math.round(w * 10) / 10) + '万';
  }
  return numFmt.format(n);
}

function formatMetricValue(val, digits = 1) {
  const n = Number(val) || 0;
  if (digits === 0) return numFmt.format(Math.round(n));
  if (Math.abs(n - Math.round(n)) < 0.05) return String(Math.round(n));
  return n.toFixed(digits);
}

function computeQuantiles(scores, fallbackResult) {
  if (Array.isArray(scores) && scores.length) {
    const sorted = scores.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    if (sorted.length) {
      const len = sorted.length;
      const at = (p) => {
        const idx = (len - 1) * p;
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo));
      };
      const mean = Math.round(sorted.reduce((a, b) => a + b, 0) / len);
      return {
        min: Math.round(sorted[0]),
        q1: at(0.25),
        median: at(0.5),
        mean,
        q3: at(0.75),
        max: Math.round(sorted[len - 1]),
        approx: false,
      };
    }
  }
  if (!fallbackResult) return null;
  const min = Math.round(Number(fallbackResult.min) || 0);
  const median = Math.round(Number(fallbackResult.median) || 0);
  const mean = Math.round(Number(fallbackResult.mean) || 0);
  const max = Math.round(Number(fallbackResult.max) || 0);
  const q1 = fallbackResult.q1 != null && Number.isFinite(Number(fallbackResult.q1)) ? Math.round(Number(fallbackResult.q1)) : Math.round((min + median) / 2);
  const q3 = fallbackResult.q3 != null && Number.isFinite(Number(fallbackResult.q3)) ? Math.round(Number(fallbackResult.q3)) : Math.round((median + max) / 2);
  return { min, q1, median, mean, q3, max, approx: fallbackResult.q1 == null };
}

function formatRelativeTime(entry) {
  const ms = Number(entry?.savedAtMs);
  if (!Number.isFinite(ms) || ms <= 0) return entry?.savedAt || '';
  const now = new Date();
  const d = new Date(ms);
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const hhmm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (ms >= startOfToday) return `今天 ${hhmm}`;
  if (ms >= startOfToday - 86400000) return `昨天 ${hhmm}`;
  if (ms >= startOfToday - 2 * 86400000) return `前天 ${hhmm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
}

export function loadHistory(opts = {}) {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return sanitizeDeckList(list, MAX_HISTORY, 'h', opts);
  } catch {
    return [];
  }
}

export function saveHistory(list, opts = {}) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(sanitizeDeckList(list, MAX_HISTORY, 'h', opts)));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedDecks(opts = {}) {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return sanitizeDeckList(list, MAX_SAVED, 'sv', opts);
  } catch {
    return [];
  }
}

export function saveSavedDecks(list, opts = {}) {
  try {
    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(sanitizeDeckList(list, MAX_SAVED, 'sv', opts)));
    return true;
  } catch {
    return false;
  }
}

export function createResultsView(Core, { onLoadHistoryItem, onApplyOptimizedParams, onLibraryChanged }) {
  const {
    Idols,
    PDrinks,
    PItems,
    SkillCards,
    S,
    combineTurn,
    combineTotal,
    runVariantUses,
    sumTurnMeta,
    structureLogs,
    findOptimalParams,
    deserializeEffectSequence,
  } = Core;

  const sanitizeOpts = { deserializeEffectSequence };
  const readHist = () => loadHistory(sanitizeOpts);
  const writeHist = (list) => saveHistory(list, sanitizeOpts);
  const readSaved = () => loadSavedDecks(sanitizeOpts);
  const writeSaved = (list) => saveSavedDecks(list, sanitizeOpts);

  const idolById = new Map((Idols?.getAll?.() || []).map((i) => [i.id, i]));

  let activeTab = 'logs';
  let activeChart = 'hist';
  let activeRunKind = 'averageRun';
  let statSort = { by: 'avgScore', dir: 'desc' };
  let currentSim = null;

  // 多曲线选中指标与交互选定回合
  let curveSimToken = null;
  let activeCurveKeys = new Set();
  let selectedCurveTurn = -1;

  // 卡组库筛选与视图状态（弹窗与结果比较 Tab 共享）
  let libMode = 'history'; // 'history' | 'saved'
  let libFilterStage = 'all';
  let libFilterPlan = 'all';
  let libFilterIdol = 'all';
  let expandedDeckIds = new Set();
  let editingDeckId = null;
  let libFeedback = null; // { text, isError }

  const S_NAME_BY_INDEX = Object.fromEntries(Object.entries(S).map(([k, v]) => [v, k]));

  function cardNameById(id, level) {
    return formatRuntimeCardName(id, level, SkillCards);
  }

  function formatDiffText(data) {
    const fieldName = S_NAME_BY_INDEX[data.field] || String(data.field);
    const zh = STAGE_FIELD_ZH[fieldName] || fieldName;
    if (fieldName === 'stance') {
      return `${zh}: ${STANCE_ZH[data.prev] || data.prev} → ${STANCE_ZH[data.next] || data.next}`;
    }
    const prev = Number(data.prev);
    const next = Number(data.next);
    if (Number.isFinite(prev) && Number.isFinite(next)) {
      const d = next - prev;
      const sign = d > 0 ? '+' : '';
      return `${zh} ${numFmt.format(Math.round(prev))} → ${numFmt.format(Math.round(next))} (${sign}${numFmt.format(Math.round(d))})`;
    }
    return `${zh}: ${data.prev} → ${data.next}`;
  }

  function getSeriesFromGraph(graph, key) {
    const gd = graph?.graphData;
    if (!gd) return null;
    const idx = S[key];
    const arr = (idx != null ? gd[idx] : null) || gd[key];
    return Array.isArray(arr) && arr.length ? arr : null;
  }

  function getAvailableCurveMetrics(sim) {
    const plan = sim?.config?.idol?.plan || sim?.stageObj?.plan || 'free';
    const available = [];
    for (const m of CURVE_METRICS) {
      const series = getSeriesFromGraph(sim.graph, m.key);
      if (!series || series.length < 2) continue;
      const hasNonZero = series.some((v) => Math.abs(Number(v) || 0) > 1e-4);
      const matchesPlan = m.plans.includes('all') || m.plans.includes(plan);
      if (matchesPlan || hasNonZero) {
        available.push({ ...m, series, hasNonZero, matchesPlan });
      }
    }
    return available;
  }

  function initCurveDefaults(sim, available) {
    const plan = sim?.config?.idol?.plan || sim?.stageObj?.plan || 'free';
    const next = new Set(['score', 'stamina', 'genki']);
    const planDefaults = {
      sense: ['goodConditionTurns', 'concentration'],
      logic: ['goodImpressionTurns', 'motivation'],
      anomaly: ['cumulativeFullPowerCharge', 'fullPowerTimes'],
    };
    const preferred = planDefaults[plan] || [];
    for (const k of preferred) {
      if (available.some((m) => m.key === k)) next.add(k);
    }
    if (plan === 'free') {
      let extra = 0;
      for (const m of available) {
        if (!next.has(m.key) && m.hasNonZero && extra < 2) {
          next.add(m.key);
          extra++;
        }
      }
    }
    activeCurveKeys = new Set([...next].filter((k) => available.some((m) => m.key === k)));
    const scoreSeries = available.find((m) => m.key === 'score')?.series || available[0]?.series || [];
    selectedCurveTurn = Math.max(0, scoreSeries.length - 1);
  }

  function renderBoxPlotChart(host, sim) {
    const q = computeQuantiles(sim.scores, sim.snapshot?.result);
    if (!q) {
      host.append(el('p', '暂无分布数据。', 'sub'));
      return;
    }
    const maxScale = niceCeiling(Math.max(10, q.max));
    const w = 520;
    const h = 114;
    const padL = 22;
    const padR = 22;
    const plotW = w - padL - padR;
    const yMid = 48;
    const boxH = 26;
    const xOf = (v) => padL + Math.max(0, Math.min(1, v / maxScale)) * plotW;

    const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, class: 'curve-svg box-svg' });

    // 4 等分竖向辅助网格与底部刻度
    for (let i = 0; i <= 4; i++) {
      const val = (maxScale * i) / 4;
      const x = xOf(val);
      svg.append(svgEl('line', {
        x1: x.toFixed(1),
        x2: x.toFixed(1),
        y1: '18',
        y2: '80',
        stroke: 'rgba(148, 173, 206, 0.14)',
        'stroke-dasharray': i === 0 ? undefined : '3 4',
      }));
      const txt = svgEl('text', {
        x: x.toFixed(1),
        y: '98',
        'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle',
        fill: '#8496b0',
        'font-size': '11',
      });
      txt.textContent = formatCompactScore(val);
      svg.append(txt);
    }

    const xMin = xOf(q.min);
    const xQ1 = xOf(q.q1);
    const xMed = xOf(q.median);
    const xMean = xOf(q.mean);
    const xQ3 = xOf(q.q3);
    const xMax = xOf(q.max);

    // 须线
    svg.append(svgEl('line', { x1: xMin.toFixed(1), x2: xMax.toFixed(1), y1: yMid, y2: yMid, stroke: '#7cc4fa', 'stroke-width': '2' }));
    svg.append(svgEl('line', { x1: xMin.toFixed(1), x2: xMin.toFixed(1), y1: yMid - 9, y2: yMid + 9, stroke: '#7cc4fa', 'stroke-width': '2' }));
    svg.append(svgEl('line', { x1: xMax.toFixed(1), x2: xMax.toFixed(1), y1: yMid - 9, y2: yMid + 9, stroke: '#7cc4fa', 'stroke-width': '2' }));

    // IQR 箱体（P25 ~ P75）
    svg.append(svgEl('rect', {
      x: xQ1.toFixed(1),
      y: (yMid - boxH / 2).toFixed(1),
      width: Math.max(4, xQ3 - xQ1).toFixed(1),
      height: boxH,
      rx: '5',
      fill: 'rgba(56, 189, 248, 0.22)',
      stroke: '#7cc4fa',
      'stroke-width': '1.8',
    }));

    // 中位线
    svg.append(svgEl('line', {
      x1: xMed.toFixed(1),
      x2: xMed.toFixed(1),
      y1: (yMid - boxH / 2).toFixed(1),
      y2: (yMid + boxH / 2).toFixed(1),
      stroke: '#f4b942',
      'stroke-width': '3',
    }));

    // 均分圆点
    const dot = svgEl('circle', {
      cx: xMean.toFixed(1),
      cy: yMid,
      r: '4.5',
      fill: '#eef3fb',
      stroke: '#38bdf8',
      'stroke-width': '2',
    });
    const tip = svgEl('title');
    tip.textContent = `最低 ${numFmt.format(q.min)} · P25 ${numFmt.format(q.q1)} · 中位 ${numFmt.format(q.median)} · 均分 ${numFmt.format(q.mean)} · P75 ${numFmt.format(q.q3)} · 最高 ${numFmt.format(q.max)}`;
    dot.append(tip);
    svg.append(dot);

    const legend = el('div', '', 'box-quantiles');
    const items = [
      ['P25 (下四分位)', numFmt.format(q.q1)],
      ['中位数 (黄线)', numFmt.format(q.median)],
      ['平均分 (圆点)', numFmt.format(q.mean)],
      ['P75 (上四分位)', numFmt.format(q.q3)],
    ];
    for (const [lb, val] of items) {
      const box = el('div', '', 'box-q-item');
      box.append(el('span', lb), el('strong', val, 'tnum'));
      legend.append(box);
    }
    host.append(svg, legend);
    if (q.approx) {
      host.append(el('p', '短码结果未含原始单局分布，P25 / P75 为近似估算，重新模拟可获精确分位。', 'sub'));
    }
  }

  function renderMultiCurveChart(host, sim, available) {
    if (curveSimToken !== sim) {
      curveSimToken = sim;
      initCurveDefaults(sim, available);
    }

    // 1. 指标切换芯片条
    const chipBar = el('div', '', 'curve-metrics-bar');
    for (const m of available) {
      const active = activeCurveKeys.has(m.key);
      const chip = el('button', '', 'metric-chip' + (active ? ' active' : ''));
      chip.type = 'button';
      chip.style.setProperty('--metric-color', m.color);
      const dot = el('span', '', 'metric-dot');
      chip.append(dot, el('span', m.label));
      chip.onclick = () => {
        if (activeCurveKeys.has(m.key)) {
          if (activeCurveKeys.size > 1) activeCurveKeys.delete(m.key);
        } else {
          activeCurveKeys.add(m.key);
        }
        renderChartArea(sim);
      };
      chipBar.append(chip);
    }
    host.append(chipBar);

    const activeMetrics = available.filter((m) => activeCurveKeys.has(m.key));
    if (!activeMetrics.length) {
      host.append(el('p', '请至少选择 1 项曲线指标。', 'sub'));
      return;
    }

    const leftMetrics = activeMetrics.filter((m) => m.axis === 'left');
    const rightMetrics = activeMetrics.filter((m) => m.axis === 'right');
    const n = Math.min(...activeMetrics.map((m) => m.series.length));
    if (n < 2) {
      host.append(el('p', '曲线数据点数不足，无法绘制。', 'sub'));
      return;
    }
    if (selectedCurveTurn < 0 || selectedCurveTurn >= n) selectedCurveTurn = n - 1;

    const finiteVals = (metrics) => metrics.flatMap((m) => m.series.slice(0, n).map((v) => Number(v) || 0).filter(Number.isFinite));
    const leftMax = leftMetrics.length
      ? niceCeiling(Math.max(1, ...finiteVals(leftMetrics)))
      : 0;
    const rightMax = rightMetrics.length
      ? niceCeiling(Math.max(10, ...finiteVals(rightMetrics)))
      : 0;

    const w = 540;
    const h = 210;
    const padL = leftMetrics.length ? (leftMax >= 1000 ? 52 : 42) : 18;
    const padR = rightMetrics.length ? 58 : 18;
    const padT = 18;
    const padB = 30;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const xOf = (i) => padL + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2);
    const yOf = (v, maxV) => {
      const ratio = maxV > 0 && Number.isFinite(v) ? Math.max(0, Math.min(1, v / maxV)) : 0;
      return padT + plotH - ratio * plotH;
    };

    const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, class: 'curve-svg multi-curve-svg' });

    // 水平参考网格与左右 Y 轴刻度（4 等分）
    for (let step = 0; step <= 4; step++) {
      const ratio = step / 4;
      const y = padT + plotH - ratio * plotH;
      svg.append(svgEl('line', {
        x1: padL,
        x2: w - padR,
        y1: y.toFixed(1),
        y2: y.toFixed(1),
        stroke: step === 0 ? 'rgba(148, 173, 206, 0.28)' : 'rgba(148, 173, 206, 0.13)',
        'stroke-dasharray': step === 0 ? undefined : '3 4',
      }));
      if (leftMetrics.length) {
        const lv = leftMax * ratio;
        const ltxt = svgEl('text', {
          x: padL - 7,
          y: (y + 4).toFixed(1),
          'text-anchor': 'end',
          fill: '#9ab0ca',
          'font-size': '12',
        });
        ltxt.textContent = formatMetricValue(lv, lv >= 10 || Number.isInteger(lv) ? 0 : 1);
        svg.append(ltxt);
      }
      if (rightMetrics.length) {
        const rv = rightMax * ratio;
        const rtxt = svgEl('text', {
          x: w - padR + 7,
          y: (y + 4).toFixed(1),
          'text-anchor': 'start',
          fill: '#7cc4fa',
          'font-size': '12',
        });
        rtxt.textContent = formatCompactScore(rv);
        svg.append(rtxt);
      }
    }

    // X 轴回合编号（缓存节点以便切换回合时同步高亮）
    const labelStep = n > 15 ? 2 : 1;
    const xLabelNodes = new Map();
    for (let i = 0; i < n; i++) {
      if (i !== 0 && i !== n - 1 && i % labelStep !== 0) continue;
      const xt = svgEl('text', {
        x: xOf(i).toFixed(1),
        y: h - 8,
        'text-anchor': 'middle',
        fill: i === selectedCurveTurn ? '#eef3fb' : '#9ab0ca',
        'font-size': '12',
        'font-weight': i === selectedCurveTurn ? '700' : '400',
      });
      xt.textContent = String(i);
      svg.append(xt);
      xLabelNodes.set(i, xt);
    }

    // 绘制面积与折线（先左轴 buff，最后绘分数使其更清晰）
    const ordered = [...leftMetrics, ...rightMetrics];
    for (const m of ordered) {
      const maxV = m.axis === 'right' ? rightMax : leftMax;
      const ptsArr = m.series.slice(0, n).map((v, i) => [xOf(i), yOf(Number(v) || 0, maxV)]);
      const pts = ptsArr.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      const areaPts = `${ptsArr[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} ${pts} ${ptsArr[n - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)}`;
      svg.append(svgEl('polygon', { fill: m.area, points: areaPts }));
      svg.append(svgEl('polyline', {
        fill: 'none',
        stroke: m.color,
        'stroke-width': m.key === 'score' ? '2.4' : '2',
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
        points: pts,
      }));
    }

    // 交互参考竖线与高亮节点
    const focusX = xOf(selectedCurveTurn);
    const guideLine = svgEl('line', {
      x1: focusX.toFixed(1),
      x2: focusX.toFixed(1),
      y1: padT,
      y2: padT + plotH,
      stroke: 'rgba(238, 243, 251, 0.36)',
      'stroke-dasharray': '3 3',
    });
    svg.append(guideLine);

    const focusDots = [];
    for (const m of ordered) {
      const maxV = m.axis === 'right' ? rightMax : leftMax;
      const dot = svgEl('circle', {
        cx: focusX.toFixed(1),
        cy: yOf(Number(m.series[selectedCurveTurn]) || 0, maxV).toFixed(1),
        r: '4',
        fill: m.color,
        stroke: '#121926',
        'stroke-width': '1.6',
      });
      svg.append(dot);
      focusDots.push({ m, maxV, dot });
    }

    // 下方实时回合读数条（悬停或手机点按任一回合即可查看精确均值）
    const readout = el('div', '', 'curve-readout');
    const updateReadout = (turnIdx) => {
      selectedCurveTurn = turnIdx;
      const gx = xOf(turnIdx).toFixed(1);
      guideLine.setAttribute('x1', gx);
      guideLine.setAttribute('x2', gx);
      for (const [idx, node] of xLabelNodes.entries()) {
        node.setAttribute('fill', idx === turnIdx ? '#eef3fb' : '#9ab0ca');
        node.setAttribute('font-weight', idx === turnIdx ? '700' : '400');
      }
      for (const { m, maxV, dot } of focusDots) {
        dot.setAttribute('cx', gx);
        dot.setAttribute('cy', yOf(Number(m.series[turnIdx]) || 0, maxV).toFixed(1));
      }
      readout.replaceChildren();
      readout.append(el('strong', turnIdx === 0 ? '开局' : `第 ${turnIdx} 回合`, 'curve-readout-turn'));
      for (const m of activeMetrics) {
        const item = el('span', '', 'curve-readout-item');
        const d = el('i', '', 'metric-dot');
        d.style.background = m.color;
        item.append(d, el('span', `${m.label} `), el('b', formatMetricValue(m.series[turnIdx], m.digits), 'tnum'));
        readout.append(item);
      }
    };

    // 为每个回合列添加透明交互热区（裁剪首末边界不越出绘图区）
    const colW = n > 1 ? plotW / (n - 1) : plotW;
    for (let i = 0; i < n; i++) {
      const cx = xOf(i);
      const x0 = Math.max(padL, cx - colW / 2);
      const x1 = Math.min(w - padR, cx + colW / 2);
      const hit = svgEl('rect', {
        x: x0.toFixed(1),
        y: padT,
        width: Math.max(2, x1 - x0).toFixed(1),
        height: plotH + 14,
        fill: 'transparent',
        style: 'cursor:pointer',
      });
      hit.addEventListener('mouseenter', () => updateReadout(i));
      hit.addEventListener('click', () => updateReadout(i));
      svg.append(hit);
    }

    updateReadout(selectedCurveTurn);
    host.append(svg, readout);
    const axisNote = el('div', '', 'range');
    axisNote.append(
      el('span', leftMetrics.length ? '左轴：血量 / Buff 均值' : '单轴模式'),
      el('span', rightMetrics.length ? '右轴：累计分数均值 · 点击或悬停切回合' : '点击或悬停查看各回合')
    );
    host.append(axisNote);
  }

  function renderChartArea(sim) {
    const host = document.getElementById('chartArea');
    host.replaceChildren();
    const { snapshot } = sim;
    const { result } = snapshot;
    const availableMetrics = getAvailableCurveMetrics(sim);
    const hasCurve = availableMetrics.length > 0;
    if (activeChart === 'curve' && !hasCurve) activeChart = 'hist';

    const tabs = el('div', '', 'filter-group');
    for (const [k, lb] of [['hist', '分数分布'], ['box', '分位箱线图'], ['curve', '回合均值曲线']]) {
      const btn = el('button', lb, 'filter-chip' + (activeChart === k ? ' active' : ''));
      btn.type = 'button';
      btn.disabled = k === 'curve' && !hasCurve;
      if (btn.disabled) btn.title = '短码还原结果不含逐回合曲线，重新点击「开始模拟」后即可查看';
      btn.onclick = () => { activeChart = k; renderChartArea(sim); };
      tabs.append(btn);
    }
    host.append(tabs);

    if (activeChart === 'curve' && hasCurve) {
      renderMultiCurveChart(host, sim, availableMetrics);
      return;
    }

    if (activeChart === 'box') {
      renderBoxPlotChart(host, sim);
      return;
    }

    const chart = el('div', '', 'chart');
    const maxBin = Math.max(1, ...result.bins);
    const meanBin = Math.max(0, Math.min(11, Math.floor((result.mean - result.min) / Math.max(1, result.width))));
    result.bins.forEach((count, i) => {
      const bar = el('span', '', i === meanBin ? 'mean-bin' : '');
      bar.style.height = (count / maxBin * 100) + '%';
      bar.title = `${numFmt.format(result.min + i * result.width)} 分起 · ${count} 次`;
      chart.append(bar);
    });
    const range = el('div', '', 'range');
    range.append(el('span', `最低 ${numFmt.format(result.min)}`), el('span', `最高 ${numFmt.format(result.max)}`));
    host.append(chart, range);
  }

  // ---------------- 日志 / 分卡统计 ----------------
  function renderLogEntries(entries, idolId) {
    const ul = el('ul', '', 'log-tree');
    for (const item of entries || []) {
      if (item.logType === 'hand') {
        const li = el('li', '', 'log-hand');
        const cards = item.data?.handCards || [];
        const sel = item.data?.selectedIndex;
        const row = el('div', '', 'log-hand-row');
        row.append(el('span', '手牌：', 'sub'));
        cards.forEach((hc, idx) => {
          const chip = el('span', cardNameById(hc.id, hc.level), 'log-card-chip' + (idx === sel ? ' picked' : ''));
          row.append(chip);
        });
        if (sel == null) row.append(el('span', '跳过', 'log-card-chip skipped'));
        li.append(row);
        ul.append(li);
      } else if (item.logType === 'group') {
        const li = el('li', '', 'log-group');
        const ent = item.entity || {};
        let title = '触发效果';
        if (ent.type === 'skillCard' || ent.type === 'skillCardEffect') title = '技能卡：' + cardNameById(ent.id, ent.level);
        else if (ent.type === 'pItem') title = 'P 道具：' + (PItems.getById(ent.id)?.name || '#' + ent.id);
        else if (ent.type === 'pDrink') title = 'P 饮料：' + (PDrinks.getById(ent.id)?.name || '#' + ent.id);
        else if (ent.type === 'stage') title = '舞台效果';
        li.append(el('div', title, 'log-group-title'));
        if (item.childLogs?.length) li.append(renderLogEntries(item.childLogs, idolId));
        ul.append(li);
      } else if (item.logType === 'diff') {
        const li = el('li', formatDiffText(item.data), 'log-diff');
        ul.append(li);
      } else if (item.logType === 'linkPhaseChange') {
        ul.append(el('li', '—— 偶像更换（Link 阶段切换）——', 'log-phase'));
      }
    }
    return ul;
  }

  function renderLogsTab(container, sim) {
    if (!sim.minRun && !sim.averageRun && !sim.maxRun) {
      container.append(el('p', '当前结果来自短码还原，不包含单局出牌日志。重新点击「开始模拟」即可查看完整记录。', 'sub'));
      return;
    }
    const switcher = el('div', '', 'filter-group');
    const kinds = [
      ['minRun', `最低分 (${numFmt.format(sim.minRun?.score || 0)})`],
      ['averageRun', `平均分 (${numFmt.format(sim.averageRun?.score || 0)})`],
      ['maxRun', `最高分 (${numFmt.format(sim.maxRun?.score || 0)})`],
    ];
    for (const [k, lb] of kinds) {
      const btn = el('button', lb, 'filter-chip' + (activeRunKind === k ? ' active' : ''));
      btn.type = 'button';
      btn.onclick = () => { activeRunKind = k; renderDetailTabs(sim); };
      switcher.append(btn);
    }
    container.append(switcher);

    const run = sim[activeRunKind] || sim.averageRun || sim.minRun;
    const structured = structureLogs(run?.logs || []);
    if (!structured?.length) {
      container.append(el('p', '暂无日志记录。', 'sub'));
      return;
    }

    const wrap = el('div', '', 'logs-turns');
    for (const block of structured) {
      if (block.logType === 'turn') {
        const det = el('details', '', 'turn-block');
        det.open = true;
        const turnType = TURN_TYPE_ZH[block.data?.type] || block.data?.type || '';
        const sum = el('summary', `第 ${block.data?.num || '?'} 回合 · ${turnType}${block.data?.multiplier ? ' (' + Math.round(block.data.multiplier * 100) + '%)' : ''}`);
        sum.className = 'turn-summary ' + (block.data?.type || '');
        det.append(sum, renderLogEntries(block.childLogs, sim.idolId));
        wrap.append(det);
      } else {
        wrap.append(renderLogEntries([block], sim.idolId));
      }
    }
    container.append(wrap);
  }

  function renderStatsTab(container, sim) {
    if (!sim.cardUsage && !sim.scoreStats) {
      container.append(el('p', '当前结果来自短码还原，不包含分卡统计。重新点击「开始模拟」即可查看。', 'sub'));
      return;
    }
    const numRuns = sim.scoreStats?.numRuns || sim.cardUsage?.numRuns || 1;
    const numTurns = Math.max(sim.cardUsage?.turns?.length || 0, sim.scoreStats?.turns?.length || 0);
    const runUses = runVariantUses(sim.cardUsage?.turns || []);
    const perTurn = [];
    for (let i = 0; i < numTurns; i++) {
      const st = sim.scoreStats?.turns?.[i];
      perTurn.push({
        byCard: combineTurn(sim.cardUsage?.turns?.[i] || {}, st, runUses),
        turnTypeCounts: st?.turnTypeCounts || { vocal: 0, dance: 0, visual: 0 },
        totalScoreByType: st?.totalScoreByType || { vocal: 0, dance: 0, visual: 0 },
        totalScore: st?.totalScore || 0,
      });
    }
    const totalByCard = combineTotal(perTurn);
    const totalMeta = sumTurnMeta(perTurn);

    function renderTableSection(title, rowsObj, totalScore, defaultOpen) {
      const det = el('details', '', 'stat-section');
      det.open = defaultOpen;
      det.append(el('summary', `${title} · 均分 ${numFmt.format(Math.round(totalScore / numRuns))}`));
      const rows = Object.values(rowsObj || {}).map((r) => {
        let name = '跳过';
        if (r.type === 'pItem') name = '[道具] ' + (PItems.getById(r.id)?.name || '#' + r.id);
        else if (r.type === 'pDrink') name = '[饮料] ' + (PDrinks.getById(r.id)?.name || '#' + r.id);
        else if (r.id) {
          const beanCnt = beanCountOf(r.c);
          name = cardNameById(r.id, r.level) + (beanCnt ? ` (${beanCnt}豆)` : '');
        }
        const useCount = r.uses ?? r.use ?? 0;
        const uses = useCount / numRuns;
        const usePct = r.draw > 0 ? (useCount / r.draw) * 100 : (useCount ? (useCount / numRuns) * 100 : 0);
        const avgScore = (r.score || 0) / numRuns;
        return { name, uses, usePct, avgScore };
      });
      rows.sort((a, b) => {
        const dir = statSort.dir === 'asc' ? 1 : -1;
        if (statSort.by === 'name') return a.name.localeCompare(b.name) * dir;
        return ((a[statSort.by] || 0) - (b[statSort.by] || 0)) * dir;
      });

      const table = el('table', '', 'stat-table');
      const thead = el('thead');
      const htr = el('tr');
      for (const [col, lb] of [['name', '卡牌 / 道具'], ['uses', '场均使用'], ['usePct', '使用率'], ['avgScore', '场均得分']]) {
        const th = el('th');
        const btn = el('button', lb + (statSort.by === col ? (statSort.dir === 'desc' ? ' ↓' : ' ↑') : ''), 'th-btn');
        btn.type = 'button';
        btn.onclick = () => {
          statSort = statSort.by === col
            ? { by: col, dir: statSort.dir === 'desc' ? 'asc' : 'desc' }
            : { by: col, dir: col === 'name' ? 'asc' : 'desc' };
          renderDetailTabs(sim);
        };
        th.append(btn);
        htr.append(th);
      }
      thead.append(htr);
      const tbody = el('tbody');
      for (const r of rows) {
        const tr = el('tr');
        tr.append(
          el('td', r.name),
          el('td', r.uses.toFixed(2)),
          el('td', r.usePct.toFixed(1) + '%'),
          el('td', numFmt.format(Math.round(r.avgScore)))
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      const scrollWrap = el('div', '', 'table-scroll');
      scrollWrap.append(table);
      det.append(scrollWrap);
      return det;
    }

    container.append(renderTableSection('全场汇总', totalByCard, totalMeta.totalScore, true));
    perTurn.forEach((turn, i) => {
      container.append(renderTableSection(`第 ${i + 1} 回合`, turn.byCard, turn.totalScore, false));
    });
  }

  // ---------------- 历史记录 & 已保存卡组库（含同标尺箱线图对比） ----------------
  function buildInlineBoxSvg(item, scaleMax) {
    if (item.mean == null || item.max == null || scaleMax <= 0) {
      return el('span', '尚未模拟（载入后可跑分）', 'sub lib-untested');
    }
    const q = computeQuantiles(null, item);
    const w = 220;
    const h = 28;
    const pad = 6;
    const span = w - pad * 2;
    const xOf = (v) => pad + Math.max(0, Math.min(1, v / scaleMax)) * span;
    const xMin = xOf(q.min);
    const xQ1 = xOf(q.q1);
    const xMed = xOf(q.median);
    const xMean = xOf(q.mean);
    const xQ3 = xOf(q.q3);
    const xMax = xOf(q.max);
    const yMid = h / 2;

    const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, class: 'lib-box-svg', role: 'img' });
    const title = svgEl('title');
    title.textContent = `最低 ${numFmt.format(q.min)} · P25 ${numFmt.format(q.q1)} · 中位 ${numFmt.format(q.median)} · 均分 ${numFmt.format(q.mean)} · P75 ${numFmt.format(q.q3)} · 最高 ${numFmt.format(q.max)}`;
    svg.append(title);

    // 淡参考槽线
    svg.append(svgEl('line', { x1: pad, x2: w - pad, y1: yMid, y2: yMid, stroke: 'rgba(148, 173, 206, 0.14)', 'stroke-width': '1' }));
    // 须线
    svg.append(svgEl('line', { x1: xMin.toFixed(1), x2: xMax.toFixed(1), y1: yMid, y2: yMid, stroke: '#5aa5ff', 'stroke-width': '1.8' }));
    svg.append(svgEl('line', { x1: xMin.toFixed(1), x2: xMin.toFixed(1), y1: yMid - 7, y2: yMid + 7, stroke: '#5aa5ff', 'stroke-width': '1.8' }));
    svg.append(svgEl('line', { x1: xMax.toFixed(1), x2: xMax.toFixed(1), y1: yMid - 7, y2: yMid + 7, stroke: '#5aa5ff', 'stroke-width': '1.8' }));
    // 箱体
    svg.append(svgEl('rect', {
      x: xQ1.toFixed(1),
      y: yMid - 8,
      width: Math.max(4, xQ3 - xQ1).toFixed(1),
      height: '16',
      rx: '3',
      fill: 'rgba(56, 189, 248, 0.24)',
      stroke: '#7cc4fa',
      'stroke-width': '1.4',
    }));
    // 中位黄线
    svg.append(svgEl('line', { x1: xMed.toFixed(1), x2: xMed.toFixed(1), y1: yMid - 8, y2: yMid + 8, stroke: '#f4b942', 'stroke-width': '2.4' }));
    // 均分圆点
    svg.append(svgEl('circle', { cx: xMean.toFixed(1), cy: yMid, r: '3.2', fill: '#eef3fb', stroke: '#38bdf8', 'stroke-width': '1.5' }));
    return svg;
  }

  function renderDeckDetails(item) {
    const ld = item.loadout;
    const box = el('div', '', 'lib-detail');
    if (!ld) {
      box.append(el('p', '该记录缺少编成明细。', 'sub'));
      return box;
    }
    const [vo = 0, da = 0, vi = 0, stamina = 0] = ld.params || [];
    const bonusPct = Math.round((Number(ld.supportBonus) || 0) * 1000) / 10;
    const statLine = el('div', '', 'lib-detail-stats tnum');
    statLine.append(
      el('span', `Vo ${vo}`, 'vo'),
      el('span', `Da ${da}`, 'da'),
      el('span', `Vi ${vi}`, 'vi'),
      el('span', `体力 ${stamina}`, 'sub'),
      el('span', ld.enterPercents ? '直接倍率' : `支援 +${bonusPct}%`, 'sub')
    );
    box.append(statLine);

    if (item.mean != null) {
      const q = computeQuantiles(null, item);
      const scoreLine = el('p', `最低 ${numFmt.format(q.min)} · P25 ${numFmt.format(q.q1)} · 中位 ${numFmt.format(q.median)} · 均分 ${numFmt.format(q.mean)} · P75 ${numFmt.format(q.q3)} · 最高 ${numFmt.format(q.max)}`, 'sub tnum lib-score-line');
      box.append(scoreLine);
    }

    const pItems = (ld.pItemIds || []).filter(Boolean);
    if (pItems.length) {
      const row = el('div', '', 'lib-card-row');
      row.append(el('span', 'P 道具：', 'sub'));
      for (const id of pItems) {
        const it = PItems.getById(id);
        const pill = el('span', '', 'lib-card-pill');
        pill.append(iconImg('pItem', id), el('span', it?.name || `#${id}`));
        row.append(pill);
      }
      box.append(row);
    }

    const groups = ld.skillCardIdGroups || [];
    const custs = ld.customizationGroups || [];
    groups.forEach((grp, gIdx) => {
      const filled = grp.map((id, sIdx) => ({ id, cust: custs[gIdx]?.[sIdx] })).filter((x) => x.id);
      if (!filled.length) return;
      const row = el('div', '', 'lib-card-row');
      row.append(el('span', gIdx === 0 ? '主回忆：' : gIdx === 1 ? '副回忆：' : `回忆 ${gIdx + 1}：`, 'sub'));
      for (const { id, cust } of filled) {
        const card = SkillCards.getById(id);
        const beans = beanCountOf(cust);
        const pill = el('span', '', 'lib-card-pill' + (beans ? ' has-beans' : ''));
        pill.append(iconImg('skillCard', id, item.idolId), el('span', (card?.name || `#${id}`) + (beans ? ` · ${beans}豆` : '')));
        row.append(pill);
      }
      box.append(row);
    });
    return box;
  }

  function renderDeckLibrary(container, { sim = currentSim, onAfterLoad = null, showBackup = false } = {}) {
    container.replaceChildren();
    const history = readHist();
    const saved = readSaved();

    const rerender = () => {
      renderDeckLibrary(container, { sim, onAfterLoad, showBackup });
      const libBody = document.getElementById('deckLibBody');
      if (libBody && libBody !== container && document.getElementById('deckLibDialog')?.open) {
        renderDeckLibrary(libBody, { sim: currentSim, onAfterLoad, showBackup: true });
      }
      if (currentSim && activeTab === 'compare') {
        const panel = document.getElementById('detailPanel');
        if (panel && panel !== container) renderDeckLibrary(panel, { sim: currentSim, showBackup: false });
      }
      onLibraryChanged?.(readHist().length, readSaved().length);
    };

    // 1. 顶部分段：最近历史 vs 已保存
    const modeBar = el('div', '', 'lib-mode-row');
    const seg = el('div', '', 'filter-group');
    for (const [k, lb] of [['history', `最近历史 (${history.length}/${MAX_HISTORY})`], ['saved', `已保存 (${saved.length}/${MAX_SAVED})`]]) {
      const btn = el('button', lb, 'filter-chip' + (libMode === k ? ' active' : ''));
      btn.type = 'button';
      btn.onclick = () => { libMode = k; editingDeckId = null; libFeedback = null; rerender(); };
      seg.append(btn);
    }
    modeBar.append(seg);
    container.append(modeBar);

    const fbSlot = el('div', '', 'lib-feedback');
    fbSlot.hidden = true;
    const syncLibFeedback = () => {
      if (libFeedback?.text) {
        fbSlot.textContent = libFeedback.text;
        fbSlot.classList.toggle('is-error', Boolean(libFeedback.isError));
        fbSlot.hidden = false;
      } else {
        fbSlot.textContent = '';
        fbSlot.classList.remove('is-error');
        fbSlot.hidden = true;
      }
    };
    syncLibFeedback();
    container.append(fbSlot);

    const sourceList = libMode === 'saved' ? saved : history;

    // 2. 筛选栏：舞台 / 流派 / 偶像
    const filterBar = el('div', '', 'lib-filters');
    const stageMap = new Map(sourceList.map((h) => [String(h.stageKey || ''), h.stageShort || h.stageTitle || '未知舞台']));
    const stageSel = el('select');
    stageSel.setAttribute('aria-label', '按舞台筛选');
    stageSel.add(new Option(`全部舞台 (${sourceList.length})`, 'all'));
    for (const [k, lb] of stageMap.entries()) {
      if (k) stageSel.add(new Option(lb, k));
    }
    if (!stageMap.has(libFilterStage)) libFilterStage = 'all';
    stageSel.value = libFilterStage;
    stageSel.onchange = () => { libFilterStage = stageSel.value; rerender(); };

    const planSel = el('select');
    planSel.setAttribute('aria-label', '按流派筛选');
    planSel.add(new Option('全部流派', 'all'));
    for (const [k, lb] of [['sense', '感性'], ['logic', '理性'], ['anomaly', '非凡'], ['free', '不限']]) {
      planSel.add(new Option(lb, k));
    }
    planSel.value = libFilterPlan;
    planSel.onchange = () => { libFilterPlan = planSel.value; rerender(); };

    const idolIdsInList = [...new Set(sourceList.map((h) => Number(h.idolId) || 0).filter(Boolean))];
    const idolSel = el('select');
    idolSel.setAttribute('aria-label', '按偶像筛选');
    idolSel.add(new Option('全部偶像', 'all'));
    for (const iid of idolIdsInList) {
      const idol = idolById.get(iid);
      idolSel.add(new Option(idol?.name || `偶像 #${iid}`, String(iid)));
    }
    if (libFilterIdol !== 'all' && !idolIdsInList.includes(Number(libFilterIdol))) libFilterIdol = 'all';
    idolSel.value = libFilterIdol;
    idolSel.onchange = () => { libFilterIdol = idolSel.value; rerender(); };

    filterBar.append(stageSel, planSel, idolSel);
    container.append(filterBar);

    // 历史上限提醒条
    if (libMode === 'history' && history.length >= MAX_HISTORY) {
      container.append(el('div', `已达上限 ${MAX_HISTORY} 条 — 新模拟会替换最早记录，点击「收藏」可永久保留到已保存。`, 'lib-banner'));
    }

    const filtered = sourceList.filter((item) => {
      if (libFilterStage !== 'all' && String(item.stageKey || '') !== libFilterStage) return false;
      if (libFilterPlan !== 'all' && (item.plan || 'free') !== libFilterPlan) return false;
      if (libFilterIdol !== 'all' && String(item.idolId || '') !== libFilterIdol) return false;
      return true;
    });

    if (!filtered.length) {
      const emptyMsg = sourceList.length
        ? '当前筛选条件下没有匹配的卡组记录。'
        : libMode === 'saved'
          ? '还没有收藏的卡组。点击页面上方「收藏当前卡组」，或在「最近历史」中点「收藏」即可永久保存。'
          : '暂无模拟历史记录。运行一次模拟后会自动记录最近 20 套编成与分位分布。';
      container.append(el('p', emptyMsg, 'sub lib-empty'));
    } else {
      const scoredItems = filtered.filter((x) => x.max != null && Number.isFinite(Number(x.max)));
      const scaleMax = scoredItems.length ? niceCeiling(Math.max(10, ...scoredItems.map((x) => Number(x.max) || 0))) : 0;

      // 统一标尺刻度行（仅 4 个简洁刻度，窄屏零重叠）
      if (scaleMax > 0) {
        const axisRow = el('div', '', 'lib-axis-row');
        axisRow.append(el('span', '编成 / 舞台', 'sub'));
        const ticks = el('div', '', 'lib-axis-ticks tnum');
        for (const r of [0, 1 / 3, 2 / 3, 1]) {
          ticks.append(el('span', formatCompactScore(scaleMax * r)));
        }
        axisRow.append(ticks);
        container.append(axisRow);
      }

      const curMean = sim?.snapshot?.result?.mean ?? null;
      const listWrap = el('div', '', 'compare-list');

      for (const item of filtered) {
        const isExpanded = expandedDeckIds.has(item.id);
        const card = el('div', '', 'compare-item lib-card' + (isExpanded ? ' is-expanded' : ''));

        const mainRow = el('div', '', 'lib-card-main');

        // 左侧：展开按钮 + 偶像头像 + 名称/舞台/时间
        const left = el('div', '', 'lib-card-left');
        const expBtn = el('button', isExpanded ? '▾' : '▸', 'secondary lib-expand-btn');
        expBtn.type = 'button';
        expBtn.title = isExpanded ? '收起卡组明细' : '展开卡组明细';
        expBtn.setAttribute('aria-expanded', String(isExpanded));
        expBtn.onclick = () => {
          if (expandedDeckIds.has(item.id)) expandedDeckIds.delete(item.id);
          else expandedDeckIds.add(item.id);
          rerender();
        };

        const avatarWrap = el('div', '', 'lib-avatar');
        const pKey = ['sense', 'logic', 'anomaly'].includes(item.plan) ? item.plan : 'free';
        avatarWrap.append(el('span', (PLAN_LABELS[pKey] || '卡').slice(0, 1), `lib-avatar-fallback plan-${pKey}`));
        if (item.idolId) {
          avatarWrap.append(iconImg('idol', item.idolId));
        }

        const metaCol = el('div', '', 'lib-meta-col');
        const titleText = item.name || formatRelativeTime(item) || item.stageTitle;
        const delta = curMean != null && item.mean != null ? item.mean - curMean : null;
        const deltaStr = delta == null ? '' : delta === 0 ? '基准' : delta > 0 ? `+${numFmt.format(delta)}` : numFmt.format(delta);
        const subParts = [
          item.stageShort || item.stageTitle,
          item.mean != null ? `均 ${formatCompactScore(item.mean)}` : '未跑分',
          item.beans ? `${item.beans}豆` : '无豆',
        ];
        if (deltaStr) subParts.push(deltaStr);

        if (editingDeckId === item.id) {
          const renForm = el('form', '', 'lib-rename-form');
          const inp = el('input');
          inp.type = 'text';
          inp.setAttribute('aria-label', '卡组备注名');
          inp.value = item.name || '';
          inp.placeholder = '输入卡组备注名';
          const okBtn = el('button', '保存', 'mini-btn');
          okBtn.type = 'submit';
          const cancelBtn = el('button', '取消', 'secondary mini-btn');
          cancelBtn.type = 'button';
          cancelBtn.onclick = () => { editingDeckId = null; rerender(); };
          renForm.append(inp, okBtn, cancelBtn);
          renForm.onsubmit = (e) => {
            e.preventDefault();
            const nextName = inp.value.trim();
            const updater = (arr) => arr.map((x) => (x.id === item.id ? { ...x, name: nextName } : x));
            if (libMode === 'saved') writeSaved(updater(readSaved()));
            else writeHist(updater(readHist()));
            editingDeckId = null;
            rerender();
          };
          metaCol.append(renForm);
        } else {
          const titleRow = el('div', '', 'lib-title-row');
          titleRow.append(el('strong', titleText, 'lib-title'));
          if (item.name && item.savedAtMs) {
            titleRow.append(el('span', formatRelativeTime(item), 'sub lib-time'));
          }
          metaCol.append(titleRow, el('span', subParts.join(' · '), 'sub lib-sub tnum'));
        }

        left.append(expBtn, avatarWrap, metaCol);

        // 右侧：统一标尺箱线图
        const plotWrap = el('div', '', 'lib-card-plot');
        plotWrap.append(buildInlineBoxSvg(item, scaleMax));

        mainRow.append(left, plotWrap);
        card.append(mainRow);

        // 操作栏
        const ops = el('div', '', 'lib-card-ops');
        const loadBtn = el('button', '载入编成', 'secondary mini-btn');
        loadBtn.type = 'button';
        loadBtn.onclick = () => {
          onLoadHistoryItem?.(item);
          onAfterLoad?.(item);
        };

        const renBtn = el('button', '重命名', 'secondary mini-btn');
        renBtn.type = 'button';
        renBtn.onclick = () => { editingDeckId = item.id; rerender(); };

        ops.append(loadBtn);
        if (libMode === 'history') {
          const alreadySaved = saved.some((s) => s.sourceId === item.id || s.id === item.id);
          const favBtn = el('button', alreadySaved ? '已收藏 ★' : '收藏保存', 'secondary mini-btn' + (alreadySaved ? ' is-fav' : ''));
          favBtn.type = 'button';
          favBtn.disabled = alreadySaved;
          favBtn.onclick = () => {
            const existing = readSaved();
            if (existing.length >= MAX_SAVED) {
              libFeedback = { text: `已保存卡组已达上限（${MAX_SAVED} 套），请先删除不需要的卡组后再收藏。`, isError: true };
              showArenaToast(libFeedback.text, { tone: 'warn' });
              rerender();
              return;
            }
            const copy = {
              ...safeClone(item),
              id: 'sv-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
              sourceId: item.id,
              savedAtMs: Date.now(),
            };
            const ok = writeSaved([copy, ...existing]);
            libFeedback = ok
              ? { text: '已永久收藏到「已保存」列表。', isError: false }
              : { text: '收藏失败：浏览器本地存储空间已满，请先清理部分旧卡组。', isError: true };
            showArenaToast(libFeedback.text, { tone: ok ? 'info' : 'error' });
            rerender();
          };
          ops.append(favBtn);
        }
        ops.append(renBtn);

        const delBtn = el('button', '删除', 'danger-btn mini-btn');
        delBtn.type = 'button';
        delBtn.onclick = () => {
          if (libMode === 'saved') writeSaved(readSaved().filter((x) => x.id !== item.id));
          else writeHist(readHist().filter((x) => x.id !== item.id));
          expandedDeckIds.delete(item.id);
          rerender();
        };
        ops.append(delBtn);
        card.append(ops);

        if (isExpanded) {
          card.append(renderDeckDetails(item));
        }

        listWrap.append(card);
      }
      container.append(listWrap);
    }

    // 3. 备份导入导出（仅在卡组库弹窗中提供，防止清缓存丢失收藏）
    if (showBackup) {
      const backupDet = el('details', '', 'subtool-box lib-backup');
      backupDet.append(el('summary', '备份与恢复（导出/导入已保存卡组 JSON）'));
      const backupBody = el('div', '', 'lib-backup-body');
      const area = el('textarea');
      area.rows = 3;
      area.setAttribute('aria-label', '卡组备份 JSON 数据');
      area.placeholder = '点击「生成备份」导出 JSON，或粘贴之前导出的 JSON 后点击「合并导入」';
      const msg = el('p', '', 'sub');
      const btnRow = el('div', '', 'filter-group');

      const expBtn = el('button', '生成备份文本', 'secondary mini-btn');
      expBtn.type = 'button';
      expBtn.onclick = async () => {
        const list = readSaved();
        const data = JSON.stringify(list);
        area.value = data;
        try {
          await navigator.clipboard.writeText(data);
          msg.textContent = `已导出 ${list.length} 套已保存卡组并复制到剪贴板。`;
          showArenaToast(msg.textContent);
        } catch {
          msg.textContent = `已生成 ${list.length} 套卡组备份，请全选复制保存。`;
          showArenaToast(msg.textContent, { tone: 'warn' });
        }
      };

      const impBtn = el('button', '合并导入', 'secondary mini-btn');
      impBtn.type = 'button';
      impBtn.onclick = () => {
        try {
          const parsed = JSON.parse(area.value.trim());
          if (!Array.isArray(parsed)) throw new Error('格式应为数组');
          const existing = readSaved();
          const existIds = new Set(existing.map((x) => x.id));
          const candidates = [];
          let skippedInvalid = 0;
          let skippedDup = 0;
          for (const raw of parsed) {
            const clean = sanitizeDeckEntry(raw, 'sv', sanitizeOpts);
            if (!clean) { skippedInvalid++; continue; }
            if (existIds.has(clean.id)) { skippedDup++; continue; }
            existIds.add(clean.id);
            candidates.push(clean);
          }
          if (!candidates.length) {
            throw new Error(skippedDup ? `全部 ${skippedDup} 套卡组均已在收藏中` : '未找到有效卡组条目');
          }
          const remain = Math.max(0, MAX_SAVED - existing.length);
          if (remain === 0) {
            throw new Error(`已保存列表已满（上限 ${MAX_SAVED} 套），未覆盖原有收藏，请先删除部分后再导入`);
          }
          const toAdd = candidates.slice(0, remain);
          const dropped = candidates.length - toAdd.length;
          const merged = [...toAdd, ...existing];
          if (!writeSaved(merged)) {
            throw new Error('浏览器本地存储空间不足，未能写入导入数据');
          }
          libMode = 'saved';
          const parts = [`成功导入 ${toAdd.length} 套卡组`];
          if (skippedDup) parts.push(`跳过重复 ${skippedDup} 套`);
          if (skippedInvalid) parts.push(`忽略无效 ${skippedInvalid} 项`);
          if (dropped) parts.push(`因上限 ${MAX_SAVED} 套未导入 ${dropped} 套（保留了原有收藏）`);
          libFeedback = { text: parts.join(' · ') + '。', isError: false };
          showArenaToast(libFeedback.text);
          rerender();
        } catch (err) {
          libFeedback = { text: '导入失败：' + (err?.message || 'JSON 格式无效'), isError: true };
          msg.textContent = libFeedback.text;
          showArenaToast(libFeedback.text, { tone: 'error' });
          syncLibFeedback();
        }
      };

      btnRow.append(expBtn, impBtn);
      backupBody.append(area, btnRow, msg);
      backupDet.append(backupBody);
      container.append(backupDet);
    }
  }

  function renderDetailTabs(sim) {
    const tabBar = document.getElementById('detailTabs');
    const panel = document.getElementById('detailPanel');
    tabBar.replaceChildren(...[['logs', '单局记录'], ['stats', '卡牌统计'], ['compare', '历史比较']].map(([k, lb]) => {
      const btn = el('button', lb, 'filter-chip' + (activeTab === k ? ' active' : ''));
      btn.type = 'button';
      btn.onclick = () => { activeTab = k; renderDetailTabs(sim); };
      return btn;
    }));
    panel.replaceChildren();
    if (activeTab === 'logs') renderLogsTab(panel, sim);
    else if (activeTab === 'stats') renderStatsTab(panel, sim);
    else renderDeckLibrary(panel, { sim, showBackup: false });
  }

  function renderAutoResult(sim) {
    if (currentSim !== sim) curveSimToken = null;
    currentSim = sim;
    const { snapshot } = sim;
    const { result, loadout: cfg } = snapshot;
    const totalBeans = (cfg.customizationGroups || []).flat().reduce((sum, c) => sum + beanCountOf(c), 0);

    document.getElementById('empty').hidden = true;
    document.getElementById('manualPanel').hidden = true;
    document.getElementById('result').hidden = false;
    document.getElementById('shareBox').hidden = true;
    document.getElementById('shareFeedback').textContent = '';

    document.getElementById('runLabel').textContent = numFmt.format(result.runs) + ' 次';
    document.getElementById('minScore').textContent = numFmt.format(result.min);
    document.getElementById('mean').textContent = numFmt.format(result.mean);
    document.getElementById('median').textContent = numFmt.format(result.median);
    document.getElementById('maxScore').textContent = numFmt.format(result.max);
    document.getElementById('version').textContent = `${formatStageTitle(sim.stageObj || snapshot.stage)} · ${totalBeans ? '带豆 ' + totalBeans + ' 颗' : '无豆'} · 引擎 ${result.revision}`;

    document.getElementById('csvBtn').disabled = !sim.scores?.length;
    document.getElementById('optimizeBtn').disabled = !sim.scoreStats || !sim.config;
    document.getElementById('optimizeHint').textContent = '';

    renderChartArea(sim);
    renderDetailTabs(sim);
  }

  function buildHistoryEntryFromSim(sim, idPrefix = 'h') {
    const { snapshot, stageObj, fullLoadout, linkLoadouts, config, scores } = sim;
    const totalBeans = (fullLoadout.customizationGroups || []).flat().reduce((sum, c) => sum + beanCountOf(c), 0);
    const q = computeQuantiles(scores, snapshot.result);
    const nowMs = Date.now();
    return {
      id: `${idPrefix}-${nowMs}-${Math.random().toString(16).slice(2, 6)}`,
      name: '',
      stageKey: String(stageObj?.id ?? snapshot.loadout.stageId),
      stageTitle: formatStageTitle(stageObj || snapshot.stage),
      stageShort: formatStageShort(stageObj || snapshot.stage),
      plan: config?.idol?.plan || stageObj?.plan || 'free',
      idolId: sim.idolId || config?.idol?.idolId || 0,
      mean: q.mean,
      median: q.median,
      min: q.min,
      max: q.max,
      q1: q.q1,
      q3: q.q3,
      runs: snapshot.result.runs,
      beans: totalBeans,
      savedAtMs: nowMs,
      savedAt: new Date(nowMs).toLocaleTimeString('zh-CN', { hour12: false }),
      loadout: safeClone(fullLoadout),
      linkLoadouts: linkLoadouts ? safeClone(linkLoadouts) : null,
    };
  }

  function recordToHistory(sim) {
    const entry = buildHistoryEntryFromSim(sim, 'h');
    const next = [entry, ...readHist()].slice(0, MAX_HISTORY);
    writeHist(next);
    onLibraryChanged?.(next.length, readSaved().length);
  }

  function saveCurrentDeck({ stageObj, fullLoadout, linkLoadouts, config, latestSim, name = '' }) {
    const existing = readSaved();
    if (existing.length >= MAX_SAVED) {
      return { ok: false, error: `已保存卡组已达上限（${MAX_SAVED} 套），请先在「历史 / 卡组库」中删除不需要的条目。` };
    }
    const useSim = latestSim && String(latestSim.stageObj?.id) === String(stageObj?.id)
      && JSON.stringify(latestSim.fullLoadout) === JSON.stringify(fullLoadout)
      && JSON.stringify(latestSim.linkLoadouts || null) === JSON.stringify(linkLoadouts || null);
    let entry;
    if (useSim) {
      entry = buildHistoryEntryFromSim(latestSim, 'sv');
    } else {
      const nowMs = Date.now();
      const totalBeans = (fullLoadout.customizationGroups || []).flat().reduce((sum, c) => sum + beanCountOf(c), 0);
      entry = {
        id: `sv-${nowMs}-${Math.random().toString(16).slice(2, 6)}`,
        name: '',
        stageKey: String(stageObj?.id ?? fullLoadout.stageId),
        stageTitle: formatStageTitle(stageObj),
        stageShort: formatStageShort(stageObj),
        plan: config?.idol?.plan || stageObj?.plan || 'free',
        idolId: config?.idol?.idolId || 0,
        mean: null,
        median: null,
        min: null,
        max: null,
        q1: null,
        q3: null,
        runs: 0,
        beans: totalBeans,
        savedAtMs: nowMs,
        savedAt: new Date(nowMs).toLocaleTimeString('zh-CN', { hour12: false }),
        loadout: safeClone(fullLoadout),
        linkLoadouts: linkLoadouts ? safeClone(linkLoadouts) : null,
      };
    }
    if (name) entry.name = name;
    const next = [entry, ...existing];
    if (!writeSaved(next)) {
      return { ok: false, error: '保存失败：浏览器本地存储空间不足，请先清理部分旧卡组。' };
    }
    libMode = 'saved';
    libFeedback = null;
    onLibraryChanged?.(readHist().length, next.length);
    return { ok: true, entry };
  }

  function exportCsv() {
    if (!currentSim?.scores?.length) return;
    const blob = new Blob([currentSim.scores.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gkms-arena-scores.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function runOptimizeParams() {
    if (!currentSim?.scoreStats || !currentSim?.config) return;
    const hint = document.getElementById('optimizeHint');
    const opt = findOptimalParams({
      scoreStats: currentSim.scoreStats,
      config: currentSim.config,
      enterPercents: Boolean(currentSim.fullLoadout?.enterPercents),
    });
    if (!opt) {
      hint.textContent = '当前编成无法自动优化三维分配。';
      return;
    }
    const { vocal, dance, visual } = opt.params;
    const cur = currentSim.config.idol.params;
    if (vocal === cur.vocal && dance === cur.dance && visual === cur.visual) {
      hint.textContent = '当前 Vo / Da / Vi 分配已是最优！';
      return;
    }
    const gain = Math.max(0, Math.round((opt.optimalScore - opt.baseScore) / currentSim.scoreStats.numRuns));
    onApplyOptimizedParams?.([vocal, dance, visual]);
    hint.textContent = `已应用最优三维（Vo ${vocal} / Da ${dance} / Vi ${visual}），预计均分 +${numFmt.format(gain)}，请重新模拟确认。`;
  }

  async function drawSnapshotCanvas(snapshot, idolId) {
    const dl = document.getElementById('download');
    if (dl) {
      dl.removeAttribute('href');
      dl.setAttribute('aria-disabled', 'true');
      dl.setAttribute('tabindex', '-1');
      dl.title = '正在生成图片…';
    }
    const canvas = document.getElementById('resultImage');
    const ctx = canvas.getContext('2d');
    const { result, loadout: cfg } = snapshot;
    const totalBeans = (cfg.customizationGroups || []).flat().reduce((sum, c) => sum + beanCountOf(c), 0);
    const background = ctx.createLinearGradient(0, 0, 960, canvas.height);
    background.addColorStop(0, '#22334d');
    background.addColorStop(1, '#121924');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    function write(content, x, y, size, color = '#edf4fd', width = 868) {
      ctx.font = '600 ' + size + 'px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(content, x, y, width);
    }
    write('GKMS BOX  /  竞技场模拟', 46, 52, 32);
    const stageHeading = snapshot.stageTitle || `第 ${snapshot.stage.season} 赛季 · 第 ${snapshot.stage.stage} 舞台`;
    write(`${stageHeading}  ·  ${numFmt.format(result.runs)} 次  ·  ${totalBeans ? '带豆 ' + totalBeans + ' 颗' : '无豆'}`, 46, 90, 21, '#a9c3e6');
    write('平均分  ' + numFmt.format(result.mean), 46, 148, 38);
    write('中位数  ' + numFmt.format(result.median), 490, 148, 38);
    const highest = Math.max(1, ...result.bins);
    result.bins.forEach((value, i) => {
      const height = value / highest * 102;
      ctx.fillStyle = '#8fc8f4';
      ctx.fillRect(46 + 73 * i, 276 - height, 63, height);
    });
    write('最低 ' + numFmt.format(result.min) + '  ·  最高 ' + numFmt.format(result.max), 46, 302, 18, '#a9c3e6');
    const [vo, da, vi, stamina] = cfg.params;
    const modeInfo = snapshot.enterPercents ? '直接倍率模式' : `支援 +${Math.round(cfg.supportBonus * 1000) / 10}%`;
    write(`Vo ${vo}   Da ${da}   Vi ${vi}   体力 ${stamina}   ${modeInfo}`, 46, 336, 19);

    const groups = [cfg.pItemIds, ...cfg.skillCardIdGroups];
    const groupTitles = ['P 道具', '主回忆', '副回忆'];
    await Promise.all(groups.flatMap((group, i) => {
      const y = 368 + i * 118;
      write(groupTitles[i] || `回忆 ${i}`, 46, y, 16, '#a9c3e6');
      const colStep = group.length > 5 ? 146 : 175;
      const textW = colStep - 12;
      return group.map(async (id, index) => {
        if (!id) return;
        const x = 46 + colStep * index;
        const icon = await loadCanvasIcon(i === 0 ? 'pItem' : 'skillCard', id, idolId);
        if (icon) {
          try { ctx.drawImage(icon, x, y + 8, 52, 52); } catch {}
        }
        write(snapshot.names[i]?.[index] || String(id), x, y + 78, 14, '#edf4fd', textW);
        if (i > 0) {
          const beans = beanCountOf(cfg.customizationGroups?.[i - 1]?.[index]);
          if (beans > 0) write(`${beanDots(beans)} ${beans}豆`, x, y + 96, 12, '#fbbf24', textW);
        }
      });
    }));
    write('网页模拟结果 · 引擎来源 Gakumas Tools (BSD-3) · ' + result.revision, 46, 744, 16, '#a9c3e6');
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.startsWith('data:image/')) {
        if (dl) {
          dl.href = dataUrl;
          dl.removeAttribute('aria-disabled');
          dl.removeAttribute('tabindex');
          dl.removeAttribute('title');
        }
      } else {
        throw new Error('Canvas 导出结果无效');
      }
    } catch {
      if (dl) {
        dl.removeAttribute('href');
        dl.setAttribute('aria-disabled', 'true');
        dl.setAttribute('tabindex', '-1');
        dl.title = 'PNG 下载链接生成失败（可能受跨域图标限制），请右键画布或截屏保存';
      }
      showArenaToast('结果图 PNG 下载链接生成失败（可能受跨域图标限制），请右键画布或截屏保存。', {
        tone: 'warn',
        duration: 4200,
      });
    }
  }

  // ---------------- 手动推演界面渲染 ----------------
  function renderManualView({ logs, decision, suggestion, idolId, finished, onChoose, onOpenSetHand, onOpenSetValues }) {
    document.getElementById('empty').hidden = true;
    document.getElementById('result').hidden = true;
    const host = document.getElementById('manualPanel');
    host.hidden = false;
    host.replaceChildren();
    document.getElementById('runLabel').textContent = finished ? '手动完成' : '手动推演中';

    if (decision && decision.type === 'CARD_SELECTION') {
      const st = decision.state;
      const statusBox = el('div', '', 'manual-status');
      const plan = decision.plan || 'sense';
      const stats = [
        ['剩余回合', st[S.turnsRemaining]],
        ['出牌数', st[S.cardUsesRemaining]],
        ['分数', numFmt.format(Math.round(st[S.score] || 0))],
        ['体力', `${st[S.stamina]}/${decision.maxStamina}`],
        ['元气', st[S.genki] || 0],
      ];
      if (plan === 'sense') {
        stats.push(['好调', st[S.goodConditionTurns] || 0], ['绝好调', st[S.perfectConditionTurns] || 0], ['集中', st[S.concentration] || 0]);
      } else if (plan === 'logic') {
        stats.push(['好印象', st[S.goodImpressionTurns] || 0], ['干劲', st[S.motivation] || 0]);
      } else if (plan === 'anomaly') {
        stats.push(['指针', STANCE_ZH[st[S.stance]] || '无'], ['全力值', st[S.fullPowerCharge] || 0], ['热意', st[S.enthusiasm] || 0]);
      }
      for (const [k, v] of stats) {
        const pill = el('div', '', 'manual-stat');
        pill.append(el('span', k), el('strong', String(v)));
        statusBox.append(pill);
      }
      host.append(statusBox);

      const expByCard = new Map();
      let bestCard = undefined;
      if (suggestion?.plays) {
        for (const p of suggestion.plays) expByCard.set(p.card, p.mean);
        if (suggestion.best && Number.isFinite(Number(suggestion.best.mean))) {
          bestCard = suggestion.best.card;
          const bestLabel = bestCard == null ? '跳过回合' : cardNameById(st[S.cardMap][bestCard]?.id, st[S.cardMap][bestCard]?.level);
          host.append(el('p', `AI 推荐：${bestLabel}（预期终局 ${numFmt.format(Math.round(suggestion.best.mean))} 分）`, 'manual-recommend'));
        }
      }

      const handGrid = el('div', '', 'manual-hand-grid');
      const cardMap = st[S.cardMap];
      for (const cardIdx of decision.handCards) {
        const entry = cardMap[cardIdx];
        const card = entry ? SkillCards.getById(entry.id) : null;
        const usable = decision.usableCards.includes(cardIdx);
        const isBest = bestCard === cardIdx;
        const btn = el('button', '', 'manual-card-btn' + (isBest ? ' recommended' : ''));
        btn.type = 'button';
        btn.disabled = !usable;
        if (card) btn.append(iconImg('skillCard', card.id, idolId));
        btn.append(el('span', card ? cardNameById(entry.id, entry.level) : `#${cardIdx}`, 'slot-name'));
        if (!usable) btn.append(el('small', '无法使用'));
        else if (expByCard.has(cardIdx)) btn.append(el('small', `预期 ${numFmt.format(Math.round(expByCard.get(cardIdx)))}`));
        btn.onclick = () => onChoose(cardIdx);
        handGrid.append(btn);
      }
      host.append(handGrid);

      if (decision.pDrinks?.length) {
        const drinkRow = el('div', '', 'filter-group');
        decision.pDrinks.forEach((drink, idx) => {
          if (!drink) return;
          const btn = el('button', `饮用 ${drink.name}`, 'secondary mini-btn');
          btn.type = 'button';
          btn.onclick = () => onChoose({ pDrink: idx });
          drinkRow.append(btn);
        });
        host.append(drinkRow);
      }

      const tools = el('div', '', 'manual-tools');
      const skipMean = expByCard.has(null) ? `（预期 ${numFmt.format(Math.round(expByCard.get(null)))}）` : '';
      const skipBtn = el('button', '跳过本回合' + skipMean, 'secondary' + (bestCard === null ? ' recommended' : ''));
      skipBtn.type = 'button';
      skipBtn.onclick = () => onChoose(null);
      const setHandBtn = el('button', '设为游戏中手牌', 'secondary');
      setHandBtn.type = 'button';
      setHandBtn.onclick = () => onOpenSetHand(st);
      const setValBtn = el('button', '设为游戏中数值', 'secondary');
      setValBtn.type = 'button';
      setValBtn.onclick = () => onOpenSetValues(st, plan, decision.maxStamina);
      tools.append(skipBtn, setHandBtn, setValBtn);
      host.append(tools);
    }

    const structured = structureLogs(logs || []);
    if (structured?.length) {
      host.append(el('h3', '本局出牌记录', 'manual-log-head'));
      const wrap = el('div', '', 'logs-turns');
      for (const block of structured.toReversed()) {
        if (block.logType === 'turn') {
          const det = el('details', '', 'turn-block');
          det.open = true;
          const turnType = TURN_TYPE_ZH[block.data?.type] || block.data?.type || '';
          det.append(el('summary', `第 ${block.data?.num || '?'} 回合 · ${turnType}`), renderLogEntries(block.childLogs, idolId));
          wrap.append(det);
        }
      }
      host.append(wrap);
    }
  }

  if (typeof document !== 'undefined') {
    const csvBtn = document.getElementById('csvBtn');
    if (csvBtn) csvBtn.onclick = exportCsv;
    const optBtn = document.getElementById('optimizeBtn');
    if (optBtn) optBtn.onclick = runOptimizeParams;
  }

  return {
    renderAutoResult,
    recordToHistory,
    saveCurrentDeck,
    renderDeckLibrary,
    drawSnapshotCanvas,
    renderManualView,
    getLibraryCounts: () => ({ history: readHist().length, saved: readSaved().length }),
    refreshCompare: () => currentSim && renderDetailTabs(currentSim),
  };
}
