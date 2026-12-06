import * as Core from './core.bundle.js?v=20261206-v13';
import { previewStages, stageEnvironments } from './stage-environments.js?v=20261206-v13';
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
} from './arena-i18n.js?v=20261206-v13';
import { createModals } from './arena-modals.js?v=20261206-v13';
import { createResultsView } from './arena-results.js?v=20261206-v13';

const $ = (id) => document.getElementById(id);
const {
  Customizations,
  IdolConfig,
  IdolStageConfig,
  PDrinks,
  PItems,
  SkillCards,
  StageConfig,
  StageEngine,
  StagePlayer,
  Stages,
  STRATEGIES,
  COST_RANGES,
  calculateSkillCardCost,
  fixCustomizationGroups,
  getDefaultParams,
  getIndications,
  getStage,
  loadoutFromSearchParams,
  loadoutsFromSearchParams,
  produceExamIdOf,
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

function isValidCustomStageObj(cs) {
  if (!cs || typeof cs !== 'object') return false;
  const tc = cs.turnCounts;
  const cr = cs.criteria;
  if (!tc || typeof tc !== 'object' || !cr || typeof cr !== 'object') return false;
  const totalTurns = (Number(tc.vocal) || 0) + (Number(tc.dance) || 0) + (Number(tc.visual) || 0);
  const totalCrit = (Number(cr.vocal) || 0) + (Number(cr.dance) || 0) + (Number(cr.visual) || 0);
  return totalTurns > 0 && totalCrit > 0;
}

const LINK_PHASES = ['OP', 'MID', 'ED'];
const TURN_CYCLE = ['vocal', 'dance', 'visual'];

const contestStages = Stages.getAll().filter((s) => s.type === 'contest');
const defaultStageId = contestStages[contestStages.length - 1]?.id || 195;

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
let manualAbort = null;
let latestSim = null;
let dragSource = null;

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
    if (isValidCustomStageObj(src.customStage)) {
      nextCustomStage = safeClone(src.customStage);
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
  const stage = sim.stageObj;
  const ld = sim.fullLoadout;
  if (!stage || stage.type !== 'contest' || stage.id === 'custom' || ld.enterPercents || ld.skillCardIdGroups.length !== 2) {
    return null;
  }
  const pItems4 = Array.from({ length: 4 }, (_, i) => ld.pItemIds[i] || 0);
  const cardGroups = ld.skillCardIdGroups.map((g) => Array.from({ length: 6 }, (_, i) => g[i] || 0));
  const names = [
    pItems4.map((id) => (id ? PItems.getById(id)?.name || String(id) : '')),
    ...cardGroups.map((g) => g.map((id) => (id ? SkillCards.getById(id)?.name || String(id) : ''))),
  ];
  const hasBeans = ld.customizationGroups.some((g) => g.some((c) => beanCountOf(c) > 0));
  const snapLoadout = {
    stageId: Number(stage.id),
    params: ld.params.map((n) => Math.max(0, Math.round(n))),
    supportBonus: clampSupportBonus(ld.supportBonus),
    pItemIds: pItems4,
    skillCardIdGroups: cardGroups,
  };
  if (hasBeans) {
    snapLoadout.customizationGroups = ld.customizationGroups.map((g) => g.map((c) => normalizeCustObject(c)));
  }
  return {
    version: 1,
    stage: { season: stage.season, stage: stage.stage },
    loadout: snapLoadout,
    names,
    result: sim.rawResult,
  };
}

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
    if (item.linkLoadouts?.length) {
      linkLoadouts = safeClone(item.linkLoadouts);
      linkIndex = 0;
      applyLoadoutObj(linkLoadouts[0], true);
    } else if (item.loadout) {
      applyLoadoutObj(item.loadout);
    }
    $('status').textContent = `已载入卡组：${item.name || item.stageTitle}`;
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

  // 模式区（Contest 才有 # / % 切换）
  const isContest = stage.type === 'contest';
  $('modeRow').hidden = !isContest;
  $('percentNotice').hidden = isContest;
  if (isContest) {
    $('modeCount').classList.toggle('active', !enterPercents);
    $('modePercent').classList.toggle('active', enterPercents);
    $('modeCount').setAttribute('aria-pressed', String(!enterPercents));
    $('modePercent').setAttribute('aria-pressed', String(enterPercents));
    $('supportBonusWrap').hidden = enterPercents;
  }
  $('supportBonus').disabled = !isContest || enterPercents;

  // 实时倍率显示
  if (config?.typeMultipliers) {
    $('multVo').textContent = Math.round(config.typeMultipliers.vocal * 100) + '%';
    $('multDa').textContent = Math.round(config.typeMultipliers.dance * 100) + '%';
    $('multVi').textContent = Math.round(config.typeMultipliers.visual * 100) + '%';
  } else {
    $('multVo').textContent = '—';
    $('multDa').textContent = '—';
    $('multVi').textContent = '—';
  }

  // 体力计算器可用性（至少有一个识别到 P 偶像）
  const hasPIdol = Boolean(config?.idol?.pIdolId);
  $('calcStaminaBtn').disabled = !hasPIdol;
  $('calcStaminaBtn').title = hasPIdol ? '根据 P 偶像特训/开花/亲爱度计算体力' : '请先放入至少 1 张含偶像指向的固有道具或技能卡';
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

function renderDeck(stage, config) {
  fitPItemSlots();
  const ld = buildLoadoutObj();
  const indications = config ? getIndications(config, ld) : { pItemIndications: [], skillCardIndicationGroups: [] };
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
  const plan = stage.plan === 'free' ? 'anomaly' : stage.plan;
  const pIdolId = plan === 'anomaly' ? 137 : undefined;
  const pool = SkillCards.getAll().filter((c) => c.plan === plan && !c.pIdolId && c.upgraded && c.sourceType !== 'default').reverse();
  const unique = SkillCards.getAll().find((c) => c.pIdolId === pIdolId && pIdolId && c.upgraded);
  const pItem = PItems.getAll().find((it) => it.pIdolId === pIdolId && pIdolId);
  const supItems = PItems.getAll().filter((it) => it.plan === plan && !it.pIdolId && it.sourceType === 'support' && it.mode === 'stage');
  pItemIds = [pItem?.id || 0, ...supItems.slice(0, 3).map((x) => x.id)];
  while (pItemIds.length < 4) pItemIds.push(0);
  skillCardIdGroups = [
    [unique?.id || pool[0]?.id || 0, ...pool.slice(1, 6).map((c) => c.id)],
    pool.slice(6, 12).map((c) => c.id),
  ].map((g) => Array.from({ length: 6 }, (_, i) => g[i] || 0));
  customizationGroups = [
    [{}, {}, {}, {}, {}, {}],
    [{}, {}, {}, {}, {}, {}],
  ];
  renderAll();
}

function stopSuggestWorker() {
  if (!suggestWorker) return;
  try { suggestWorker.terminate(); } catch {}
  suggestWorker = null;
}

// ---------------- 自动模拟 ----------------
function startAutoSimulation() {
  if (activeWorker || previewStage) return;
  manualAbort?.abort();
  manualAbort = null;
  stopSuggestWorker();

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
        const drinkNote = data.plannedPDrinkTurns?.some((t) => t != null)
          ? `（自动规划饮料回合：${data.plannedPDrinkTurns.map((t) => (t ? '第' + t + '回合' : '无')).join(' / ')}）`
          : '';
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
  return new Promise((resolve, reject) => {
    if (!suggestWorker) {
      suggestWorker = new Worker(new URL('./engine.bundle.js?v=' + ASSET_VER, import.meta.url), { type: 'module' });
    }
    const w = suggestWorker;
    const reqId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const cleanup = () => {
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
    };
    const onMsg = ({ data }) => {
      if (data?.type === 'suggestPlays' && data?.requestId === reqId) {
        cleanup();
        if (data.error) reject(new Error(data.error));
        else resolve(data.suggestion || null);
      }
    };
    const onErr = (ev) => {
      cleanup();
      if (suggestWorker === w) stopSuggestWorker();
      reject(new Error(ev?.message || 'AI 推荐引擎异常'));
    };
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
      cleanup();
      reject(err);
    }
  });
}

async function startManualPlay() {
  if (previewStage) return;
  manualAbort?.abort();
  stopSuggestWorker();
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
        resolve(value);
      };
      const safeReject = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      controller.signal.addEventListener('abort', () => safeReject(new Error('aborted')), { once: true });

      const currentLogs = engine.logger.getLogs(decision.state);
      if (decision.type !== 'CARD_SELECTION') {
        const promptManualChoice = () => {
          if (controller.signal.aborted || settled) return;
          modals.openManualSelectionModal(decision, idolId, safeResolve, () => {
            if (controller.signal.aborted || settled) return;
            // 必选决策被取消关闭时，在面板提供重开入口防止 Promise 永久挂起
            $('empty').hidden = true;
            $('result').hidden = true;
            const host = $('manualPanel');
            host.hidden = false;
            const resumeBanner = el('div', '', 'lib-banner');
            const resumeBtn = el('button', '继续完成当前选卡决策', 'mini-btn');
            resumeBtn.type = 'button';
            resumeBtn.onclick = promptManualChoice;
            resumeBanner.append(el('span', '当前步骤需要完成选卡后才能继续推进：'), resumeBtn);
            host.prepend(resumeBanner);
          });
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
    $(targetId).textContent = okMsg;
  } catch {
    $(targetId).textContent = '请手动复制：' + val;
  }
}

// 事件绑定
$('stageBtn').onclick = () => modals.openStageModal(currentStageObj(), buildLoadoutObj(), (picked) => {
  if (picked.preview) {
    previewStage = picked.preview;
  } else {
    previewStage = null;
    stageId = picked.stageId;
    customStage = picked.customStage || null;
    const st = currentStageObj();
    if (st.type !== 'contest') enterPercents = true;
    const def = getDefaultParams(st);
    if (Array.isArray(def) && def.length === 4 && params.every((v) => !v)) params = def;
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
  });
};

$('clearBeans').onclick = () => {
  customizationGroups = skillCardIdGroups.map(() => [{}, {}, {}, {}, {}, {}]);
  renderAll();
};
$('clearAll').onclick = () => {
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
$('example').onclick = loadExample;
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
  $('status').textContent = res?.ok === false
    ? res.error
    : '已将当前编成收藏至「历史 / 卡组库 → 已保存」，随时可一键载入。';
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
  const rel = getSimulatorUrl(buildLoadoutObj(), linkLoadouts || []);
  const qs = rel.includes('?') ? rel.slice(rel.indexOf('?')) : '';
  const full = `${location.origin}${location.pathname}${qs}`;
  copyText(full, '已复制完整编成链接（打开即可直接还原编成与加豆）。', 'status');
};

$('stratAuto').onclick = () => { simStrategy = 'auto'; renderRunControls(); };
$('stratManual').onclick = () => { simStrategy = 'manual'; renderRunControls(); };

$('editor').onsubmit = (e) => {
  e.preventDefault();
  if (simStrategy === 'manual') startManualPlay();
  else startAutoSimulation();
};

$('cancel').onclick = () => {
  activeWorker?.terminate();
  activeWorker = null;
  $('cancel').hidden = true;
  $('progress').hidden = true;
  renderRunControls();
  $('status').textContent = '已取消模拟';
};

$('share').onclick = async () => {
  if (!latestSim || $('share').disabled) return;
  const snapshot = buildSnapshotForShare(latestSim);
  if (!snapshot) {
    $('shareFeedback').textContent = '群聊短码仅支持标准竞技场（# 数值模式、2 行编成），当前模式请点页面上方「复制编成 URL」分享。';
    return;
  }
  $('share').disabled = true;
  $('shareFeedback').textContent = '正在保存结果快照…';
  try {
    const { code } = await api('/api/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    });
    $('code').textContent = code;
    $('shareBox').hidden = false;
    $('shareFeedback').textContent = '已保存结果快照，可复制短码在群内出图或导入。';
  } catch (err) {
    $('shareFeedback').textContent = err.message;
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
    $('shareStatus').textContent = '请输入以 a 开头的竞技场短码。';
    return;
  }
  try {
    const snapshot = await api('/api/snapshots/' + code);
    const cfg = snapshot.loadout;
    const st = Stages.getById(cfg.stageId);
    if (st) {
      applyLoadoutObj({
        stageId: cfg.stageId,
        enterPercents: false,
        supportBonus: cfg.supportBonus,
        params: cfg.params,
        pItemIds: cfg.pItemIds,
        skillCardIdGroups: cfg.skillCardIdGroups,
        customizationGroups: cfg.customizationGroups,
      });
    }
    latestSim = {
      stageObj: st || snapshot.stage,
      fullLoadout: buildLoadoutObj(),
      config: computeStageConfig(),
      idolId: computeStageConfig()?.idol?.idolId || 0,
      rawResult: snapshot.result,
      snapshot,
    };
    resultsView.renderAutoResult(latestSim);
    $('code').textContent = code;
    $('shareBox').hidden = false;
    $('shareStatus').textContent = st ? '已用短码还原原始编成、加豆与结果。' : '已还原结果（当前引擎无该舞台配置）。';
  } catch (err) {
    $('shareStatus').textContent = err.message;
  }
};

// 初始化加载：优先 URL 短码 ?code= -> 其次 Link Contest ?loadout= -> 其次单编成参数 -> 否则载入示例编成
const urlParams = new URLSearchParams(location.search);
const sharedCode = urlParams.get('code')?.trim().toLowerCase();
if (sharedCode && /^a[0-9a-f]{10}$/.test(sharedCode)) {
  loadExample();
  $('importCode').value = sharedCode;
  await $('importForm').onsubmit(new Event('submit'));
  if (latestSim && urlParams.get('view') === 'image') $('image').click();
} else if (urlParams.has('loadout') && typeof loadoutsFromSearchParams === 'function') {
  try {
    const parsedList = loadoutsFromSearchParams(urlParams);
    if (Array.isArray(parsedList) && parsedList.length) {
      linkLoadouts = parsedList.map((item) => safeClone(item));
      linkIndex = 0;
      applyLoadoutObj(linkLoadouts[0], true);
    } else {
      loadExample();
    }
  } catch {
    loadExample();
  }
} else if (urlParams.has('cards') || urlParams.has('stage') || urlParams.has('items')) {
  try {
    const parsed = loadoutFromSearchParams(urlParams);
    applyLoadoutObj(parsed);
  } catch {
    loadExample();
  }
} else {
  loadExample();
}
