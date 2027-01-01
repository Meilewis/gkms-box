import * as Core from './core.bundle.js?v=20261229-v26';
import { previewStages, stageEnvironments } from './stage-environments.js?v=20261229-v26';
import {
  ASSET_VER,
  INDICATION_ZH,
  PLAN_LABELS,
  PLAN_BADGE_LABELS,
  TURN_TYPE_ZH,
  el,
  beanCountOf,
  beanDots,
  custSummaryText,
  formatStageShort,
  formatStageTitle,
  iconImg,
  normalizeCustObject,
  pctFmt,
  showArenaToast,
} from './arena-i18n.js?v=20261229-v26';
import { createModals } from './arena-modals.js?v=20261229-v26';
import { createResultsView, sanitizeCustomStage } from './arena-results.js?v=20261229-v26';

const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const {
  Customizations,
  IdolConfig,
  IdolStageConfig,
  PDrinks,
  PIdols,
  PItems,
  SkillCards,
  StageConfig,
  StageEngine,
  StagePlayer,
  Stages,
  STRATEGIES,
  COST_RANGES,
  HIDDEN_CARD_IDS,
  HIDDEN_ITEM_IDS,
  HIDDEN_P_IDOL_IDS,
  PREVIEW_CARD_IDS,
  PREVIEW_ITEM_IDS,
  calculateSkillCardCost,
  deserializeEffectSequence,
  fixCustomizationGroups,
  getDefaultParams,
  getIndications,
  getStage,
  loadoutFromSearchParams,
  loadoutsFromSearchParams,
  produceExamIdOf,
  serializeEffectSequence,
  synchronizeLinkLoadouts,
  getSimulatorUrl,
} = Core;

function safeClone(val) {
  if (val == null || typeof val !== 'object') return val;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(val); } catch {}
  }
  return JSON.parse(JSON.stringify(val));
}

function clampSupportBonus(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0.1;
  const clamped = Math.max(0, Math.min(2, n));
  return Math.round(clamped * 1000) / 1000 || 0;
}

export function isValidCustomStageObj(cs) {
  if (!cs || typeof cs !== 'object') return false;
  const tc = cs.turnCounts;
  const cr = cs.criteria;
  const ft = cs.firstTurns;
  if (!tc || typeof tc !== 'object' || !cr || typeof cr !== 'object' || !ft || typeof ft !== 'object') return false;
  const totalTurns = (Number(tc.vocal) || 0) + (Number(tc.dance) || 0) + (Number(tc.visual) || 0);
  const totalCrit = (Number(cr.vocal) || 0) + (Number(cr.dance) || 0) + (Number(cr.visual) || 0);
  const totalFirst = (Number(ft.vocal) || 0) + (Number(ft.dance) || 0) + (Number(ft.visual) || 0);
  return totalTurns > 0 && totalCrit > 0 && totalFirst > 0;
}

/**
 * 舞台切换时双向同步 enterPercents：
 * - 非 contest（活动/Link/培育考试等）强制使用 % 直接倍率（true）；
 * - 切回 contest 标准竞技场（如 S58）时自动复位为 # 属性数值模式（false）。
 */
export function syncEnterPercentsForStage(stage) {
  return Boolean(stage && stage.type !== 'contest');
}

function encodeUtf8Base64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa === 'function'
    ? btoa(bin)
    : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeUtf8Base64Url(b64url) {
  const norm = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  if (typeof atob === 'function') {
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(pad, 'base64').toString('utf8');
}

export function encodeCustomStageParam(cs, serializeFn = serializeEffectSequence) {
  if (!cs || typeof cs !== 'object') return '';
  let effStr = '';
  if (typeof cs.effects === 'string') {
    effStr = cs.effects.trim();
  } else if (Array.isArray(cs.effects) && cs.effects.length && typeof serializeFn === 'function') {
    try { effStr = serializeFn(cs.effects) || ''; } catch { effStr = ''; }
  }
  const compact = {
    t: cs.type || 'contest',
    p: cs.plan || 'free',
    s: Number(cs.season) || 58,
    tc: [Number(cs.turnCounts?.vocal) || 0, Number(cs.turnCounts?.dance) || 0, Number(cs.turnCounts?.visual) || 0],
    ft: [Number(cs.firstTurns?.vocal) || 0, Number(cs.firstTurns?.dance) || 0, Number(cs.firstTurns?.visual) || 0],
    cr: [Number(cs.criteria?.vocal) || 0, Number(cs.criteria?.dance) || 0, Number(cs.criteria?.visual) || 0],
  };
  if (Array.isArray(cs.linkTurnCounts) && cs.linkTurnCounts.length) {
    compact.lt = cs.linkTurnCounts.map((n) => Number(n) || 0).filter((n) => n > 0);
  }
  if (effStr) compact.ef = effStr;
  return encodeUtf8Base64Url(JSON.stringify(compact));
}

export function decodeCustomStageParam(encoded, deserializeFn = deserializeEffectSequence) {
  if (!encoded || typeof encoded !== 'string' || encoded.length > 8192) return null;
  try {
    const raw = JSON.parse(decodeUtf8Base64Url(encoded.trim()));
    if (!raw || typeof raw !== 'object') return null;
    const expanded = raw.turnCounts
      ? raw
      : {
          id: 'custom',
          type: raw.t,
          plan: raw.p,
          season: raw.s,
          turnCounts: Array.isArray(raw.tc) ? { vocal: raw.tc[0], dance: raw.tc[1], visual: raw.tc[2] } : undefined,
          firstTurns: Array.isArray(raw.ft) ? { vocal: raw.ft[0], dance: raw.ft[1], visual: raw.ft[2] } : undefined,
          criteria: Array.isArray(raw.cr) ? { vocal: raw.cr[0], dance: raw.cr[1], visual: raw.cr[2] } : undefined,
          linkTurnCounts: raw.lt,
          effects: raw.ef || '',
        };
    const clean = sanitizeCustomStage(expanded, { deserializeEffectSequence: deserializeFn });
    return isValidCustomStageObj(clean) ? clean : null;
  } catch {
    return null;
  }
}

function findAnchorStageIdByType(type, fallbackStageId, stagesApi) {
  if (type === 'linkContest') {
    const linkSt = stagesApi?.getAll?.().find((s) => s.type === 'linkContest');
    if (linkSt) return linkSt.id;
  }
  return fallbackStageId;
}

/**
 * 安全构建编成分享 URL（彻底防御 getSimulatorUrl 返回 null，并原生支持自定义舞台 URL 参数序列化）。
 */
export function buildSimulatorShareUrl({
  loadout,
  linkLoadouts: linkLds = [],
  origin = '',
  pathname = '/arena/',
  previewStage: pvStage = null,
  defaultStageId: fallbackStageId = 223,
  Core: coreRef = Core,
}) {
  if (pvStage) {
    return { url: null, reason: '当前为下一期预览舞台，请先切换到正式舞台或自定义舞台后再复制编成链接。' };
  }
  if (!loadout || typeof loadout !== 'object') {
    return { url: null, reason: '当前编成无效，无法生成分享链接。' };
  }

  if (loadout.stageId === 'custom') {
    const cleanCs = sanitizeCustomStage(loadout.customStage, {
      deserializeEffectSequence: coreRef.deserializeEffectSequence,
    });
    if (!isValidCustomStageObj(cleanCs)) {
      return { url: null, reason: '当前自定义舞台配置不完整，请先应用有效的自定义舞台。' };
    }
    const anchorId = findAnchorStageIdByType(cleanCs.type, fallbackStageId, coreRef.Stages);
    const proxyLd = { ...loadout, stageId: anchorId, customStage: {} };
    const proxyLinks = (linkLds || []).map((item) => ({ ...item, stageId: anchorId, customStage: {} }));
    const rel = coreRef.getSimulatorUrl(proxyLd, proxyLinks);
    if (typeof rel !== 'string' || !rel) {
      return { url: null, reason: '当前自定义舞台暂不支持生成编成链接。' };
    }
    const qIdx = rel.indexOf('?');
    const sp = new URLSearchParams(qIdx >= 0 ? rel.slice(qIdx + 1) : '');
    sp.set('stage', 'custom');
    sp.set('custom_stage', encodeCustomStageParam(cleanCs, coreRef.serializeEffectSequence));
    return { url: `${origin}${pathname}?${sp.toString()}`, reason: null };
  }

  const rel = coreRef.getSimulatorUrl(loadout, linkLds || []);
  if (typeof rel !== 'string' || !rel) {
    return { url: null, reason: '当前舞台暂不支持生成编成链接。' };
  }
  const qs = rel.includes('?') ? rel.slice(rel.indexOf('?')) : '';
  return { url: `${origin}${pathname}${qs}`, reason: null };
}

/**
 * 从页面 URL 查询串还原编成（支持自定义单阶段舞台、自定义 Link 多阶段舞台、普通 Link 舞台与常规舞台）。
 */
export function parseSimulatorUrlParams(urlParams, { defaultStageId: fallbackStageId = 223, Core: coreRef = Core } = {}) {
  if (!(urlParams instanceof URLSearchParams)) return null;
  const rawCsParam = urlParams.get('custom_stage');
  if (urlParams.get('stage') === 'custom' || rawCsParam) {
    const decodedCs = decodeCustomStageParam(rawCsParam, coreRef.deserializeEffectSequence);
    if (!decodedCs) return null;
    const anchorId = findAnchorStageIdByType(decodedCs.type, fallbackStageId, coreRef.Stages);
    const cloned = new URLSearchParams(urlParams.toString());
    cloned.set('stage', String(anchorId));
    cloned.delete('custom_stage');

    if (decodedCs.type === 'linkContest' && cloned.has('loadout') && typeof coreRef.loadoutsFromSearchParams === 'function') {
      const list = coreRef.loadoutsFromSearchParams(cloned);
      if (Array.isArray(list) && list.length) {
        return {
          kind: 'link',
          linkLoadouts: list.map((ld) => ({
            ...ld,
            stageId: 'custom',
            enterPercents: true,
            customStage: safeClone(decodedCs),
          })),
        };
      }
    }
    const single = coreRef.loadoutFromSearchParams(cloned);
    const fixedSingle = {
      ...single,
      stageId: 'custom',
      enterPercents: decodedCs.type !== 'contest' ? true : Boolean(single.enterPercents),
      customStage: safeClone(decodedCs),
    };
    if (decodedCs.type === 'linkContest') {
      const phaseCount = Math.max(1, decodedCs.linkTurnCounts?.length || 3);
      return {
        kind: 'link',
        linkLoadouts: coreRef.synchronizeLinkLoadouts([fixedSingle], fixedSingle, 0, phaseCount),
      };
    }
    return { kind: 'single', loadout: fixedSingle };
  }

  if (urlParams.has('loadout') && typeof coreRef.loadoutsFromSearchParams === 'function') {
    const parsedList = coreRef.loadoutsFromSearchParams(urlParams);
    if (Array.isArray(parsedList) && parsedList.length) {
      return { kind: 'link', linkLoadouts: parsedList };
    }
    return null;
  }

  if (urlParams.has('cards') || urlParams.has('stage') || urlParams.has('items')) {
    return { kind: 'single', loadout: coreRef.loadoutFromSearchParams(urlParams) };
  }

  return null;
}

/**
 * 短码快照舞台解析：
 * - 先按 loadout.stageId 查找舞台，同时严格核对 (type === 'contest', season, stage) 与 snapshot.stage 是否一致；
 * - 若 ID 不存在或赛季/舞台号不一致，自动按 (type === 'contest', season, stage) 回退匹配；
 * - 若属于本地尚未收录的全新赛季舞台，返回 matchedStage: null 及友好元信息，避免强行塞进旧默认舞台。
 */
export function resolveSnapshotContestStage(snapshot, allStages) {
  const stages = Array.isArray(allStages) ? allStages : [];
  const rawStageId = Number(snapshot?.loadout?.stageId);
  const expSeason = Number(snapshot?.stage?.season);
  const expStage = Number(snapshot?.stage?.stage);
  const hasExpectedMeta = Number.isFinite(expSeason) && expSeason > 0 && Number.isFinite(expStage) && expStage > 0;

  const byId = Number.isFinite(rawStageId) && rawStageId > 0
    ? stages.find((s) => Number(s.id) === rawStageId) || null
    : null;

  if (byId) {
    if (hasExpectedMeta) {
      if (byId.type === 'contest' && Number(byId.season) === expSeason && Number(byId.stage) === expStage) {
        return { matchedStage: byId, matchedBy: 'id', missingSeason: false };
      }
    } else if (byId.type === 'contest') {
      return { matchedStage: byId, matchedBy: 'id', missingSeason: false };
    }
  }

  if (hasExpectedMeta) {
    const byMeta = stages.find(
      (s) => s.type === 'contest' && Number(s.season) === expSeason && Number(s.stage) === expStage
    ) || null;
    if (byMeta) {
      return { matchedStage: byMeta, matchedBy: 'season_stage', missingSeason: false };
    }
  }

  return {
    matchedStage: null,
    matchedBy: 'none',
    missingSeason: true,
    fallbackStageObj: {
      type: 'contest',
      season: hasExpectedMeta ? expSeason : (snapshot?.stage?.season ?? '?'),
      stage: hasExpectedMeta ? expStage : (snapshot?.stage?.stage ?? '?'),
    },
  };
}

/**
 * 构建适配任意舞台流派（sense / logic / anomaly / free）与舞台模式（含 Link 三阶段）的合法示例编成。
 */
export function buildExampleLoadoutsForStage(stage, coreRef = Core) {
  const targetPlan = ['sense', 'logic', 'anomaly'].includes(stage?.plan) ? stage.plan : 'anomaly';
  const hiddenCards = new Set([...(coreRef.HIDDEN_CARD_IDS || []), ...(coreRef.PREVIEW_CARD_IDS || [])]);
  const hiddenItems = new Set([...(coreRef.HIDDEN_ITEM_IDS || []), ...(coreRef.PREVIEW_ITEM_IDS || [])]);
  const hiddenPIdols = new Set(coreRef.HIDDEN_P_IDOL_IDS || []);

  const allCards = coreRef.SkillCards.getAll();
  const allItems = coreRef.PItems.getAll();
  const allPIdols = coreRef.PIdols.getAll().filter((p) => !p.preview && !hiddenPIdols.has(p.id));

  // 收集该流派拥有专属强化固有卡与舞台固有道具的 SSR P 偶像（优先已录体力模板的卡与不同角色，供 Link 三阶段分配）
  const hasStamFn = typeof coreRef.getMemoryStaminaBreakdown === 'function'
    ? (p) => Boolean(coreRef.getMemoryStaminaBreakdown({ pIdol: p }))
    : () => true;
  const candidatePIdols = allPIdols
    .filter((p) => p.plan === targetPlan && p.rarity === 'SSR')
    .sort((a, b) => {
      if (targetPlan === 'anomaly') {
        if (a.id === 137) return -1;
        if (b.id === 137) return 1;
      }
      const sa = hasStamFn(a) ? 1 : 0;
      const sb = hasStamFn(b) ? 1 : 0;
      if (sa !== sb) return sb - sa;
      return b.id - a.id;
    })
    .filter((p) => {
      const hasCard = allCards.some((c) => c.pIdolId === p.id && c.upgraded && !hiddenCards.has(c.id));
      const hasItem = allItems.some((it) => it.pIdolId === p.id && it.mode === 'stage' && !hiddenItems.has(it.id));
      return hasCard && hasItem;
    });

  const distinctIdolPIdols = [];
  const seenIdolIds = new Set();
  for (const p of candidatePIdols) {
    if (!seenIdolIds.has(p.idolId)) {
      seenIdolIds.add(p.idolId);
      distinctIdolPIdols.push(p);
    }
  }
  const pickedPool = distinctIdolPIdols.length ? distinctIdolPIdols : candidatePIdols;

  // 通用支援 P 道具池（同流派优先，排除固有道具，去重名称防止未强化/强化版重复）
  const supportItemCandidates = [
    ...allItems.filter((it) => !hiddenItems.has(it.id) && it.mode === 'stage' && !it.pIdolId && it.sourceType === 'support' && it.plan === targetPlan),
    ...allItems.filter((it) => !hiddenItems.has(it.id) && it.mode === 'stage' && !it.pIdolId && it.sourceType === 'support' && it.plan === 'free'),
  ];
  const uniqueSupItems = [];
  const seenItemBaseNames = new Set();
  for (const it of supportItemCandidates) {
    const baseName = String(it.name || '').replace(/\+$/, '');
    if (seenItemBaseNames.has(baseName)) continue;
    seenItemBaseNames.add(baseName);
    uniqueSupItems.push(it.id);
    if (uniqueSupItems.length >= 3) break;
  }

  // 通用强化技能卡池（严格排除 sourceType==='pIdol' 衍生物固有卡、基本卡、负面 trouble 卡及同卡重复）
  const isUsableGenericCard = (c) =>
    !hiddenCards.has(c.id) &&
    !c.pIdolId &&
    c.sourceType !== 'pIdol' &&
    c.sourceType !== 'default' &&
    c.upgraded &&
    c.type !== 'trouble';
  const cardCandidates = [
    ...allCards.filter((c) => isUsableGenericCard(c) && c.plan === targetPlan).reverse(),
    ...allCards.filter((c) => isUsableGenericCard(c) && c.plan === 'free').reverse(),
  ];
  const uniquePoolCardIds = [];
  const seenCardBaseNames = new Set();
  for (const c of cardCandidates) {
    const baseName = String(c.name || '').replace(/\+$/, '');
    if (seenCardBaseNames.has(baseName)) continue;
    seenCardBaseNames.add(baseName);
    uniquePoolCardIds.push(c.id);
    if (uniquePoolCardIds.length >= 16) break;
  }

  const defParams = typeof coreRef.getDefaultParams === 'function' && stage?.criteria
    ? coreRef.getDefaultParams(stage)
    : [2700, 2000, 800, 50];
  const usePercents = syncEnterPercentsForStage(stage);
  const targetStageId = stage?.id === 'custom' ? 'custom' : (stage?.id ?? 223);
  const isExam = Boolean(coreRef.produceExamIdOf?.(targetStageId));

  const buildOnePhase = (phaseIdx) => {
    const pIdol = pickedPool[phaseIdx % Math.max(1, pickedPool.length)] || null;
    const sigCard = pIdol
      ? allCards.find((c) => c.pIdolId === pIdol.id && c.upgraded && !hiddenCards.has(c.id))
      : null;
    const sigItem = pIdol
      ? (allItems.find((it) => it.pIdolId === pIdol.id && it.mode === 'stage' && it.upgraded && !hiddenItems.has(it.id))
        || allItems.find((it) => it.pIdolId === pIdol.id && it.mode === 'stage' && !hiddenItems.has(it.id)))
      : null;

    const pItems = [sigItem?.id || 0, ...uniqueSupItems.slice(0, 3)];
    while (pItems.length < 4) pItems.push(0);

    const row1 = [sigCard?.id || uniquePoolCardIds[0] || 0, ...uniquePoolCardIds.slice(1, 6)];
    const row2 = uniquePoolCardIds.slice(6, 12);
    const groups = [row1, row2].map((g) => Array.from({ length: 6 }, (_, i) => g[i] || 0));

    return {
      stageId: targetStageId,
      enterPercents: usePercents,
      customStage: targetStageId === 'custom'
        ? safeClone(stage)
        : isExam && Array.isArray(stage?.turnTypes)
          ? { turnTypes: [...stage.turnTypes] }
          : {},
      supportBonus: 0.1,
      params: [...defParams],
      pItemIds: pItems,
      pDrinkIds: [0, 0, 0],
      pDrinkTurns: [0, 0, 0],
      startStamina: null,
      skillCardIdGroups: groups,
      customizationGroups: [
        [{}, {}, {}, {}, {}, {}],
        [{}, {}, {}, {}, {}, {}],
      ],
    };
  };

  if (stage?.type === 'linkContest') {
    const phaseCount = Math.max(1, stage.linkTurnCounts?.length || 3);
    const phases = Array.from({ length: phaseCount }, (_, idx) => buildOnePhase(idx));
    return { loadout: phases[0], linkLoadouts: phases };
  }

  return { loadout: buildOnePhase(0), linkLoadouts: null };
}

/**
 * 培育/考试舞台模拟完成后的饮料回合说明：
 * 严格区分「全部预设固定回合」、「自动规划最优回合」与「混合预设+自动规划」，避免全手动饮料回合时误报“自动规划”。
 */
export function formatDrinkPlanNote(fullLoadout, plannedPDrinkTurns, PDrinksRef = PDrinks) {
  if (!Array.isArray(plannedPDrinkTurns) || !plannedPDrinkTurns.length) return '';
  const rawIds = Array.isArray(fullLoadout?.pDrinkIds) ? fullLoadout.pDrinkIds : [];
  const rawTurns = Array.isArray(fullLoadout?.pDrinkTurns) ? fullLoadout.pDrinkTurns : [];
  const activeSlots = rawIds
    .map((id, idx) => ({
      id: Number(id) || 0,
      manualTurn: Math.max(0, parseInt(rawTurns[idx], 10) || 0),
    }))
    .filter((s) => s.id > 0 && (!PDrinksRef?.getById || PDrinksRef.getById(s.id)));

  if (!activeSlots.length || !plannedPDrinkTurns.some((t) => t != null)) return '';

  const hasAutoSlot = activeSlots.some((s) => s.manualTurn === 0);
  const hasManualSlot = activeSlots.some((s) => s.manualTurn > 0);

  if (!hasAutoSlot) {
    return `（按预设回合饮用饮料：${plannedPDrinkTurns.map((t) => (t ? '第' + t + '回合' : '不使用')).join(' / ')}）`;
  }
  if (hasManualSlot) {
    const detail = plannedPDrinkTurns.map((t, idx) => {
      const tag = activeSlots[idx]?.manualTurn > 0 ? '预设' : '自动';
      return t ? `第${t}回合[${tag}]` : `不使用[${tag}]`;
    }).join(' / ');
    return `（饮料饮用回合：${detail}）`;
  }
  return `（自动规划饮料回合：${plannedPDrinkTurns.map((t) => (t ? '第' + t + '回合' : '不使用')).join(' / ')}）`;
}

const LINK_PHASES = ['OP', 'MID', 'ED'];
const TURN_CYCLE = ['vocal', 'dance', 'visual'];

const contestStages = Stages.getAll().filter((s) => s.type === 'contest');
const defaultStageId = contestStages[contestStages.length - 1]?.id || 223;

// 全局编成状态
let previewStage = null;
let stageId = defaultStageId;
let customStage = null;
let enterPercents = false;
let supportBonus = 0.1;
let params = [2700, 800, 2000, 50];
let pItemIds = [0, 0, 0, 0];
let pDrinkIds = [0, 0, 0];
let pDrinkTurns = [0, 0, 0];
let startStamina = null;
let skillCardIdGroups = [
  [0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0],
];
let customizationGroups = [
  [{}, {}, {}, {}, {}, {}],
  [{}, {}, {}, {}, {}, {}],
];
let nextGroupKey = 1;
let groupKeys = [nextGroupKey++, nextGroupKey++];
let linkLoadouts = null;
let linkIndex = 0;

function ensureGroupKeys() {
  while (groupKeys.length < skillCardIdGroups.length) groupKeys.push(nextGroupKey++);
  if (groupKeys.length > skillCardIdGroups.length) groupKeys.length = skillCardIdGroups.length;
}

function withGroupFlip(mutate) {
  const host = $('skillGroupsHost');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const before = new Map();
  if (host && !reduced) {
    host.querySelectorAll('.skill-group-block').forEach((node) => {
      before.set(node.dataset.groupKey, node.getBoundingClientRect().top);
    });
  }
  mutate();
  ensureGroupKeys();
  renderAll();
  if (!host || reduced || typeof Element.prototype.animate !== 'function') return;
  host.querySelectorAll('.skill-group-block').forEach((node) => {
    const key = node.dataset.groupKey;
    const prevTop = before.get(key);
    if (prevTop == null) {
      node.animate(
        [
          { opacity: 0, transform: 'translateY(-10px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      return;
    }
    const dy = prevTop - node.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) {
      node.animate(
        [
          { transform: `translateY(${dy}px)` },
          { transform: 'translateY(0)' },
        ],
        { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
  });
}

let simStrategy = 'auto'; // 'auto' | 'manual'
let activeWorker = null;
let suggestWorker = null;
let activeSuggestPending = null;
let manualAbort = null;
let latestSim = null;
let dragSource = null;
let importRunId = 0;

function currentStageObj() {
  if (previewStage) return previewStage;
  return getStage(stageId, customStage);
}

function buildLoadoutObj() {
  const isExam = Boolean(produceExamIdOf(stageId));
  const stage = currentStageObj();
  return {
    stageId,
    enterPercents: stage.type !== 'contest' ? true : enterPercents,
    customStage: stageId === 'custom'
      ? customStage
      : isExam
        ? { turnTypes: stage.turnTypes }
        : {},
    supportBonus,
    params: [...params],
    pItemIds: [...pItemIds],
    pDrinkIds: isExam ? [...pDrinkIds] : [0, 0, 0],
    pDrinkTurns: isExam ? [...pDrinkTurns] : [0, 0, 0],
    startStamina: isExam ? startStamina : null,
    skillCardIdGroups: skillCardIdGroups.map((g) => [...g]),
    customizationGroups: customizationGroups.map((g) => g.map((c) => normalizeCustObject(c))),
  };
}

function syncLinkState() {
  const stage = currentStageObj();
  if (stage.type !== 'linkContest') {
    linkLoadouts = null;
    linkIndex = 0;
    return;
  }
  const phaseCount = Math.max(1, stage.linkTurnCounts?.length || 3);
  linkIndex = Math.max(0, Math.min(Number(linkIndex) || 0, phaseCount - 1));
  const cur = buildLoadoutObj();
  linkLoadouts = synchronizeLinkLoadouts(linkLoadouts || [cur], cur, linkIndex, phaseCount);
  if (linkIndex >= phaseCount) linkIndex = phaseCount - 1;
}

function applyLoadoutObj(ld, keepLink = false) {
  const src = ld && typeof ld === 'object' ? ld : {};
  previewStage = null;

  let nextStageId = src.stageId ?? defaultStageId;
  let nextCustomStage = null;
  if (nextStageId === 'custom') {
    const cleanedCs = sanitizeCustomStage(src.customStage, { deserializeEffectSequence });
    if (isValidCustomStageObj(cleanedCs)) {
      nextCustomStage = safeClone(cleanedCs);
    } else {
      nextStageId = defaultStageId;
    }
  } else if (produceExamIdOf(nextStageId)) {
    const rawTurns = src.customStage?.turnTypes;
    if (Array.isArray(rawTurns) && rawTurns.length && rawTurns.every((t) => TURN_CYCLE.includes(t))) {
      nextCustomStage = { turnTypes: [...rawTurns] };
    }
  } else if (!Stages.getById(nextStageId)) {
    nextStageId = defaultStageId;
  }

  stageId = nextStageId;
  customStage = nextCustomStage;
  enterPercents = Boolean(src.enterPercents);
  supportBonus = clampSupportBonus(src.supportBonus);

  const rawParams = Array.isArray(src.params) && src.params.length === 4 ? src.params : null;
  if (rawParams && rawParams.every((x) => Number.isFinite(Number(x)))) {
    params = [
      Math.max(0, Math.round(Number(rawParams[0]))),
      Math.max(0, Math.round(Number(rawParams[1]))),
      Math.max(0, Math.round(Number(rawParams[2]))),
      Math.max(1, Math.round(Number(rawParams[3]))),
    ];
  } else {
    params = [2700, 800, 2000, 50];
  }

  const rawPItems = Array.isArray(src.pItemIds) ? src.pItemIds.slice(0, 12) : [];
  const pLen = Math.max(4, rawPItems.length);
  pItemIds = Array.from({ length: pLen }, (_, i) => {
    const n = Number(rawPItems[i]);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  });

  pDrinkIds = Array.from({ length: 3 }, (_, i) => {
    const n = Number(src.pDrinkIds?.[i]);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  });
  pDrinkTurns = Array.from({ length: 3 }, (_, i) => {
    const n = Number(src.pDrinkTurns?.[i]);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  });

  const parsedStartStamina = src.startStamina != null && src.startStamina !== '' ? Number(src.startStamina) : NaN;
  startStamina = Number.isFinite(parsedStartStamina) && parsedStartStamina >= 1
    ? Math.round(parsedStartStamina)
    : null;

  const rawGroups = Array.isArray(src.skillCardIdGroups) && src.skillCardIdGroups.length
    ? src.skillCardIdGroups.slice(0, 4)
    : [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  skillCardIdGroups = rawGroups.map((g) => Array.from({ length: 6 }, (_, i) => {
    const n = Number(Array.isArray(g) ? g[i] : 0);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  }));
  groupKeys = skillCardIdGroups.map(() => nextGroupKey++);
  customizationGroups = fixCustomizationGroups(skillCardIdGroups, src.customizationGroups).map((g) =>
    Array.from({ length: 6 }, (_, i) => normalizeCustObject(g?.[i]))
  );
  if (!keepLink) {
    linkLoadouts = null;
    linkIndex = 0;
  }
  syncInputsFromState();
  renderAll();
}

function syncInputsFromState() {
  $('paramVo').value = String(params[0]);
  $('paramDa').value = String(params[1]);
  $('paramVi').value = String(params[2]);
  $('paramStamina').value = String(params[3]);
  $('supportBonus').value = String(Math.round(supportBonus * 1000) / 10);
  $('startStamina').value = startStamina == null ? '' : String(startStamina);
}

function computeStageConfig() {
  const stage = currentStageObj();
  if (previewStage) return null;
  const ld = buildLoadoutObj();
  const idolConfig = new IdolConfig(ld);
  const stageConfig = new StageConfig(stage);
  return new IdolStageConfig(idolConfig, stageConfig, ld.enterPercents);
}

function fitPItemSlots() {
  const isExam = Boolean(produceExamIdOf(stageId));
  if (!isExam) {
    pItemIds = Array.from({ length: 4 }, (_, i) => pItemIds[i] || 0);
    return;
  }
  const trimmed = [...pItemIds];
  while (trimmed.length > 4 && trimmed[trimmed.length - 1] === 0 && trimmed[trimmed.length - 2] === 0) {
    trimmed.pop();
  }
  if (trimmed[trimmed.length - 1] !== 0 && trimmed.length < 12) trimmed.push(0);
  while (trimmed.length < 4) trimmed.push(0);
  pItemIds = trimmed;
}

function buildSnapshotForShare(sim) {
  const stage = sim?.stageObj;
  const ld = sim?.fullLoadout;
  const stageIdNum = Number(stage?.id);
  if (
    !stage ||
    !ld ||
    stage.type !== 'contest' ||
    stage.id === 'custom' ||
    !Number.isSafeInteger(stageIdNum) ||
    stageIdNum <= 0 ||
    ld.enterPercents ||
    !Array.isArray(ld.skillCardIdGroups) ||
    ld.skillCardIdGroups.length !== 2 ||
    !Array.isArray(ld.params) ||
    ld.params.length !== 4
  ) {
    return null;
  }
  const pItems4 = Array.from({ length: 4 }, (_, i) => ld.pItemIds?.[i] || 0);
  const cardGroups = ld.skillCardIdGroups.map((g) => Array.from({ length: 6 }, (_, i) => g?.[i] || 0));
  const names = [
    pItems4.map((id) => (id ? PItems.getById(id)?.name || String(id) : '')),
    ...cardGroups.map((g) => g.map((id) => (id ? SkillCards.getById(id)?.name || String(id) : ''))),
  ];
  const custGroups = Array.isArray(ld.customizationGroups) ? ld.customizationGroups : [];
  const hasBeans = custGroups.some((g) => Array.isArray(g) && g.some((c) => beanCountOf(c) > 0));
  const snapLoadout = {
    stageId: stageIdNum,
    params: ld.params.map((n) => Math.max(0, Math.round(n))),
    supportBonus: clampSupportBonus(ld.supportBonus),
    pItemIds: pItems4,
    skillCardIdGroups: cardGroups,
  };
  if (hasBeans) {
    snapLoadout.customizationGroups = cardGroups.map((_, gIdx) =>
      Array.from({ length: 6 }, (__, sIdx) => normalizeCustObject(custGroups[gIdx]?.[sIdx]))
    );
  }
  return {
    version: 1,
    stage: { season: stage.season, stage: stage.stage },
    loadout: snapLoadout,
    names,
    result: sim.rawResult,
  };
}

if (typeof document !== 'undefined') {

// 初始化弹窗与结果模块
function updateDeckLibBadge(histCount, savedCount) {
  const btn = $('openDeckLib');
  if (!btn) return;
  const total = (histCount || 0) + (savedCount || 0);
  btn.textContent = total > 0 ? `历史 / 卡组库 (${savedCount ? savedCount + '存·' : ''}${histCount}历)` : '历史 / 卡组库';
}

const modals = createModals(Core, previewStages);
const resultsView = createResultsView(Core, {
  onLoadHistoryItem(item) {
    abortManualPlay({ resetPanel: true });
    if (item.linkLoadouts?.length) {
      linkLoadouts = safeClone(item.linkLoadouts);
      linkIndex = 0;
      applyLoadoutObj(linkLoadouts[0], true);
    } else if (item.loadout) {
      applyLoadoutObj(item.loadout);
    }
    const msg = `已载入卡组：${item.name || item.stageTitle}`;
    $('status').textContent = msg;
    showArenaToast(msg);
  },
  onApplyOptimizedParams([vo, da, vi]) {
    params = [vo, da, vi, params[3]];
    syncInputsFromState();
    renderAll();
  },
  onLibraryChanged(histCount, savedCount) {
    updateDeckLibBadge(histCount, savedCount);
  },
});
{
  const counts = resultsView.getLibraryCounts();
  updateDeckLibBadge(counts.history, counts.saved);
}

function renderStageHeader(stage, config) {
  const planKey = ['sense', 'logic', 'anomaly'].includes(stage.plan) ? stage.plan : 'free';
  const planBadgeText = PLAN_BADGE_LABELS[planKey] || PLAN_LABELS[planKey] || '不限流派';
  $('stageTitle').textContent = formatStageTitle(stage);
  const badge = $('stagePlanBadge');
  badge.textContent = previewStage ? `${planBadgeText} · 预览` : planBadgeText;
  badge.className = `plan-badge plan-${planKey}`;
  $('stageBtn').className = `stage-trigger plan-${planKey}`;
  const planTag = $('plan');
  planTag.textContent = previewStage ? `${planBadgeText} · 预览` : `${planBadgeText} · ${formatStageShort(stage)}`;
  planTag.className = `tag plan-badge plan-${planKey}`;

  const cr = stage.criteria && typeof stage.criteria === 'object'
    ? [stage.criteria.vocal, stage.criteria.dance, stage.criteria.visual]
    : String(stage.criteria || '0.33,0.33,0.34').split(',').map(Number);
  $('criteria').replaceChildren(...cr.map((w) => {
    const bar = el('span', '');
    bar.style.flexGrow = Number(w) || 0.01;
    return bar;
  }));

  const envHost = $('stageEnvironment');
  const envRow = el('div', '', 'stage-attributes');
  const envInfo = stageEnvironments[stage.id];
  const turnCounts = stage.turnCounts && typeof stage.turnCounts === 'object'
    ? [stage.turnCounts.vocal, stage.turnCounts.dance, stage.turnCounts.visual]
    : envInfo?.turns || null;
  ['Vo', 'Da', 'Vi'].forEach((lb, i) => {
    const tStr = turnCounts ? ` · ${turnCounts[i]} 回合` : '';
    envRow.append(el('span', `${lb} ${pctFmt.format(cr[i] || 0)}${tStr}`, lb.toLowerCase()));
  });
  envHost.replaceChildren(envRow);

  if (previewStage) {
    envHost.append(el('p', `共 ${stage.totalTurns} 回合 · 场地道具 ${stage.item}`, 'stage-turns'));
    const ul = el('ul', '', 'stage-effects');
    ul.append(...stage.effects.map((e) => el('li', e)));
    envHost.append(ul, el('p', '下一期预览，暂未开放跑分。可用「自定义舞台」提前搭建脚本实测。', 'stage-preview-notice'));
  } else if (envInfo) {
    const total = envInfo.turns.reduce((a, b) => a + b, 0);
    envHost.append(el('p', `共 ${total} 回合 · 首回合 ${envInfo.first}`, 'stage-turns'));
    const ul = el('ul', '', 'stage-effects');
    ul.append(...envInfo.effects.map((e) => el('li', e)));
    envHost.append(ul);
  } else if (turnCounts) {
    const total = turnCounts.reduce((a, b) => a + b, 0);
    envHost.append(el('p', `共 ${total} 回合`, 'stage-turns'));
  }

  // 模式区（Contest 才有 # / % 切换，切回标准竞技场时自动双向同步 UI 与输入框提示）
  const isContest = stage.type === 'contest';
  const usePercents = !isContest || enterPercents;
  $('modeRow').hidden = !isContest;
  $('modeCount').classList.toggle('active', !usePercents);
  $('modePercent').classList.toggle('active', usePercents);
  $('modeCount').setAttribute('aria-pressed', String(!usePercents));
  $('modePercent').setAttribute('aria-pressed', String(usePercents));
  $('supportBonusWrap').hidden = usePercents;
  $('supportBonus').disabled = usePercents;
  $('percentNotice').hidden = !usePercents;
  $('percentNotice').textContent = !isContest
    ? '当前舞台类型请直接输入 Vo / Da / Vi 倍率百分比（%）。'
    : '当前为直接倍率模式，请直接输入 Vo / Da / Vi 倍率百分比（%）。';
  const paramPlaceholder = usePercents ? '倍率 %（如 2500）' : '面板数值（如 2700）';
  $('paramVo').placeholder = paramPlaceholder;
  $('paramDa').placeholder = paramPlaceholder;
  $('paramVi').placeholder = paramPlaceholder;

  // Real-time multipliers
  if (config?.typeMultipliers) {
    $('multVo').textContent = Math.round(config.typeMultipliers.vocal * 100) + '%';
    $('multDa').textContent = Math.round(config.typeMultipliers.dance * 100) + '%';
    $('multVi').textContent = Math.round(config.typeMultipliers.visual * 100) + '%';
  } else {
    $('multVo').textContent = '—';
    $('multDa').textContent = '—';
    $('multVi').textContent = '—';
  }

  // 体力计算器可用性（即使未放专属卡也允许打开并在弹窗中手动选择角色与 P 偶像卡）
  $('calcStaminaBtn').disabled = Boolean(previewStage);
  $('calcStaminaBtn').title = previewStage
    ? '预览舞台暂不支持跑分与计算'
    : '根据 P 偶像特训/开花/亲爱度计算主副回忆合计体力';
}

function renderExamPanel(stage) {
  const isExam = Boolean(!previewStage && produceExamIdOf(stageId));
  $('examPanel').hidden = !isExam;
  $('startStamina').disabled = !isExam;
  if (!isExam) return;

  const turnTypes = stage.turnTypes || [];
  const bar = $('turnOrderBar');
  bar.replaceChildren(...turnTypes.map((type, idx) => {
    const btn = el('button', `${idx + 1}:${TURN_TYPE_ZH[type] || type}`, `turn-pill ${type}`);
    btn.type = 'button';
    btn.title = '点击循环切换该回合属性（Vo / Da / Vi）';
    btn.onclick = () => {
      const next = [...turnTypes];
      next[idx] = TURN_CYCLE[(TURN_CYCLE.indexOf(type) + 1) % TURN_CYCLE.length];
      customStage = { turnTypes: next };
      renderAll();
    };
    return btn;
  }));

  const row = $('pDrinksRow');
  row.replaceChildren(...pDrinkIds.map((id, idx) => {
    const wrap = el('div', '', 'drink-slot');
    const drink = id ? PDrinks.getById(id) : null;
    const btn = el('button', '', 'slot' + (drink ? '' : ' empty'));
    btn.type = 'button';
    if (drink) btn.append(iconImg('pDrink', drink.id), el('span', drink.name, 'slot-name'));
    else btn.append(el('span', `+ 饮料 ${idx + 1}`, 'slot-name'));
    btn.onclick = () => modals.openEntityPicker({
      kind: 'pDrink',
      currentId: id,
      stagePlan: stage.plan,
      onPick: (pickedId) => {
        pDrinkIds[idx] = pickedId;
        if (!pickedId) pDrinkTurns[idx] = 0;
        renderAll();
      },
    });
    if (pDrinkTurns[idx] > turnTypes.length) pDrinkTurns[idx] = 0;
    const turnSel = el('select');
    turnSel.setAttribute('aria-label', `饮料 ${idx + 1} 饮用回合`);
    turnSel.add(new Option('自动规划回合', '0'));
    for (let t = 1; t <= turnTypes.length; t++) turnSel.add(new Option(`第 ${t} 回合饮用`, String(t)));
    turnSel.value = String(pDrinkTurns[idx] || 0);
    turnSel.disabled = !drink;
    turnSel.onchange = () => { pDrinkTurns[idx] = Number(turnSel.value) || 0; };
    wrap.append(btn, turnSel);
    return wrap;
  }));
}

function renderLinkTabs(stage) {
  const host = $('linkTabs');
  if (previewStage || stage.type !== 'linkContest') {
    host.hidden = true;
    return;
  }
  syncLinkState();
  host.hidden = false;
  host.replaceChildren(...(linkLoadouts || []).map((_, idx) => {
    const btn = el('button', `${LINK_PHASES[idx] || ('阶段 ' + (idx + 1))} 编成`, 'filter-chip' + (idx === linkIndex ? ' active' : ''));
    btn.type = 'button';
    btn.onclick = () => {
      syncLinkState();
      linkIndex = idx;
      applyLoadoutObj(linkLoadouts[idx], true);
    };
    return btn;
  }));
}

function formatIndicationTitle(ind) {
  if (!ind) return '';
  return Object.entries(ind).filter(([, v]) => v).map(([k]) => INDICATION_ZH[k] || k).join(' / ');
}

function safeGetIndications(config, ld) {
  if (!config) return { pItemIndications: [], skillCardIndicationGroups: [] };
  try {
    return getIndications(config, ld);
  } catch {
    const safeGroups = ld.skillCardIdGroups.map((g) =>
      g.map((cid) => {
        const card = cid ? SkillCards.getById(cid) : null;
        if (card?.sourceType === 'pIdol' && (!card.pIdolId || !PIdols.getById(card.pIdolId))) return 0;
        return cid;
      })
    );
    try {
      return getIndications(config, { ...ld, skillCardIdGroups: safeGroups });
    } catch {
      return { pItemIndications: [], skillCardIndicationGroups: [] };
    }
  }
}

function renderDeck(stage, config) {
  fitPItemSlots();
  const ld = buildLoadoutObj();
  const indications = safeGetIndications(config, ld);
  const idolId = config?.idol?.idolId || 0;

  const filledCount = pItemIds.filter(Boolean).length + skillCardIdGroups.flat().filter(Boolean).length;
  const totalBeans = customizationGroups.flat().reduce((s, c) => s + beanCountOf(c), 0);
  $('idol').textContent = `已选 ${filledCount} 项 · 共 ${totalBeans} 豆`;
  $('clearBeans').disabled = totalBeans === 0;

  // 1. P 道具行（支持拖拽换位 + 冲突角标）
  const pHost = $('pItemsHost');
  pHost.replaceChildren();
  const pLabelRow = el('div', '', 'slot-label-row');
  pLabelRow.append(el('p', `P 道具（${pItemIds.length} 格）`, 'slot-label'));
  const pGrid = el('div', '', 'slots');
  pGrid.style.gridTemplateColumns = `repeat(${Math.min(6, pItemIds.length)}, minmax(0, 1fr))`;

  pItemIds.forEach((id, idx) => {
    const cell = el('div', '', 'slot-cell');
    const item = id ? PItems.getById(id) : null;
    const indText = formatIndicationTitle(indications.pItemIndications[idx]);
    const btn = el('button', '', 'slot' + (item ? '' : ' empty'));
    btn.type = 'button';
    btn.draggable = true;
    btn.title = indText || (item ? item.name : '选择 P 道具');
    if (item) btn.append(iconImg('pItem', item.id), el('span', item.name, 'slot-name'));
    else btn.append(el('span', '+ P道具', 'slot-name'));
    if (indText) btn.append(el('span', '!', 'warn-badge'));
    btn.ondragstart = () => { dragSource = { kind: 'pItem', idx }; };
    btn.ondragend = () => { dragSource = null; };
    btn.ondragover = (e) => { if (dragSource?.kind === 'pItem') { e.preventDefault(); btn.classList.add('drag-over'); } };
    btn.ondragleave = () => btn.classList.remove('drag-over');
    btn.ondrop = (e) => {
      e.preventDefault();
      btn.classList.remove('drag-over');
      if (
        dragSource?.kind === 'pItem'
        && dragSource.idx !== idx
        && dragSource.idx >= 0
        && dragSource.idx < pItemIds.length
      ) {
        [pItemIds[dragSource.idx], pItemIds[idx]] = [pItemIds[idx], pItemIds[dragSource.idx]];
        renderAll();
      }
      dragSource = null;
    };
    btn.onclick = () => modals.openEntityPicker({
      kind: 'pItem',
      currentId: id,
      stagePlan: stage.plan,
      activeIdolId: idolId,
      onPick: (pickedId) => {
        pItemIds[idx] = pickedId;
        renderAll();
      },
    });
    cell.append(btn);
    pGrid.append(cell);
  });
  pHost.append(pLabelRow, pGrid);

  // 2. 技能卡多行组（支持 6 格、拖拽换位、冲突/撞卡角标、加豆徽章、容量明细、增删移动行 FLIP）
  ensureGroupKeys();
  const sHost = $('skillGroupsHost');
  sHost.replaceChildren();
  skillCardIdGroups.forEach((group, gIdx) => {
    const groupWrap = el('div', '', 'skill-group-block');
    groupWrap.dataset.groupKey = String(groupKeys[gIdx]);
    const rowTitle = gIdx === 0 ? '主回忆 · 技能卡（6 格）' : gIdx === 1 ? '副回忆 · 技能卡（6 格）' : `附加回忆 ${gIdx + 1}（6 格）`;
    const cost = calculateSkillCardCost(group);

    const headRow = el('div', '', 'slot-label-row');
    headRow.append(el('p', rowTitle, 'slot-label'));

    const toolbar = el('div', '', 'group-toolbar');
    const costBtn = el('button', `容量: ${cost} ▾`, 'secondary mini-btn');
    costBtn.type = 'button';
    const breakdownBox = el('div', '', 'cost-breakdown');
    breakdownBox.hidden = true;
    costBtn.onclick = () => {
      breakdownBox.hidden = !breakdownBox.hidden;
      if (!breakdownBox.hidden) {
        const ul = el('ul');
        const filled = group.filter(Boolean);
        if (!filled.length) ul.append(el('li', '该行尚未选择技能卡'));
        for (const cid of filled) {
          const card = SkillCards.getById(cid);
          const cCost = card?.sourceType === 'pIdol' ? 0 : (card?.contestPower || 0);
          const li = el('li');
          li.append(el('span', card?.name || `#${cid}`), el('strong', String(cCost)));
          ul.append(li);
        }
        breakdownBox.replaceChildren(el('span', '单卡容量明细（固有卡计 0）：', 'sub'), ul);
      }
    };

    const addBtn = el('button', '+ 加行', 'secondary mini-btn');
    addBtn.type = 'button';
    addBtn.disabled = skillCardIdGroups.length >= 4;
    addBtn.onclick = () => withGroupFlip(() => {
      skillCardIdGroups.splice(gIdx + 1, 0, [0, 0, 0, 0, 0, 0]);
      customizationGroups.splice(gIdx + 1, 0, [{}, {}, {}, {}, {}, {}]);
      groupKeys.splice(gIdx + 1, 0, nextGroupKey++);
    });
    const upBtn = el('button', '↑', 'secondary mini-btn');
    upBtn.type = 'button';
    upBtn.disabled = gIdx === 0;
    upBtn.title = '上移此行';
    upBtn.onclick = () => withGroupFlip(() => {
      [skillCardIdGroups[gIdx - 1], skillCardIdGroups[gIdx]] = [skillCardIdGroups[gIdx], skillCardIdGroups[gIdx - 1]];
      [customizationGroups[gIdx - 1], customizationGroups[gIdx]] = [customizationGroups[gIdx], customizationGroups[gIdx - 1]];
      [groupKeys[gIdx - 1], groupKeys[gIdx]] = [groupKeys[gIdx], groupKeys[gIdx - 1]];
    });
    const downBtn = el('button', '↓', 'secondary mini-btn');
    downBtn.type = 'button';
    downBtn.disabled = gIdx >= skillCardIdGroups.length - 1;
    downBtn.title = '下移此行';
    downBtn.onclick = () => withGroupFlip(() => {
      [skillCardIdGroups[gIdx + 1], skillCardIdGroups[gIdx]] = [skillCardIdGroups[gIdx], skillCardIdGroups[gIdx + 1]];
      [customizationGroups[gIdx + 1], customizationGroups[gIdx]] = [customizationGroups[gIdx], customizationGroups[gIdx + 1]];
      [groupKeys[gIdx + 1], groupKeys[gIdx]] = [groupKeys[gIdx], groupKeys[gIdx + 1]];
    });
    const delBtn = el('button', '×', 'danger-btn mini-btn');
    delBtn.type = 'button';
    delBtn.disabled = skillCardIdGroups.length <= 1;
    delBtn.title = '删除此行';
    delBtn.onclick = () => withGroupFlip(() => {
      skillCardIdGroups.splice(gIdx, 1);
      customizationGroups.splice(gIdx, 1);
      groupKeys.splice(gIdx, 1);
    });
    toolbar.append(costBtn, addBtn, upBtn, downBtn, delBtn);
    headRow.append(toolbar);

    const grid = el('div', '', 'slots');
    grid.style.gridTemplateColumns = 'repeat(6, minmax(0, 1fr))';

    group.forEach((id, sIdx) => {
      const cell = el('div', '', 'slot-cell');
      const card = id ? SkillCards.getById(id) : null;
      const indText = formatIndicationTitle(indications.skillCardIndicationGroups?.[gIdx]?.[sIdx]);
      const btn = el('button', '', 'slot' + (card ? '' : ' empty'));
      btn.type = 'button';
      btn.draggable = true;
      btn.title = indText || (card ? card.name : '选择技能卡');
      if (card) btn.append(iconImg('skillCard', card.id, idolId), el('span', card.name, 'slot-name'));
      else btn.append(el('span', '+ 技能卡', 'slot-name'));
      if (indText) btn.append(el('span', '!', 'warn-badge'));

      btn.ondragstart = () => { dragSource = { kind: 'skillCard', gIdx, sIdx }; };
      btn.ondragend = () => { dragSource = null; };
      btn.ondragover = (e) => { if (dragSource?.kind === 'skillCard') { e.preventDefault(); btn.classList.add('drag-over'); } };
      btn.ondragleave = () => btn.classList.remove('drag-over');
      btn.ondrop = (e) => {
        e.preventDefault();
        btn.classList.remove('drag-over');
        if (dragSource?.kind === 'skillCard' && (dragSource.gIdx !== gIdx || dragSource.sIdx !== sIdx)) {
          const { gIdx: fg, sIdx: fs } = dragSource;
          if (
            fg >= 0 && fg < skillCardIdGroups.length
            && fs >= 0 && fs < skillCardIdGroups[fg].length
            && customizationGroups[fg] && customizationGroups[gIdx]
          ) {
            [skillCardIdGroups[fg][fs], skillCardIdGroups[gIdx][sIdx]] = [skillCardIdGroups[gIdx][sIdx], skillCardIdGroups[fg][fs]];
            [customizationGroups[fg][fs], customizationGroups[gIdx][sIdx]] = [customizationGroups[gIdx][sIdx], customizationGroups[fg][fs]];
            renderAll();
          }
        }
        dragSource = null;
      };

      const openThisSlot = () => modals.openEntityPicker({
        kind: 'skillCard',
        currentId: id,
        currentCust: customizationGroups[gIdx][sIdx],
        stagePlan: stage.plan,
        activeIdolId: idolId,
        onPick: (pickedId) => {
          if (skillCardIdGroups[gIdx][sIdx] !== pickedId) {
            skillCardIdGroups[gIdx][sIdx] = pickedId;
            customizationGroups[gIdx][sIdx] = {};
          }
          renderAll();
        },
        onCustomize: (nextCust) => {
          customizationGroups[gIdx][sIdx] = normalizeCustObject(nextCust);
          renderAll();
        },
      });
      btn.onclick = openThisSlot;
      cell.append(btn);

      if (card) {
        const canCust = Array.isArray(card.availableCustomizations) && card.availableCustomizations.length > 0;
        if (canCust) {
          const curCust = customizationGroups[gIdx][sIdx];
          const beans = beanCountOf(curCust);
          const bBtn = el('button', beans > 0 ? `${beanDots(beans)} ${beans}豆` : `${beanDots(0)} 无豆`, 'bean-btn' + (beans > 0 ? ' active' : ''));
          bBtn.type = 'button';
          bBtn.title = custSummaryText(curCust, Customizations) + '（点击配置加豆）';
          bBtn.onclick = openThisSlot;
          cell.append(bBtn);
        } else {
          const lock = el('button', '不可加豆', 'bean-btn locked');
          lock.type = 'button';
          lock.disabled = true;
          cell.append(lock);
        }
      }
      grid.append(cell);
    });

    groupWrap.append(headRow, grid, breakdownBox);
    sHost.append(groupWrap);
  });

  // 3. 辅助折叠面板：容量范围表 & 自动带入的基本卡组
  const crHost = $('costRangesBody');
  if (!crHost.childElementCount) {
    const tbl = el('table', '', 'cost-table');
    tbl.innerHTML = '<thead><tr><th>评级</th><th>最低容量</th><th>最高容量</th></tr></thead>';
    const tb = el('tbody');
    for (const r of COST_RANGES) {
      const tr = el('tr');
      tr.append(el('td', r.rank), el('td', String(r.min)), el('td', String(r.max)));
      tb.append(tr);
    }
    tbl.append(tb);
    crHost.append(tbl);
  }
  const dcHost = $('defaultCardsBody');
  const defIds = config?.defaultCardIds || [];
  dcHost.replaceChildren(...(defIds.length
    ? defIds.map((id) => {
        const c = SkillCards.getById(id);
        const pill = el('span', '', 'default-card-pill');
        pill.append(iconImg('skillCard', id, idolId), el('span', c?.name || `#${id}`));
        return pill;
      })
    : [el('span', '当前舞台不自动补入基本卡', 'sub')]));
}

function renderRunControls() {
  const isManual = simStrategy === 'manual';
  $('stratAuto').classList.toggle('active', !isManual);
  $('stratManual').classList.toggle('active', isManual);
  $('stratAuto').setAttribute('aria-pressed', String(!isManual));
  $('stratManual').setAttribute('aria-pressed', String(isManual));
  $('runsWrap').hidden = isManual;
  $('suggestWrap').hidden = !isManual;
  $('run').textContent = isManual ? (manualAbort ? '重新开始手动推演' : '开始手动推演') : '开始模拟';
  $('run').disabled = Boolean(activeWorker) || Boolean(previewStage);
}

function renderAll() {
  fitPItemSlots();
  const stage = currentStageObj();
  syncLinkState();
  const config = computeStageConfig();
  renderStageHeader(stage, config);
  renderExamPanel(stage);
  renderLinkTabs(stage);
  renderDeck(stage, config);
  renderRunControls();
}

function loadExample() {
  previewStage = null;
  const stage = currentStageObj();
  const built = buildExampleLoadoutsForStage(stage, Core);
  if (built.linkLoadouts?.length) {
    linkLoadouts = safeClone(built.linkLoadouts);
    linkIndex = 0;
    applyLoadoutObj(linkLoadouts[0], true);
  } else {
    linkLoadouts = null;
    linkIndex = 0;
    applyLoadoutObj(built.loadout, false);
  }
}

function stopActiveWorker() {
  if (!activeWorker) return false;
  try { activeWorker.terminate(); } catch {}
  activeWorker = null;
  if ($('cancel')) $('cancel').hidden = true;
  if ($('progress')) $('progress').hidden = true;
  return true;
}

function stopSuggestWorker(reason = 'aborted') {
  const pending = activeSuggestPending;
  activeSuggestPending = null;
  if (pending) {
    try { pending.cleanup(); } catch {}
    try { pending.reject(new Error(reason)); } catch {}
  }
  if (!suggestWorker) return;
  try { suggestWorker.terminate(); } catch {}
  suggestWorker = null;
}

function cancelPendingSuggestion(reason = 'aborted') {
  if (!activeSuggestPending) return;
  stopSuggestWorker(reason);
}

function resetSimulationAndShareState() {
  importRunId += 1;
  const importBtn = $('importForm')?.querySelector('button[type="submit"]');
  if (importBtn) importBtn.disabled = false;
  const stoppedAuto = stopActiveWorker();
  abortManualPlay({ resetPanel: true });
  if ($('shareBox')) $('shareBox').hidden = true;
  if ($('code')) $('code').textContent = '';
  if ($('shareFeedback')) $('shareFeedback').textContent = '';
  if (stoppedAuto && $('status')) {
    $('status').textContent = '已中止正在进行的模拟。';
  }
}

function clearManualResumeBanners() {
  const host = $('manualPanel');
  if (!host) return;
  host.querySelectorAll('.manual-resume-banner').forEach((node) => node.remove());
}

function abortManualPlay({ resetPanel = false } = {}) {
  const hadActiveManual = Boolean(manualAbort);
  if (manualAbort) {
    try { manualAbort.abort(); } catch {}
    manualAbort = null;
  }
  stopSuggestWorker();
  modals.closeDialog($('manualModal'), { invokeDismiss: false });
  clearManualResumeBanners();
  if (resetPanel) {
    const manualHost = $('manualPanel');
    if (manualHost) {
      manualHost.hidden = true;
      manualHost.replaceChildren();
    }
    if (latestSim) {
      $('empty').hidden = true;
      $('result').hidden = false;
      const runsCount = latestSim.snapshot?.result?.runs;
      if (runsCount != null) $('runLabel').textContent = `${runsCount.toLocaleString('zh-CN')} 次`;
    } else {
      $('result').hidden = true;
      $('empty').hidden = false;
      $('runLabel').textContent = '待模拟';
    }
  }
  if (hadActiveManual) renderRunControls();
}

// ---------------- 自动模拟 ----------------
function startAutoSimulation() {
  if (activeWorker || previewStage) return;
  abortManualPlay({ resetPanel: true });

  const stageObj = currentStageObj();
  const fullLoadout = buildLoadoutObj();
  syncLinkState();
  const rawRuns = Math.round(Number($('runs').value) || 500);
  const runs = Math.max(1, Math.min(10000, rawRuns));
  const seed = 56_003;
  const config = computeStageConfig();

  const worker = new Worker(new URL('./engine.bundle.js?v=' + ASSET_VER, import.meta.url), { type: 'module' });
  activeWorker = worker;
  $('run').disabled = true;
  $('cancel').hidden = false;
  $('progress').hidden = false;
  $('progress').value = 0;
  $('status').textContent = '正在启动模拟引擎…';

  const finish = (msg) => {
    if (activeWorker === worker) activeWorker = null;
    try { worker.terminate(); } catch {}
    $('cancel').hidden = true;
    $('progress').hidden = true;
    renderRunControls();
    $('status').textContent = msg;
  };

  worker.onmessage = ({ data }) => {
    if (activeWorker !== worker) return;
    if (data?.error) return finish('模拟失败：' + data.error);
    if (data?.result) {
      try {
        const sim = {
          stageObj,
          fullLoadout,
          linkLoadouts: linkLoadouts ? safeClone(linkLoadouts) : null,
          config,
          idolId: config?.idol?.idolId || 0,
          rawResult: data.result,
          scores: data.scores,
          minRun: data.minRun,
          averageRun: data.averageRun,
          maxRun: data.maxRun,
          cardUsage: data.cardUsage,
          scoreStats: data.scoreStats,
          graph: data.graph,
          plannedPDrinkTurns: data.plannedPDrinkTurns,
        };
        // 构建统一展示快照（非标准模式也填入真实卡名与舞台标题，确保导出图清晰完整）
        const fallbackPItems = Array.from({ length: 4 }, (_, i) => fullLoadout.pItemIds[i] || 0);
        const fallbackCards = fullLoadout.skillCardIdGroups.slice(0, 2).map((g) => Array.from({ length: 6 }, (_, i) => g[i] || 0));
        sim.snapshot = buildSnapshotForShare(sim) || {
          version: 1,
          stage: { season: stageObj.season || 1, stage: stageObj.stage || 1 },
          stageTitle: formatStageTitle(stageObj),
          enterPercents: Boolean(fullLoadout.enterPercents),
          loadout: {
            stageId: Number(stageObj.id) || 1,
            params: fullLoadout.params,
            supportBonus: fullLoadout.supportBonus,
            pItemIds: fallbackPItems,
            skillCardIdGroups: fallbackCards,
            customizationGroups: fullLoadout.customizationGroups.slice(0, 2),
          },
          names: [
            fallbackPItems.map((id) => (id ? PItems.getById(id)?.name || String(id) : '')),
            ...fallbackCards.map((g) => g.map((id) => (id ? SkillCards.getById(id)?.name || String(id) : ''))),
          ],
          result: data.result,
        };
        latestSim = sim;
        resultsView.recordToHistory(sim);
        resultsView.renderAutoResult(sim);
        const drinkNote = formatDrinkPlanNote(fullLoadout, data.plannedPDrinkTurns, PDrinks);
        return finish('模拟完成' + drinkNote);
      } catch (err) {
        return finish('结果渲染失败：' + (err?.message || String(err)));
      }
    }
    if (data?.completed != null) {
      $('progress').value = Math.min(100, (data.completed / runs) * 100);
      $('status').textContent = `已完成 ${data.completed} / ${runs}`;
    }
  };
  worker.onerror = () => {
    if (activeWorker !== worker) return;
    finish('无法启动模拟引擎，请刷新页面重试。');
  };
  worker.postMessage({
    type: 'simulate',
    loadout: fullLoadout,
    linkLoadouts: stageObj.type === 'linkContest' ? linkLoadouts : null,
    customStage,
    runs,
    seed,
    detailed: true,
  });
}

// ---------------- 手动模拟推演 ----------------
function requestPlaySuggestion(stageObj, fullLoadout, linkLds, state) {
  cancelPendingSuggestion('superseded');
  return new Promise((resolve, reject) => {
    if (!suggestWorker) {
      suggestWorker = new Worker(new URL('./engine.bundle.js?v=' + ASSET_VER, import.meta.url), { type: 'module' });
    }
    const w = suggestWorker;
    const reqId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let settled = false;
    const cleanup = () => {
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
    };
    const pendingEntry = {
      cleanup,
      reject(err) {
        if (settled) return;
        settled = true;
        reject(err);
      },
    };
    const clearPending = () => {
      if (activeSuggestPending === pendingEntry) activeSuggestPending = null;
    };
    const onMsg = ({ data }) => {
      if (data?.type === 'suggestPlays' && data?.requestId === reqId) {
        if (settled) return;
        settled = true;
        clearPending();
        cleanup();
        if (data.error) reject(new Error(data.error));
        else resolve(data.suggestion || null);
      }
    };
    const onErr = (ev) => {
      if (settled) return;
      settled = true;
      clearPending();
      cleanup();
      if (suggestWorker === w) stopSuggestWorker('worker_error');
      reject(new Error(ev?.message || 'AI 推荐引擎异常'));
    };
    activeSuggestPending = pendingEntry;
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    try {
      w.postMessage({
        type: 'suggestPlays',
        requestId: reqId,
        stage: stageObj,
        loadout: fullLoadout,
        linkLoadouts: linkLds,
        state,
        playouts: 100,
        seed: 1,
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        clearPending();
        cleanup();
        reject(err);
      }
    }
  });
}

async function startManualPlay() {
  if (previewStage) return;
  stopActiveWorker();
  abortManualPlay({ resetPanel: false });
  const controller = new AbortController();
  manualAbort = controller;
  renderRunControls();

  const stageObj = currentStageObj();
  const fullLoadout = buildLoadoutObj();
  syncLinkState();
  const config = computeStageConfig();
  const linkConfigs = stageObj.type === 'linkContest' && linkLoadouts
    ? linkLoadouts.map((ld) => new IdolStageConfig(new IdolConfig(ld), new StageConfig(stageObj), Boolean(ld.enterPercents)))
    : null;
  const idolId = config?.idol?.idolId || 0;

  $('status').textContent = '手动推演进行中：点击右侧手牌出牌，或用下方校准按钮对齐游戏实机。';
  try {
    const engine = new StageEngine(config, linkConfigs);
    const inputCallback = (decision) => new Promise((resolve, reject) => {
      if (controller.signal.aborted) return reject(new Error('aborted'));
      let settled = false;
      const safeResolve = (value) => {
        if (settled) return;
        settled = true;
        cancelPendingSuggestion('turn_advanced');
        resolve(value);
      };
      const safeReject = (err) => {
        if (settled) return;
        settled = true;
        cancelPendingSuggestion('aborted');
        reject(err);
      };
      controller.signal.addEventListener('abort', () => safeReject(new Error('aborted')), { once: true });

      const currentLogs = engine.logger.getLogs(decision.state);
      if (decision.type !== 'CARD_SELECTION') {
        const promptManualChoice = () => {
          if (controller.signal.aborted || settled) return;
          clearManualResumeBanners();
          modals.openManualSelectionModal(
            decision,
            idolId,
            (val) => {
              clearManualResumeBanners();
              safeResolve(val);
            },
            () => {
              if (controller.signal.aborted || settled) return;
              // 必选决策被取消关闭时，在面板提供单一重开入口（清理旧横幅避免重复堆叠）
              $('empty').hidden = true;
              $('result').hidden = true;
              const host = $('manualPanel');
              host.hidden = false;
              clearManualResumeBanners();
              const resumeBanner = el('div', '', 'lib-banner manual-resume-banner');
              const resumeBtn = el('button', '继续完成当前选卡决策', 'mini-btn');
              resumeBtn.type = 'button';
              resumeBtn.onclick = promptManualChoice;
              resumeBanner.append(el('span', '当前步骤需要完成选卡后才能继续推进：'), resumeBtn);
              host.prepend(resumeBanner);
            }
          );
        };
        promptManualChoice();
        return;
      }

      const renderTurn = (suggestion) => {
        if (controller.signal.aborted || settled) return;
        resultsView.renderManualView({
          logs: currentLogs,
          decision,
          suggestion,
          idolId,
          finished: false,
          onChoose: safeResolve,
          onOpenSetHand: (st) => modals.openSetHandModal(st, idolId, (cards) => safeResolve({ setHand: cards })),
          onOpenSetValues: (st, plan, maxSt) => modals.openSetValuesModal(st, plan, maxSt, (values) => safeResolve({ setValues: values })),
        });
      };
      renderTurn(null);
      if ($('showSuggest').checked) {
        requestPlaySuggestion(stageObj, fullLoadout, stageObj.type === 'linkContest' ? linkLoadouts : null, decision.state)
          .then((suggestion) => {
            if (!controller.signal.aborted && !settled && suggestion) renderTurn(suggestion);
          })
          .catch(() => {});
      }
    });

    const strategy = new STRATEGIES.ManualStrategy(engine, inputCallback);
    engine.strategy = strategy;
    const res = await new StagePlayer(engine, strategy).play();
    resultsView.renderManualView({
      logs: res.logs,
      decision: null,
      suggestion: null,
      idolId,
      finished: true,
    });
    $('status').textContent = `手动推演结束！最终得分：${res.score.toLocaleString('zh-CN')}`;
  } catch (err) {
    if (!controller.signal.aborted) {
      $('status').textContent = '手动推演异常：' + (err?.message || String(err));
    }
  } finally {
    stopSuggestWorker();
    if (manualAbort === controller) manualAbort = null;
    renderRunControls();
  }
}

// ---------------- 短码 API 与 URL 同步 ----------------
async function api(path, options) {
  const response = await fetch(path, options);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) throw new Error((data && data.error) || `服务返回异常（HTTP ${response.status}）`);
  if (!data || typeof data !== 'object') throw new Error('服务返回内容无法解析。');
  return data;
}

async function copyText(val, okMsg, targetId = 'shareFeedback') {
  try {
    await navigator.clipboard.writeText(val);
    if ($(targetId)) $(targetId).textContent = okMsg;
    showArenaToast(okMsg);
  } catch {
    const fallback = '请手动复制：' + val;
    if ($(targetId)) $(targetId).textContent = fallback;
    showArenaToast('剪贴板受限，已在页面状态栏显示文本供手动复制。', { tone: 'warn' });
  }
}

// 事件绑定
$('stageBtn').onclick = () => modals.openStageModal(currentStageObj(), buildLoadoutObj(), (picked) => {
  abortManualPlay({ resetPanel: Boolean(manualAbort) });
  if (picked.preview) {
    previewStage = picked.preview;
  } else {
    previewStage = null;
    stageId = picked.stageId;
    customStage = picked.customStage ? sanitizeCustomStage(picked.customStage, { deserializeEffectSequence }) : null;
    const st = currentStageObj();
    enterPercents = syncEnterPercentsForStage(st);
    const def = getDefaultParams(st);
    if (Array.isArray(def) && def.length === 4 && params.slice(0, 3).every((v) => !v)) {
      params = [def[0], def[1], def[2], params[3] || def[3]];
      syncInputsFromState();
    }
  }
  renderAll();
});

$('modeCount').onclick = () => { enterPercents = false; renderAll(); };
$('modePercent').onclick = () => { enterPercents = true; renderAll(); };

const bindNum = (id, setter) => {
  $(id).oninput = () => { setter(Number($(id).value) || 0); renderAll(); };
};
bindNum('paramVo', (v) => { params[0] = Math.max(0, v); });
bindNum('paramDa', (v) => { params[1] = Math.max(0, v); });
bindNum('paramVi', (v) => { params[2] = Math.max(0, v); });
bindNum('paramStamina', (v) => { params[3] = Math.max(1, v); });
bindNum('supportBonus', (v) => { supportBonus = clampSupportBonus(v / 100); });
$('startStamina').oninput = () => {
  const raw = $('startStamina').value.trim();
  const parsed = raw ? Number(raw) : NaN;
  startStamina = Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : null;
};

$('calcStaminaBtn').onclick = () => {
  const stage = currentStageObj();
  const config = computeStageConfig();
  if (!config) return;
  const slotsMeta = skillCardIdGroups.slice(0, 2).map((ids, idx) => ({
    index: idx,
    multiplier: stage.type !== 'linkContest' && idx ? 0.2 : 1,
    pIdolId: config.idol.inferPIdolId(idx ? [] : pItemIds, ids),
    hasCards: ids.some(Boolean),
  })).filter(({ index, pIdolId, hasCards }) => index === 0 || pIdolId || hasCards);
  modals.openStaminaModal(slotsMeta, (total) => {
    params[3] = total;
    syncInputsFromState();
    renderAll();
  }, { stagePlan: stage.plan });
};

$('clearBeans').onclick = () => {
  customizationGroups = skillCardIdGroups.map(() => [{}, {}, {}, {}, {}, {}]);
  renderAll();
};
$('clearAll').onclick = () => {
  resetSimulationAndShareState();
  pItemIds = [0, 0, 0, 0];
  pDrinkIds = [0, 0, 0];
  pDrinkTurns = [0, 0, 0];
  startStamina = null;
  skillCardIdGroups = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  customizationGroups = [[{}, {}, {}, {}, {}, {}], [{}, {}, {}, {}, {}, {}]];
  groupKeys = [nextGroupKey++, nextGroupKey++];
  linkLoadouts = null;
  linkIndex = 0;
  syncInputsFromState();
  renderAll();
};
$('example').onclick = () => {
  resetSimulationAndShareState();
  loadExample();
};
$('openDeckLib').onclick = () => {
  const dlg = $('deckLibDialog');
  const body = $('deckLibBody');
  resultsView.renderDeckLibrary(body, {
    sim: latestSim,
    showBackup: true,
    onAfterLoad: () => modals.closeDialog(dlg),
  });
  modals.openDialog(dlg);
};
$('saveDeckBtn').onclick = () => {
  syncLinkState();
  const stageObj = currentStageObj();
  const fullLoadout = buildLoadoutObj();
  const config = computeStageConfig();
  const res = resultsView.saveCurrentDeck({
    stageObj,
    fullLoadout,
    linkLoadouts: stageObj.type === 'linkContest' ? linkLoadouts : null,
    config,
    latestSim,
  });
  const msg = res?.ok === false
    ? res.error
    : '已将当前编成收藏至「历史 / 卡组库 → 已保存」，随时可一键载入。';
  $('status').textContent = msg;
  showArenaToast(msg, { tone: res?.ok === false ? 'warn' : 'info' });
  if ($('deckLibDialog')?.open) {
    resultsView.renderDeckLibrary($('deckLibBody'), {
      sim: latestSim,
      showBackup: true,
      onAfterLoad: () => modals.closeDialog($('deckLibDialog')),
    });
  }
};
$('copyUrl').onclick = () => {
  syncLinkState();
  const { url, reason } = buildSimulatorShareUrl({
    loadout: buildLoadoutObj(),
    linkLoadouts: linkLoadouts || [],
    origin: location.origin,
    pathname: location.pathname,
    previewStage,
    defaultStageId,
    Core,
  });
  if (!url) {
    const warnMsg = reason || '当前舞台暂不支持生成编成链接。';
    $('status').textContent = warnMsg;
    showArenaToast(warnMsg, { tone: 'warn' });
    return;
  }
  copyText(url, '已复制完整编成链接（打开即可直接还原编成与加豆）。', 'status');
};

$('stratAuto').onclick = () => {
  simStrategy = 'auto';
  if (manualAbort) {
    abortManualPlay({ resetPanel: true });
    $('status').textContent = '已切换为自动模拟并中止未完成的手动推演。';
  }
  renderRunControls();
};
$('stratManual').onclick = () => { simStrategy = 'manual'; renderRunControls(); };

$('editor').onsubmit = (e) => {
  e.preventDefault();
  if (simStrategy === 'manual') startManualPlay();
  else startAutoSimulation();
};

$('cancel').onclick = () => {
  stopActiveWorker();
  renderRunControls();
  $('status').textContent = '已取消模拟';
};

$('share').onclick = async () => {
  if (!latestSim || $('share').disabled) return;
  $('share').disabled = true;
  try {
    const snapshot = buildSnapshotForShare(latestSim);
    if (!snapshot) {
      const st = latestSim.stageObj;
      const sid = Number(st?.id);
      const isCustomOrUnlisted = !st || st.id === 'custom' || !Number.isSafeInteger(sid) || sid <= 0;
      const msg = isCustomOrUnlisted
        ? '当前为自定义或未收录舞台，暂不支持生成新群短码。'
        : '群聊短码仅支持标准竞技场（# 数值模式、2 行编成），当前模式请点页面上方「复制编成 URL」分享。';
      $('shareFeedback').textContent = msg;
      showArenaToast(msg, { tone: 'warn' });
      return;
    }
    $('shareFeedback').textContent = '正在保存结果快照…';
    const { code } = await api('/api/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    });
    $('code').textContent = code;
    $('shareBox').hidden = false;
    $('shareFeedback').textContent = '已保存结果快照，可复制短码在群内出图或导入。';
  } catch (err) {
    $('shareFeedback').textContent = err?.message || String(err);
  } finally {
    $('share').disabled = false;
  }
};
$('copy').onclick = () => copyText($('code').textContent, '已复制竞技场分享码。');
$('recommend').onclick = () => copyText('竞技场推荐添加 ' + $('code').textContent, '已复制推荐指令，请在群里发送给 Bot。');

$('image').onclick = async () => {
  if (!latestSim?.snapshot) return;
  $('image').disabled = true;
  try {
    await resultsView.drawSnapshotCanvas(latestSim.snapshot, latestSim.idolId);
    modals.openDialog($('imageDialog'));
  } finally {
    $('image').disabled = false;
  }
};

$('importForm').onsubmit = async (e) => {
  e.preventDefault();
  const code = $('importCode').value.trim().toLowerCase();
  if (!/^a[0-9a-f]{10}$/.test(code)) {
    const errMsg = '请输入以 a 开头的竞技场短码。';
    $('shareStatus').textContent = errMsg;
    showArenaToast(errMsg, { tone: 'warn' });
    return;
  }
  const runId = ++importRunId;
  const submitBtn = $('importForm')?.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  $('shareStatus').textContent = '正在加载短码快照…';
  try {
    const snapshot = await api('/api/snapshots/' + code);
    if (runId !== importRunId) return;
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.result) {
      throw new Error('短码快照数据无效。');
    }
    stopActiveWorker();
    abortManualPlay({ resetPanel: true });
    const cfg = snapshot.loadout || {};
    const resolved = resolveSnapshotContestStage(snapshot, Stages.getAll());
    const st = resolved.matchedStage;

    if (st) {
      applyLoadoutObj({
        stageId: st.id,
        enterPercents: false,
        supportBonus: cfg.supportBonus,
        params: cfg.params,
        pItemIds: cfg.pItemIds,
        skillCardIdGroups: cfg.skillCardIdGroups,
        customizationGroups: cfg.customizationGroups,
      });
      const activeCfg = computeStageConfig();
      latestSim = {
        stageObj: st,
        fullLoadout: buildLoadoutObj(),
        config: activeCfg,
        idolId: activeCfg?.idol?.idolId || 0,
        rawResult: snapshot.result,
        snapshot,
      };
      resultsView.renderAutoResult(latestSim);
      $('code').textContent = code;
      $('shareBox').hidden = false;
      const okMsg = resolved.matchedBy === 'season_stage'
        ? `已按赛季舞台（${formatStageTitle(st)}）自动匹配并还原编成、加豆与结果。`
        : '已用短码还原原始编成、加豆与结果。';
      $('shareStatus').textContent = okMsg;
      showArenaToast(okMsg);
    } else {
      const fallbackStage = resolved.fallbackStageObj;
      let snapshotIdolId = 0;
      try {
        snapshotIdolId = new IdolConfig({
          params: cfg.params || [2700, 2000, 800, 50],
          supportBonus: cfg.supportBonus ?? 0.1,
          pItemIds: cfg.pItemIds || [0, 0, 0, 0],
          skillCardIdGroups: cfg.skillCardIdGroups || [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
          customizationGroups: cfg.customizationGroups || [[{}, {}, {}, {}, {}, {}], [{}, {}, {}, {}, {}, {}]],
        }).idolId || 0;
      } catch {}
      latestSim = {
        stageObj: fallbackStage,
        fullLoadout: safeClone(cfg),
        config: null,
        idolId: snapshotIdolId,
        rawResult: snapshot.result,
        snapshot,
      };
      resultsView.renderAutoResult(latestSim);
      $('code').textContent = code;
      $('shareBox').hidden = false;
      const warnMsg = `本地尚未收录「${formatStageTitle(fallbackStage)}」（可能为新赛季舞台），已仅展示短码快照跑分结果，未覆盖左侧当前编成。`;
      $('shareStatus').textContent = warnMsg;
      showArenaToast(warnMsg, { tone: 'warn', duration: 4200 });
    }
  } catch (err) {
    if (runId !== importRunId) return;
    const errMsg = err?.message || String(err);
    $('shareStatus').textContent = errMsg;
    showArenaToast(errMsg, { tone: 'error' });
  } finally {
    if (runId === importRunId && submitBtn) {
      submitBtn.disabled = false;
    }
  }
};

window.addEventListener('pagehide', () => {
  stopActiveWorker();
  stopSuggestWorker('pagehide');
});

// 初始化加载：优先 URL 短码 ?code= -> 其次自定义舞台/Link/单编成参数 -> 否则载入示例编成
const urlParams = new URLSearchParams(location.search);
const sharedCode = urlParams.get('code')?.trim().toLowerCase();
if (sharedCode && /^a[0-9a-f]{10}$/.test(sharedCode)) {
  loadExample();
  $('importCode').value = sharedCode;
  await $('importForm').onsubmit(new Event('submit'));
  if (latestSim && urlParams.get('view') === 'image') $('image').click();
} else {
  let restored = false;
  try {
    const parsedUrl = parseSimulatorUrlParams(urlParams, { defaultStageId, Core });
    if (parsedUrl?.kind === 'link' && parsedUrl.linkLoadouts?.length) {
      linkLoadouts = parsedUrl.linkLoadouts.map((item) => safeClone(item));
      linkIndex = 0;
      applyLoadoutObj(linkLoadouts[0], true);
      restored = true;
    } else if (parsedUrl?.kind === 'single' && parsedUrl.loadout) {
      applyLoadoutObj(parsedUrl.loadout);
      restored = true;
    }
  } catch {
    restored = false;
  }
  if (!restored) loadExample();
}

} // end if (typeof document !== 'undefined')
