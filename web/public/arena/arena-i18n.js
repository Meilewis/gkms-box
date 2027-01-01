// 竞技场模拟器简体中文术语、图标与通用工具函数

export const ASSET_VER = '20261229-v26';
export const MAX_BEANS = 3;
export const numFmt = new Intl.NumberFormat('zh-CN');
export const pctFmt = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export const PLAN_LABELS = {
  sense: '感性',
  logic: '理性',
  anomaly: '非凡',
  free: '不限流派',
};

export const PLAN_BADGE_LABELS = {
  sense: '感性 Sense',
  logic: '理性 Logic',
  anomaly: '非凡 Anomaly',
  free: '不限流派',
};

export const STAGE_TYPE_LABELS = {
  contest: '竞技场',
  linkContest: 'Link Contest',
  event: '活动',
  idolRoad: 'Idol Road',
  produceExam: '培育考试',
  custom: '自定义',
};

export const RARITY_RANK = { L: 5, SSR: 4, SR: 3, R: 2, N: 1, T: 0 };

export const SOURCE_LABELS = {
  produce: '育成',
  pIdol: '固有',
  support: '支援',
  default: '基本',
};

export const CUST_ZH_MAP = {
  'やる気+': '干劲+',
  'やる気追加': '追加干劲',
  '全力値+': '全力值+',
  '全力値追加': '追加全力值',
  '好印象+': '好印象+',
  '好印象追加': '追加好印象',
  '好調+': '好调+',
  '好調追加': '追加好调',
  '消費体力減少追加': '追加减耗',
  '消費体力減少+': '减耗+',
  '絶好調+': '绝好调+',
  '絶好調追加': '追加绝好调',
  '集中+': '集中+',
  '集中追加': '追加集中',
  'コスト値-': '消耗降低',
  'やる気コスト値-': '干劲消耗-',
  '体力消費コスト値-': '体力消耗-',
  '全力値コスト値-': '全力消耗-',
  '好印象コスト値-': '好印象消耗-',
  '好調コスト値-': '好调消耗-',
  '絶好調コスト値-': '绝好调消耗-',
  '集中コスト値-': '集中消耗-',
  'スキルカード使用数+': '出牌次数+',
  'スキルカード強化追加': '追加手牌强化',
  'レッスン中1回の制限削除': '移除限1次',
  '保留追加': '追加保留',
  '効果変更': '效果变更',
  '効果追加': '追加效果',
  '強気+': '强气+',
  '強気追加': '追加强气',
  '成長変更': '成长变更',
  '成長追加': '追加成长',
  '持続効果+': '持续效果+',
  '条件変更': '条件变更',
  '条件変更(好調)': '条件变更(好调)',
  '条件変更(集中)': '条件变更(集中)',
  '温存+': '温存+',
  '温存追加': '追加温存',
  '開始時手札に入る': '开局上手',
  '元気+': '元气+',
  '元気追加': '追加元气',
  'パラメータ+': '得分+',
  'パラメータ上昇回数+': '得分次数+',
  'パラメータ追加': '追加得分',
  'やる気分パラメータ+': '干劲倍率得分+',
  'やる気分パラメータ追加': '追加干劲得分',
  '元気分パラメータ+': '元气倍率得分+',
  '元気分パラメータ追加': '追加元气得分',
  '好印象分パラメータ+': '好印象倍率得分+',
  '好印象分パラメータ追加': '追加好印象得分',
};

export const STAGE_FIELD_ZH = {
  turnsRemaining: '剩余回合',
  cardUsesRemaining: '出牌次数',
  stamina: '体力',
  genki: '元气',
  score: '分数',
  goodConditionTurns: '好调',
  perfectConditionTurns: '绝好调',
  concentration: '集中',
  goodImpressionTurns: '好印象',
  motivation: '干劲',
  prideTurns: 'Pride',
  cumulativeFullPowerCharge: '累计全力值',
  strengthTimes: '强气次数',
  preservationTimes: '温存次数',
  leisureTimes: '悠闲次数',
  fullPowerTimes: '全力次数',
  stanceChangedTimes: '指针变更',
  stance: '指针',
  fullPowerCharge: '全力值',
  lockStanceTurns: '指针固定',
  enthusiasm: '热意',
  enthusiasmExtensionTurns: '热意延长',
  enthusiasmBonus: '热意增加',
  halfCostTurns: '体耗减半',
  doubleCostTurns: '体耗翻倍',
  doubleBuffCostTurns: '强化体耗翻倍',
  costReduction: '体耗减小',
  costIncrease: '体耗增加',
  doubleCardEffectCards: '效果额外发动',
  nullifyGenkiTurns: '元气无效',
  nullifyDebuff: '免疫负面',
  poorConditionTurns: '不调',
  nullifyCostCards: '免体耗',
  nullifyCostActiveCards: 'A卡免体耗',
  noActiveTurns: '禁A卡',
  noMentalTurns: '禁M卡',
  noGoodConditionTurnsTurns: '禁好调卡',
  noConcentrationTurns: '禁集中卡',
  noGoodImpressionTurnsTurns: '禁好印象卡',
  noMotivationTurns: '禁干劲卡',
  noStrengthTurns: '禁强气卡',
  noFullPowerChargeTurns: '禁全力值卡',
  noCardUseTurns: '禁出牌',
  uneaseTurns: '不安',
  timidity: '弱气',
  metamorphosis: '蜕变',
  metamorphosisPreparation: '蜕变(准备)',
  metamorphosisPerformance: '蜕变(展现)',
  scoreBuff: '得分加成',
  scoreDebuff: '得分降低',
  goodImpressionTurnsBuff: '好印象加成',
  goodImpressionTurnsEffectBuff: '好印象强化',
  motivationBuff: '干劲加成',
  goodConditionTurnsBuff: '好调加成',
  concentrationBuff: '集中加成',
  concentrationEffectBuff: '集中强化',
  enthusiasmBuff: '热意加成',
  fullPowerChargeBuff: '全力值加成',
  fullPowerEffectBuff: '全力强化',
  strengthEffectBuff: '强气强化',
  handDecrease: '手牌减少',
};

export const STANCE_ZH = {
  none: '无',
  preservation: '温存 1',
  preservation2: '温存 2',
  leisure: 'のんびり',
  strength: '强气 1',
  strength2: '强气 2',
  fullPower: '全力',
};

export const TURN_TYPE_ZH = {
  vocal: 'Vo',
  dance: 'Da',
  visual: 'Vi',
};

export const INDICATION_ZH = {
  planMismatch: '流派不匹配',
  pIdolMismatch: 'P 偶像不匹配',
  idolMismatch: '偶像不匹配',
  duplicate: '重复唯一卡（会被忽略）',
};

export const DECISION_TITLE_ZH = {
  HOLD_SELECTION: '选择要放入保留区的技能卡',
  MOVE_TO_HAND_SELECTION: '选择要移入手牌的技能卡',
  MOVE_TO_TOP_OF_DECK_SELECTION: '选择要移到牌库顶端的技能卡',
  USE_CARD_FREE_SELECTION: '选择要免费使用的技能卡',
  GROW_SELECTION: '选择要强化的技能卡',
  RANDOM_SELECTION: '选择随机效果命中的技能卡',
  NEW_CARD_SELECTION: '选择随机效果加入的技能卡',
};

export function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function beanCountOf(cust) {
  if (!cust || typeof cust !== 'object') return 0;
  let total = 0;
  for (const v of Object.values(cust)) {
    const n = Number(v);
    if (Number.isSafeInteger(n) && n > 0) total += n;
  }
  return total;
}

export function beanDots(count) {
  return '●'.repeat(count) + '○'.repeat(Math.max(0, MAX_BEANS - count));
}

export function normalizeCustObject(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const lv = Number(v);
    if (Number.isSafeInteger(lv) && lv > 0) out[String(k)] = lv;
  }
  return out;
}

export function custZhName(c11n) {
  if (!c11n) return '';
  return CUST_ZH_MAP[c11n.name] || c11n.name;
}

export function custSummaryText(cust, Customizations) {
  if (!cust) return '无豆（未自定义强化）';
  const parts = Object.entries(cust)
    .filter(([, lv]) => lv > 0)
    .map(([id, lv]) => {
      const def = Customizations.getById(Number(id));
      const label = def ? custZhName(def) : ('#' + id);
      return lv > 1 ? `${label}×${lv}` : label;
    });
  return parts.length ? parts.join(' / ') : '无豆（未自定义强化）';
}

export function formatStageTitle(stage) {
  if (!stage) return '未选择舞台';
  if (stage.id === 'custom' || stage.type === 'custom') {
    const typeName = stage.type && stage.type !== 'custom' ? STAGE_TYPE_LABELS[stage.type] : '';
    return typeName ? `自定义 · ${typeName}` : '自定义舞台';
  }
  if (stage.type === 'contest' || (!stage.type && stage.season != null && stage.stage != null)) {
    return `第 ${stage.season} 赛季 · 第 ${stage.stage} 舞台${stage.preview ? '（预览）' : ''}`;
  }
  if (stage.type === 'linkContest') {
    return `Link 第 ${stage.season} 赛季 · 舞台 ${stage.stage}`;
  }
  if (stage.type === 'produceExam') {
    return `培育考试 · ${stage.name || stage.id}`;
  }
  if (stage.type === 'idolRoad') {
    return `Idol Road · ${stage.name || ('STAGE ' + stage.stage)}`;
  }
  return stage.name || (stage.id != null ? `活动舞台 #${stage.id}` : '未知舞台');
}

export function formatStageShort(stage) {
  if (!stage) return '';
  if (stage.id === 'custom' || stage.type === 'custom') return '自定义';
  if (stage.type === 'contest' || (!stage.type && stage.season != null && stage.stage != null)) {
    return `S${stage.season}-${stage.stage}`;
  }
  if (stage.type === 'linkContest') return `Link ${stage.season}-${stage.stage}`;
  if (stage.type === 'produceExam') return stage.name || '培育考试';
  if (stage.type === 'idolRoad') return `IR ${stage.stage || stage.id}`;
  return stage.name || (stage.id != null ? `#${stage.id}` : '');
}

/**
 * 统一格式化局内技能卡名称（支持传入 cardMap 条目对象或 (id, level)），
 * 确保局内强化（upgradedInStage / supportUpgraded / level === 2 的 ++ 形态）准确显示 `+` 标记。
 */
export function formatRuntimeCardName(entryOrId, levelOrCards, maybeCards) {
  const isEntryObj = entryOrId != null && typeof entryOrId === 'object';
  const SkillCards = isEntryObj ? levelOrCards : maybeCards;
  const id = isEntryObj ? entryOrId.id : entryOrId;
  const level = isEntryObj ? entryOrId.level : levelOrCards;
  const upgradedInRun = isEntryObj ? Boolean(entryOrId.upgradedInStage || entryOrId.supportUpgraded) : false;

  const card = id && SkillCards?.getById ? SkillCards.getById(id) : null;
  if (!card) return id ? `#${id}` : '跳过';
  let name = card.name || `#${id}`;
  if (level === 2) {
    return `${name}+`;
  }
  if (upgradedInRun && !card.upgraded && !name.endsWith('+')) {
    return `${name}+`;
  }
  return name;
}

let toastOpenTimer = null;
let toastCloseTimer = null;

/**
 * 顶部 Top Layer 轻量提示（使用 Popover API，即使原生 <dialog> 处于 showModal 打开态亦不会被遮挡）。
 */
export function showArenaToast(message, { tone = 'info', duration = 2600 } = {}) {
  if (typeof document === 'undefined' || !message) return;
  const node = document.getElementById('arenaToast');
  if (!node) return;

  if (toastOpenTimer) {
    clearTimeout(toastOpenTimer);
    toastOpenTimer = null;
  }
  if (toastCloseTimer) {
    clearTimeout(toastCloseTimer);
    toastCloseTimer = null;
  }

  node.textContent = String(message);
  node.classList.remove('is-open', 'is-closing', 'is-warn', 'is-error');
  if (tone === 'warn') node.classList.add('is-warn');
  else if (tone === 'error') node.classList.add('is-error');

  node.hidden = false;
  try { node.hidePopover?.(); } catch {}
  try { node.showPopover?.(); } catch {}

  void node.offsetWidth;
  node.classList.add('is-open');

  toastOpenTimer = setTimeout(() => {
    toastOpenTimer = null;
    node.classList.remove('is-open');
    node.classList.add('is-closing');
    toastCloseTimer = setTimeout(() => {
      toastCloseTimer = null;
      node.classList.remove('is-closing');
      try { node.hidePopover?.(); } catch {}
      node.hidden = true;
    }, 250);
  }, Math.max(800, Number(duration) || 2600));
}

// 列表图标不设 crossOrigin，避免上游未带 CORS 头时裂图
export function iconImg(kind, id, idolId) {
  const safeId = Number(id);
  const safeIdol = Number(idolId);
  if (!Number.isSafeInteger(safeId) || safeId <= 0) {
    const empty = document.createElement('span');
    empty.hidden = true;
    return empty;
  }
  const validIdol = Number.isSafeInteger(safeIdol) && safeIdol > 0 ? safeIdol : 0;
  const icon = new Image();
  icon.alt = '';
  icon.loading = 'lazy';
  const dir = kind === 'pItem' ? 'p_items' : kind === 'pDrink' ? 'p_drinks' : kind === 'idol' ? 'idols' : 'skill_cards';
  if (kind === 'idol') {
    icon.src = `https://gkimg.ris.moe/idols/${safeId}.webp`;
    icon.onerror = () => icon.remove();
    return icon;
  }
  const base = `https://gkimg.ris.moe/${dir}/icons/`;
  const first = kind === 'skillCard' && validIdol ? `${safeId}_${validIdol}` : String(safeId);
  const fallbacks = kind === 'skillCard'
    ? [...new Set([first, String(safeId), `${safeId}_6`])].map((n) => `${base}${n}.webp`)
    : [`${base}${safeId}.webp`];
  let idx = 0;
  icon.src = fallbacks[0];
  icon.onerror = () => {
    idx++;
    if (idx < fallbacks.length) icon.src = fallbacks[idx];
    else icon.remove();
  };
  return icon;
}

// Canvas 导出专用：串行加载，CORS 失败优雅降级
export function loadCanvasIcon(kind, id, idolId) {
  const safeId = Number(id);
  const safeIdol = Number(idolId);
  if (!Number.isSafeInteger(safeId) || safeId <= 0) return Promise.resolve(null);
  const validIdol = Number.isSafeInteger(safeIdol) && safeIdol > 0 ? safeIdol : 0;
  const dir = kind === 'pItem' ? 'p_items' : kind === 'pDrink' ? 'p_drinks' : 'skill_cards';
  const base = `https://gkimg.ris.moe/${dir}/icons/`;
  const first = kind === 'skillCard' && validIdol ? `${safeId}_${validIdol}` : String(safeId);
  const urls = kind === 'skillCard'
    ? [...new Set([first, String(safeId), `${safeId}_6`])].map((n) => `${base}${n}.webp`)
    : [`${base}${safeId}.webp`];
  return new Promise((resolve) => {
    let idx = 0;
    const next = () => {
      if (idx >= urls.length) return resolve(null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => { idx++; next(); };
      img.src = urls[idx];
    };
    next();
  });
}
