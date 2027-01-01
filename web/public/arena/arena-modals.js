import {
  MAX_BEANS,
  PLAN_LABELS,
  PLAN_BADGE_LABELS,
  RARITY_RANK,
  SOURCE_LABELS,
  STAGE_TYPE_LABELS,
  STAGE_FIELD_ZH,
  STANCE_ZH,
  DECISION_TITLE_ZH,
  el,
  beanCountOf,
  custZhName,
  formatRuntimeCardName,
  formatStageTitle,
  iconImg,
  pctFmt,
  showArenaToast,
} from './arena-i18n.js?v=20261229-v26';

const TRUE_END_SCENARIOS = [
  ['hajime', '初'],
  ['nia', 'N.I.A'],
  ['hif', 'H.I.F'],
];
const AFFECTION_RANGES = [
  { value: 0, label: '0–21' },
  { value: 22, label: '22–24' },
  { value: 37, label: '25–37' },
];
const SENSEI_LEVELS = [
  { value: 0, label: '未编入' },
  { value: 1, label: 'Lv 1–24 (+4)' },
  { value: 25, label: 'Lv 25–39 (+5)' },
  { value: 40, label: 'Lv 40–44 (+6)' },
  { value: 45, label: 'Lv 45–49 (+7)' },
  { value: 50, label: 'Lv 50–54 (+8)' },
  { value: 60, label: 'Lv 55–60 (+9)' },
];

export const MANUAL_STANDARD_MAX_HAND = 5;

export function sortCandidatePIdols(list, preferredPlan = 'free') {
  return [...(list || [])].sort((a, b) => {
    const ra = RARITY_RANK[a.rarity] ?? 0;
    const rb = RARITY_RANK[b.rarity] ?? 0;
    if (ra !== rb) return rb - ra;
    if (preferredPlan && preferredPlan !== 'free') {
      const ma = a.plan === preferredPlan ? 1 : 0;
      const mb = b.plan === preferredPlan ? 1 : 0;
      if (ma !== mb) return mb - ma;
    }
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
}

/**
 * 为体力计算器解析各回忆槽位的 P 偶像卡：
 * - 当副回忆（idx > 0）未放第 2 张固有技能卡导致 pIdolId 为空时，自动继承同角色的候选 SSR P 偶像卡；
 * - 当主回忆也未放任何专属道具/固有卡时，按舞台流派提供默认候选角色与 P 偶像卡，彻底告别死胡同。
 */
export function resolveStaminaMemories(
  rawMemories,
  allPIdols,
  stagePlan = 'free',
  getAvailableTrueEndScenarios = () => [],
  getMemoryStaminaBreakdown = null
) {
  const usable = Array.isArray(allPIdols) && allPIdols.length
    ? (allPIdols.filter((p) => !p.preview).length ? allPIdols.filter((p) => !p.preview) : allPIdols)
    : [];
  const hasNativeStamina = (p) => (typeof getMemoryStaminaBreakdown === 'function'
    ? Boolean(getMemoryStaminaBreakdown({ pIdol: p }))
    : Number(p?.id) > 0 && Number(p?.id) <= 150 && ![131, 132, 133].includes(Number(p?.id)));
  const rankCandidates = (list, plan) => {
    const sorted = sortCandidatePIdols(list, plan);
    return [
      ...sorted.filter((p) => hasNativeStamina(p)),
      ...sorted.filter((p) => !hasNativeStamina(p)),
    ];
  };
  const byId = new Map(usable.map((p) => [Number(p.id), p]));
  for (const p of allPIdols || []) {
    if (!byId.has(Number(p.id))) byId.set(Number(p.id), p);
  }

  const slots = Array.isArray(rawMemories) && rawMemories.length
    ? rawMemories
    : [{ index: 0, multiplier: 1, pIdolId: null, hasCards: false }];

  let firstKnown = null;
  for (const m of slots) {
    const pid = Number(m?.pIdolId);
    if (pid && byId.has(pid)) {
      firstKnown = byId.get(pid);
      break;
    }
  }

  const lockedIdol = Boolean(firstKnown);
  const preferredPlan = firstKnown?.plan || stagePlan || 'free';
  let idolId = firstKnown?.idolId || 0;
  if (!idolId) {
    const fallbackPIdol = rankCandidates(usable, preferredPlan)[0];
    idolId = fallbackPIdol?.idolId || 1;
  }

  const sameIdolCards = rankCandidates(
    usable.filter((p) => Number(p.idolId) === Number(idolId)),
    preferredPlan
  );

  const usedPIdolIds = new Set();
  for (const m of slots) {
    const pid = Number(m?.pIdolId);
    if (pid && byId.has(pid)) usedPIdolIds.add(pid);
  }

  const resolved = slots.map((m, i) => {
    const pid = Number(m?.pIdolId);
    let pIdol = pid && byId.has(pid) ? byId.get(pid) : null;
    let autoAssigned = false;

    if (!pIdol) {
      // 优先选择同角色尚未占用且具备体力数据的另一张 SSR P 偶像卡；若无则回退同角色首选 SSR 卡
      pIdol = sameIdolCards.find((p) => !usedPIdolIds.has(Number(p.id)) && p.rarity === 'SSR' && hasNativeStamina(p))
        || sameIdolCards.find((p) => !usedPIdolIds.has(Number(p.id)) && p.rarity === 'SSR')
        || sameIdolCards[0]
        || rankCandidates(usable, preferredPlan)[0]
        || null;
      autoAssigned = Boolean(pIdol);
    }
    if (pIdol) usedPIdolIds.add(Number(pIdol.id));

    const availTe = pIdol ? getAvailableTrueEndScenarios(pIdol) : [];
    const prevSettings = m?.settings && typeof m.settings === 'object' ? m.settings : null;
    const teList = Array.isArray(prevSettings?.trueEndScenarios)
      ? prevSettings.trueEndScenarios.filter((k) => availTe.includes(k))
      : [...availTe];

    return {
      index: m?.index ?? i,
      multiplier: Number.isFinite(Number(m?.multiplier)) ? Number(m.multiplier) : (i > 0 ? 0.2 : 1),
      hasCards: Boolean(m?.hasCards),
      pIdolId: pIdol?.id || null,
      pIdol,
      autoAssigned,
      settings: {
        trainingRank: prevSettings?.trainingRank ?? 6,
        awakeningRank: prevSettings?.awakeningRank ?? 4,
        affectionLevel: prevSettings?.affectionLevel ?? 37,
        trueEndScenarios: teList,
        senseiLevels: Array.isArray(prevSettings?.senseiLevels) && prevSettings.senseiLevels.length === 2
          ? [...prevSettings.senseiLevels]
          : [60, 0],
      },
    };
  });

  return {
    idolId,
    lockedIdol,
    preferredPlan,
    memories: resolved,
  };
}

export function computeStaminaSummary(
  memories,
  { getMemoryStaminaBreakdown, getLoadoutStaminaContributions, PIdols }
) {
  const list = Array.isArray(memories) ? memories : [];
  const allPool = PIdols?.getAll?.() || [];
  const breakdowns = list.map((m) => {
    if (!m?.pIdol) return null;
    const direct = getMemoryStaminaBreakdown({ pIdol: m.pIdol, ...m.settings });
    if (direct) return direct;
    // 若上游静态表暂未录入最新实装 PIdol，回退借用同角色（或同稀有度/流派）已有体力模板估算，避免总和变 null
    const proxy = allPool.find((p) => p.idolId === m.pIdol.idolId && getMemoryStaminaBreakdown({ pIdol: p }))
      || allPool.find((p) => p.rarity === m.pIdol.rarity && p.plan === m.pIdol.plan && getMemoryStaminaBreakdown({ pIdol: p }))
      || allPool.find((p) => getMemoryStaminaBreakdown({ pIdol: p }));
    if (!proxy) return null;
    const fallbackBd = getMemoryStaminaBreakdown({
      pIdol: proxy,
      trainingRank: m.settings?.trainingRank ?? 6,
      awakeningRank: m.settings?.awakeningRank ?? 4,
      affectionLevel: m.settings?.affectionLevel ?? 37,
      trueEndScenarios: proxy.idolId === m.pIdol.idolId ? (m.settings?.trueEndScenarios || []) : [],
      senseiLevels: m.settings?.senseiLevels || [60, 0],
    });
    return fallbackBd ? { ...fallbackBd, estimated: true } : null;
  });
  const contribs = getLoadoutStaminaContributions(
    breakdowns.map((b) => b?.total),
    list.map((m) => m.multiplier)
  );
  const total = !contribs.length || contribs.some((v) => v == null)
    ? null
    : contribs.reduce((a, b) => a + b, 0);
  return { breakdowns, contribs, total };
}

/**
 * 手动推演「设为游戏中手牌」可选数量上限：标准手牌上限 5（允许 0..5 张，且不超过当前手牌+牌堆+弃牌堆总可用牌数）。
 */
export function getManualSetHandLimit(state, S) {
  const totalAvailable = (state?.[S.handCards]?.length || 0)
    + (state?.[S.deckCards]?.length || 0)
    + (state?.[S.discardedCards]?.length || 0);
  return Math.min(MANUAL_STANDARD_MAX_HAND, Math.max(0, totalAvailable));
}

export function createModals(Core, previewStages) {
  const {
    Customizations,
    IdolRoad,
    Idols,
    PDrinks,
    PIdols,
    PItems,
    ProduceExams,
    SkillCards,
    Stages,
    IdolConfig,
    S,
    SET_VALUE_FIELDS,
    HIDDEN_CARD_IDS,
    HIDDEN_ITEM_IDS,
    getProduceExamStage,
    getAvailableTrueEndScenarios,
    getMemoryStaminaBreakdown,
    getLoadoutStaminaContributions,
    deserializeEffectSequence,
    serializeEffectSequence,
  } = Core;

  const hiddenCards = new Set(HIDDEN_CARD_IDS || []);
  const hiddenItems = new Set(HIDDEN_ITEM_IDS || []);
  const allIdols = Idols.getAll();
  const allPIdols = PIdols.getAll();
  const pIdolById = new Map(allPIdols.map((p) => [p.id, p]));
  const idolById = new Map(allIdols.map((i) => [i.id, i]));

  const EXIT_MS = 240;
  const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // ---------------- 统一原生 <dialog> 进退场与焦点归还 ----------------
  const dialogStates = new WeakMap();
  const wiredDialogs = new WeakSet();

  function getDialogState(dialog) {
    let st = dialogStates.get(dialog);
    if (!st) {
      st = { trigger: null, timer: null, backdropDown: false, onDismiss: null };
      dialogStates.set(dialog, st);
    }
    return st;
  }

  function restoreDialogFocus(st) {
    const trigger = st?.trigger;
    st.trigger = null;
    if (document.querySelector('dialog[open]')) return;
    if (trigger && trigger.isConnected && typeof trigger.focus === 'function') {
      try {
        trigger.focus({ preventScroll: true });
      } catch {
        trigger.focus();
      }
    }
  }

  function wireDialog(dialog) {
    if (!dialog || wiredDialogs.has(dialog)) return;
    wiredDialogs.add(dialog);
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeDialog(dialog);
    });
    dialog.addEventListener('close', () => {
      const st = getDialogState(dialog);
      if (st.timer) {
        clearTimeout(st.timer);
        st.timer = null;
      }
      st.backdropDown = false;
      delete dialog.dataset.closing;
      const dismiss = st.onDismiss;
      st.onDismiss = null;
      if (typeof dismiss === 'function') dismiss();
      restoreDialogFocus(st);
    });
    dialog.addEventListener('pointerdown', (e) => {
      const st = getDialogState(dialog);
      if (e.target !== dialog) {
        st.backdropDown = false;
        return;
      }
      const rect = dialog.getBoundingClientRect();
      st.backdropDown =
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom;
    });
    dialog.addEventListener('click', (e) => {
      const st = getDialogState(dialog);
      if (!st.backdropDown) return;
      st.backdropDown = false;
      if (e.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const outside =
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom;
      if (outside) closeDialog(dialog);
    });
  }

  function openDialog(dialog, focusEl, opts = {}) {
    if (!dialog) return;
    wireDialog(dialog);
    const st = getDialogState(dialog);
    if (st.timer) {
      clearTimeout(st.timer);
      st.timer = null;
    }
    st.backdropDown = false;
    st.onDismiss = typeof opts.onDismiss === 'function' ? opts.onDismiss : null;
    delete dialog.dataset.closing;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (active && !dialog.contains(active)) {
      st.trigger = active;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
    if (focusEl && typeof focusEl.focus === 'function') {
      focusEl.focus();
    }
  }

  function closeDialog(dialog, { invokeDismiss = true } = {}) {
    if (!dialog || !dialog.open) return;
    const st = getDialogState(dialog);
    if (!invokeDismiss) st.onDismiss = null;
    if (dialog.dataset.closing === 'true') return;
    st.backdropDown = false;
    const finish = () => {
      st.timer = null;
      delete dialog.dataset.closing;
      if (dialog.open) dialog.close();
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    dialog.dataset.closing = 'true';
    st.timer = setTimeout(finish, EXIT_MS);
  }

  // ---------------- 1. 舞台下拉条与自定义舞台 ----------------
  const stageDropdown = document.getElementById('stageDropdown');
  const stageMenu = document.getElementById('stageDropdownMenu');
  const stageBtn = document.getElementById('stageBtn');
  let stageTab = 'contest';
  let stagePickCb = null;
  let stageCurrent = null;
  let stageLoadout = null;
  let stageCloseTimer = null;

  function closeStageDropdown(restoreFocus = false) {
    if (!stageMenu || stageMenu.hidden || stageMenu.classList.contains('is-closing')) return;
    stageBtn?.setAttribute('aria-expanded', 'false');
    const finish = () => {
      stageCloseTimer = null;
      stageMenu.hidden = true;
      stageMenu.classList.remove('is-open', 'is-closing');
      if (restoreFocus && stageBtn?.isConnected) {
        stageBtn.focus({ preventScroll: true });
      }
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    stageMenu.classList.remove('is-open');
    stageMenu.classList.add('is-closing');
    stageCloseTimer = setTimeout(finish, EXIT_MS);
  }

  document.addEventListener('click', (e) => {
    if (!stageMenu || stageMenu.hidden || stageMenu.classList.contains('is-closing')) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
    const inside = path ? path.includes(stageDropdown) : Boolean(stageDropdown && stageDropdown.contains(e.target));
    if (stageDropdown && !inside) closeStageDropdown(false);
  });
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      stageMenu &&
      !stageMenu.hidden &&
      !stageMenu.classList.contains('is-closing') &&
      !document.querySelector('dialog[open]')
    ) {
      e.preventDefault();
      closeStageDropdown(true);
    }
  });

  function groupedStages() {
    const all = Stages.getAll().toSorted((a, b) => {
      if ((b.season || 0) !== (a.season || 0)) return (b.season || 0) - (a.season || 0);
      return (b.id || 0) - (a.id || 0);
    });
    const map = { contest: [], linkContest: [], event: [], idolRoad: [], produceExam: [] };
    for (const s of all) {
      if (map[s.type]) map[s.type].push(s);
    }
    map.produceExam = ProduceExams.getAll().map((exam) => getProduceExamStage(exam.id));
    return map;
  }

  function renderStageDialog() {
    const tabsHost = document.getElementById('stageTabs');
    const bodyHost = document.getElementById('stageModalBody');
    const byType = groupedStages();
    const tabKeys = ['contest', 'linkContest', 'event', 'idolRoad', 'produceExam', 'custom'];

    tabsHost.replaceChildren(...tabKeys.map((key) => {
      const btn = el('button', STAGE_TYPE_LABELS[key], 'filter-chip' + (stageTab === key ? ' active' : ''));
      btn.type = 'button';
      btn.onclick = (e) => {
        e.stopPropagation();
        stageTab = key;
        renderStageDialog();
      };
      return btn;
    }));

    bodyHost.replaceChildren();
    if (stageTab === 'custom') {
      renderCustomStageForm(bodyHost);
      return;
    }

    const listWrap = el('div', '', 'stage-list');
    // 在竞技场标签顶部放入下一赛季预览（如有）
    if (stageTab === 'contest' && previewStages.length) {
      for (const pv of previewStages) {
        if (byType.contest.some((s) => s.season === pv.season && s.stage === pv.stage)) continue;
        const btn = buildStageOptionButton(pv, true);
        listWrap.append(btn);
      }
    }

    let list = byType[stageTab] || [];
    if (stageTab === 'idolRoad' && stageLoadout) {
      try {
        const pIdolId = new IdolConfig(stageLoadout).pIdolId;
        const roadIds = pIdolId ? IdolRoad.getStageIds(pIdolId) : null;
        if (roadIds && roadIds.length) {
          const filtered = list.filter((s) => roadIds.includes(s.id));
          if (filtered.length) list = filtered;
        }
      } catch {}
    }

    if (!list.length) {
      bodyHost.append(el('p', '该分类下暂无可用舞台。', 'sub'));
      return;
    }
    for (const st of list) {
      listWrap.append(buildStageOptionButton(st, false));
    }
    bodyHost.append(listWrap);
  }

  function buildStageOptionButton(st, isPreview) {
    const isSelected = stageCurrent && String(stageCurrent.id) === String(st.id);
    const planKey = ['sense', 'logic', 'anomaly'].includes(st.plan) ? st.plan : 'free';
    const btn = el('button', '', `stage-opt plan-${planKey}` + (isSelected ? ' selected' : ''));
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(isSelected));
    const top = el('div', '', 'stage-opt-top');
    const left = el('div', '', 'stage-opt-left');
    const planLabel = (PLAN_BADGE_LABELS[planKey] || PLAN_LABELS[planKey] || '不限流派') + (isPreview ? ' · 预览' : '');
    left.append(
      el('span', planLabel, `plan-badge plan-${planKey}`),
      el('strong', formatStageTitle(st), 'stage-opt-name')
    );
    const cr = st.criteria && typeof st.criteria === 'object'
      ? [st.criteria.vocal, st.criteria.dance, st.criteria.visual]
      : String(st.criteria || '0.33,0.33,0.34').split(',').map(Number);
    let turnsText = '';
    if (st.turnCounts && typeof st.turnCounts === 'object') {
      turnsText = `${(st.turnCounts.vocal || 0) + (st.turnCounts.dance || 0) + (st.turnCounts.visual || 0)} 回合`;
    } else if (st.totalTurns) {
      turnsText = `${st.totalTurns} 回合`;
    }
    top.append(left, el('span', `Vo ${pctFmt.format(cr[0] || 0)} / Da ${pctFmt.format(cr[1] || 0)} / Vi ${pctFmt.format(cr[2] || 0)}${turnsText ? ' · ' + turnsText : ''}`, 'sub stage-opt-meta'));
    const bar = el('div', '', 'criteria mini-criteria');
    cr.forEach((w) => {
      const s = el('span', '');
      s.style.flexGrow = Number(w) || 0.01;
      bar.append(s);
    });
    btn.append(top, bar);
    btn.onclick = () => {
      closeStageDropdown();
      stagePickCb?.(isPreview ? { preview: st } : { stageId: st.id });
    };
    return btn;
  }

  function renderCustomStageForm(container) {
    const init = stageCurrent && stageCurrent.id === 'custom'
      ? stageCurrent
      : {
          type: 'contest',
          plan: 'free',
          turnCounts: { vocal: 4, dance: 4, visual: 4 },
          firstTurns: { vocal: 0.34, dance: 0.33, visual: 0.33 },
          criteria: { vocal: 0.4, dance: 0.3, visual: 0.3 },
          linkTurnCounts: [4, 4, 4],
          effects: [],
        };

    const form = el('form', '', 'custom-stage-form');
    const typeSel = el('select');
    for (const [k, label] of [['contest', '竞技场'], ['linkContest', 'Link Contest'], ['event', '活动']]) {
      typeSel.add(new Option(label, k));
    }
    typeSel.value = ['contest', 'linkContest', 'event'].includes(init.type) ? init.type : 'contest';

    const planSel = el('select');
    for (const [k, label] of Object.entries(PLAN_LABELS)) planSel.add(new Option(label, k));
    planSel.value = init.plan || 'free';

    const row1 = el('div', '', 'custom-grid-2');
    const lType = el('label', '舞台类型');
    lType.append(typeSel);
    const lPlan = el('label', '推荐流派');
    lPlan.append(planSel);
    row1.append(lType, lPlan);

    function tripleInputs(title, values, step = '1', min = '0') {
      const wrap = el('div', '', 'custom-triple');
      wrap.append(el('span', title, 'sub'));
      const grid = el('div', '', 'custom-grid-3');
      const inputs = {};
      for (const [k, lb, cls] of [['vocal', 'Vo', 'vo'], ['dance', 'Da', 'da'], ['visual', 'Vi', 'vi']]) {
        const lab = el('label', lb, cls);
        const inp = el('input');
        inp.type = 'number';
        inp.step = step;
        inp.min = min;
        inp.value = values?.[k] ?? 0;
        lab.append(inp);
        grid.append(lab);
        inputs[k] = inp;
      }
      wrap.append(grid);
      return { wrap, inputs };
    }

    const tc = tripleInputs('各属性回合数', init.turnCounts || { vocal: 4, dance: 4, visual: 4 }, '1', '0');
    const ft = tripleInputs('首回合比例（权重）', init.firstTurns || { vocal: 1, dance: 0, visual: 0 }, '0.05', '0');
    const cr = tripleInputs('审查基准（总和建议为 1）', init.criteria || { vocal: 0.4, dance: 0.3, visual: 0.3 }, '0.05', '0');

    const linkWrap = el('div', '', 'custom-triple');
    linkWrap.append(el('span', 'Link 各阶段回合数（OP / MID / ED）', 'sub'));
    const linkGrid = el('div', '', 'custom-grid-3');
    const linkInputs = ['OP', 'MID', 'ED'].map((ph, idx) => {
      const lab = el('label', ph);
      const inp = el('input');
      inp.type = 'number';
      inp.min = '1';
      inp.value = init.linkTurnCounts?.[idx] ?? 4;
      lab.append(inp);
      linkGrid.append(lab);
      return inp;
    });
    linkWrap.append(linkGrid);
    const syncLinkVisibility = () => { linkWrap.hidden = typeSel.value !== 'linkContest'; };
    typeSel.onchange = syncLinkVisibility;
    syncLinkVisibility();

    const effLab = el('label', '场地效果脚本（Gakumas Engine 语法，可留空）');
    const effArea = el('textarea');
    effArea.rows = 4;
    effArea.placeholder = '例如：at:cardUsed[active] { score+=10; limit:3 }';
    try {
      effArea.value = Array.isArray(init.effects) && init.effects.length ? serializeEffectSequence(init.effects) : '';
    } catch {
      effArea.value = '';
    }
    effLab.append(effArea);

    const errBox = el('p', '', 'custom-err');
    const submitBtn = el('button', '应用自定义舞台');
    submitBtn.type = 'submit';

    form.append(row1, tc.wrap, ft.wrap, cr.wrap, linkWrap, effLab, errBox, submitBtn);
    form.onsubmit = (e) => {
      e.preventDefault();
      errBox.textContent = '';
      const turnCounts = {
        vocal: Math.max(0, parseInt(tc.inputs.vocal.value, 10) || 0),
        dance: Math.max(0, parseInt(tc.inputs.dance.value, 10) || 0),
        visual: Math.max(0, parseInt(tc.inputs.visual.value, 10) || 0),
      };
      const totalTurns = turnCounts.vocal + turnCounts.dance + turnCounts.visual;
      if (totalTurns < 1) {
        errBox.textContent = '请至少设置 1 个回合。';
        return;
      }
      const firstTurns = {
        vocal: Math.max(0, parseFloat(ft.inputs.vocal.value) || 0),
        dance: Math.max(0, parseFloat(ft.inputs.dance.value) || 0),
        visual: Math.max(0, parseFloat(ft.inputs.visual.value) || 0),
      };
      const criteria = {
        vocal: Math.max(0, parseFloat(cr.inputs.vocal.value) || 0),
        dance: Math.max(0, parseFloat(cr.inputs.dance.value) || 0),
        visual: Math.max(0, parseFloat(cr.inputs.visual.value) || 0),
      };
      const linkTurnCounts = linkInputs.map((i) => Math.max(1, parseInt(i.value, 10) || 1));
      if (typeSel.value === 'linkContest' && linkTurnCounts.reduce((a, b) => a + b, 0) !== totalTurns) {
        errBox.textContent = `Link 各阶段回合之和必须等于总回合数（当前 ${totalTurns}）。`;
        return;
      }
      let effects = [];
      const rawEff = effArea.value.trim();
      if (rawEff) {
        try {
          effects = deserializeEffectSequence(rawEff);
          if (!Array.isArray(effects)) throw new Error('未能解析出有效效果');
        } catch (err) {
          errBox.textContent = '场地效果语法错误：' + (err?.message || String(err));
          return;
        }
      }
      const contestList = Stages.getAll().filter((s) => s.type === 'contest');
      const latestSeason = Math.max(58, ...contestList.map((s) => Number(s.season) || 0));
      closeStageDropdown();
      stagePickCb?.({
        stageId: 'custom',
        customStage: {
          id: 'custom',
          type: typeSel.value,
          plan: planSel.value,
          season: latestSeason,
          turnCounts,
          firstTurns,
          criteria,
          linkTurnCounts: typeSel.value === 'linkContest' ? linkTurnCounts : [],
          effects,
        },
      });
    };
    container.append(form);
  }

  function openStageModal(currentStage, loadout, onPick) {
    if (stageMenu && !stageMenu.hidden && !stageMenu.classList.contains('is-closing')) {
      closeStageDropdown(false);
      return;
    }
    if (stageCloseTimer) {
      clearTimeout(stageCloseTimer);
      stageCloseTimer = null;
    }
    stageCurrent = currentStage;
    stageLoadout = loadout;
    stagePickCb = onPick;
    stageTab = currentStage?.id === 'custom' ? 'custom' : (currentStage?.type || 'contest');
    renderStageDialog();
    stageMenu.classList.remove('is-closing', 'is-open');
    stageMenu.hidden = false;
    void stageMenu.offsetWidth;
    stageMenu.classList.add('is-open');
    stageBtn?.setAttribute('aria-expanded', 'true');
    const bodyHost = document.getElementById('stageModalBody');
    const selectedEl = bodyHost?.querySelector('.stage-opt.selected');
    if (bodyHost && selectedEl) {
      const top = selectedEl.offsetTop;
      const bottom = top + selectedEl.offsetHeight;
      if (bottom > bodyHost.clientHeight) {
        bodyHost.scrollTop = Math.max(0, top - 8);
      } else {
        bodyHost.scrollTop = 0;
      }
    }
  }

  // ---------------- 2. 选卡 / 选道具 / 选饮料 + 自定义强化（加豆）合一弹窗 ----------------
  const pickerDialog = document.getElementById('picker');
  let pickerState = null;

  function openEntityPicker({ kind, currentId, currentCust, stagePlan, activeIdolId, onPick, onCustomize }) {
    pickerState = {
      kind, // 'skillCard' | 'pItem' | 'pDrink'
      currentId: currentId || 0,
      currentCust: currentCust ? { ...currentCust } : {},
      stagePlan: stagePlan || 'free',
      filterPlan: stagePlan && stagePlan !== 'free' ? stagePlan : 'all',
      filterIdol: activeIdolId || 0,
      filterSource: 'all',
      filterUpgrade: 'all',
      search: '',
      onPick,
      onCustomize,
    };
    document.getElementById('pickerTitle').textContent =
      kind === 'pItem' ? '选择 P 道具' : kind === 'pDrink' ? '选择 P 饮料' : '选择技能卡 & 自定义强化（加豆）';
    const searchInput = document.getElementById('search');
    searchInput.value = '';
    searchInput.oninput = () => {
      pickerState.search = searchInput.value.normalize('NFKC').trim().toLowerCase();
      renderPickerChoices();
    };
    renderPickerCustomizer();
    renderPickerFilters();
    renderPickerChoices();
    openDialog(pickerDialog, searchInput);
  }

  function renderPickerCustomizer() {
    const host = document.getElementById('pickerCustomizer');
    host.replaceChildren();
    if (!pickerState || pickerState.kind !== 'skillCard' || !pickerState.currentId || !pickerState.onCustomize) {
      host.hidden = true;
      return;
    }
    const card = SkillCards.getById(pickerState.currentId);
    const c11nIds = Array.isArray(card?.availableCustomizations) ? card.availableCustomizations : [];
    if (!card || !c11nIds.length) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const totalBeans = beanCountOf(pickerState.currentCust);
    const head = el('div', '', 'picker-cust-head');
    head.append(
      el('strong', `当前卡加豆：${card.name}`),
      el('span', `已用 ${totalBeans} / ${MAX_BEANS} 豆（${totalBeans ? '带豆' : '不带豆'}）`, 'sub')
    );
    const resetBtn = el('button', '清空（不带豆）', 'secondary mini-btn');
    resetBtn.type = 'button';
    resetBtn.disabled = totalBeans === 0;
    resetBtn.onclick = () => {
      pickerState.currentCust = {};
      pickerState.onCustomize({});
      renderPickerCustomizer();
    };
    head.append(resetBtn);
    host.append(head);

    const list = el('div', '', 'cust-list compact');
    for (const cid of c11nIds) {
      const def = Customizations.getById(cid);
      if (!def) continue;
      const lv = Number(pickerState.currentCust[cid]) || 0;
      const row = el('div', '', 'cust-row');
      const info = el('div', '', 'cust-info');
      info.append(el('strong', custZhName(def)), el('span', `${def.name} · 上限 ${def.max} 级`));
      const stepper = el('div', '', 'cust-stepper');
      const minus = el('button', '−', 'secondary');
      minus.type = 'button';
      minus.disabled = lv <= 0;
      minus.onclick = () => {
        if (lv <= 1) delete pickerState.currentCust[cid];
        else pickerState.currentCust[cid] = lv - 1;
        pickerState.onCustomize({ ...pickerState.currentCust });
        renderPickerCustomizer();
      };
      const plus = el('button', '+');
      plus.type = 'button';
      plus.disabled = lv >= def.max || totalBeans >= MAX_BEANS;
      plus.onclick = () => {
        pickerState.currentCust[cid] = lv + 1;
        pickerState.onCustomize({ ...pickerState.currentCust });
        renderPickerCustomizer();
      };
      stepper.append(minus, el('b', `${lv}/${def.max}`), plus);
      row.append(info, stepper);
      list.append(row);
    }
    host.append(list);
  }

  function renderPickerFilters() {
    const host = document.getElementById('pickerFilters');
    host.replaceChildren();
    if (!pickerState) return;

    // 1. 流派筛选
    const planGrp = el('div', '', 'filter-group');
    for (const [val, label] of [['all', '全部流派'], ['sense', '感性'], ['logic', '理性'], ['anomaly', '非凡'], ['free', '自由']]) {
      const btn = el('button', label, 'filter-chip' + (pickerState.filterPlan === val ? ' active' : ''));
      btn.type = 'button';
      btn.onclick = () => {
        pickerState.filterPlan = val;
        renderPickerFilters();
        renderPickerChoices();
      };
      planGrp.append(btn);
    }
    host.append(planGrp);

    // 2. 来源筛选（技能卡/道具）
    if (pickerState.kind !== 'pDrink') {
      const srcGrp = el('div', '', 'filter-group');
      const sources = pickerState.kind === 'skillCard'
        ? [['all', '全部来源'], ['produce', '育成'], ['pIdol', '固有'], ['support', '支援'], ['default', '基本卡']]
        : [['all', '全部来源'], ['produce', '育成'], ['pIdol', '固有'], ['support', '支援']];
      for (const [val, label] of sources) {
        const btn = el('button', label, 'filter-chip' + (pickerState.filterSource === val ? ' active' : ''));
        btn.type = 'button';
        btn.onclick = () => {
          pickerState.filterSource = val;
          renderPickerFilters();
          renderPickerChoices();
        };
        srcGrp.append(btn);
      }
      host.append(srcGrp);
    }

    // 3. 强化 / 加豆形态筛选（仅技能卡）
    if (pickerState.kind === 'skillCard') {
      const upGrp = el('div', '', 'filter-group');
      for (const [val, label] of [['all', '全部形态'], ['plus', '仅 + 强化'], ['beanable', '仅可加豆'], ['base', '仅未强化']]) {
        const btn = el('button', label, 'filter-chip' + (pickerState.filterUpgrade === val ? ' active' : ''));
        btn.type = 'button';
        btn.onclick = () => {
          pickerState.filterUpgrade = val;
          renderPickerFilters();
          renderPickerChoices();
        };
        upGrp.append(btn);
      }
      host.append(upGrp);
    }

    // 4. 偶像筛选（全部 15 位偶像，选中后固有卡/固有道具只显示该偶像）
    if (pickerState.kind !== 'pDrink') {
      const idolWrap = el('div', '', 'idol-filter-bar');
      const allBtn = el('button', '全部偶像', 'filter-chip' + (pickerState.filterIdol === 0 ? ' active' : ''));
      allBtn.type = 'button';
      allBtn.onclick = () => {
        pickerState.filterIdol = 0;
        renderPickerFilters();
        renderPickerChoices();
      };
      idolWrap.append(allBtn);
      for (const idol of allIdols) {
        const btn = el('button', '', 'idol-chip' + (pickerState.filterIdol === idol.id ? ' active' : ''));
        btn.type = 'button';
        btn.title = idol.name;
        btn.append(iconImg('idol', idol.id), el('span', idol.name.split(' ').pop()));
        btn.onclick = () => {
          pickerState.filterIdol = pickerState.filterIdol === idol.id ? 0 : idol.id;
          renderPickerFilters();
          renderPickerChoices();
        };
        idolWrap.append(btn);
      }
      host.append(idolWrap);
    }
  }

  function renderPickerChoices() {
    if (!pickerState) return;
    const { kind, filterPlan, filterIdol, filterSource, filterUpgrade, search, currentId } = pickerState;
    let rawList = kind === 'pItem'
      ? PItems.getAll().filter((x) => !hiddenItems.has(x.id) && x.mode === 'stage')
      : kind === 'pDrink'
        ? PDrinks.getAll()
        : SkillCards.getAll().filter((x) => !hiddenCards.has(x.id));

    const filtered = rawList.filter((item) => {
      if (filterPlan !== 'all') {
        if (filterPlan === 'free') {
          if (item.plan !== 'free') return false;
        } else if (item.plan && item.plan !== 'free' && item.plan !== filterPlan) {
          return false;
        }
      }
      if (kind !== 'pDrink' && filterSource !== 'all' && item.sourceType !== filterSource) return false;
      if (kind !== 'pDrink' && filterIdol && item.pIdolId) {
        const pi = pIdolById.get(Number(item.pIdolId));
        if (pi && pi.idolId !== filterIdol) return false;
      }
      if (kind === 'skillCard') {
        if (filterUpgrade === 'plus' && !item.upgraded) return false;
        if (filterUpgrade === 'base' && item.upgraded) return false;
        if (filterUpgrade === 'beanable' && !(Array.isArray(item.availableCustomizations) && item.availableCustomizations.length)) return false;
      }
      if (!search) return true;
      const pi = item.pIdolId ? pIdolById.get(Number(item.pIdolId)) : null;
      const idol = pi ? idolById.get(pi.idolId) : null;
      return (
        String(item.name || '').normalize('NFKC').toLowerCase().includes(search) ||
        (pi?.title && pi.title.normalize('NFKC').toLowerCase().includes(search)) ||
        (idol?.name && idol.name.normalize('NFKC').toLowerCase().includes(search)) ||
        (item.rarity && item.rarity.toLowerCase() === search) ||
        String(item.id) === search
      );
    });

    // 排序：选中特定偶像时将其固有卡置顶，再按稀有度、+形态、ID 降序
    filtered.sort((a, b) => {
      if (filterIdol) {
        const aSig = a.sourceType === 'pIdol' ? 1 : 0;
        const bSig = b.sourceType === 'pIdol' ? 1 : 0;
        if (aSig !== bSig) return bSig - aSig;
      }
      const ra = RARITY_RANK[a.rarity] ?? 0;
      const rb = RARITY_RANK[b.rarity] ?? 0;
      if (ra !== rb) return rb - ra;
      if (Boolean(a.upgraded) !== Boolean(b.upgraded)) return a.upgraded ? -1 : 1;
      return b.id - a.id;
    });

    document.getElementById('pickerCount').textContent = `共 ${filtered.length} 项（无截断，全部可浏览）`;

    const frag = document.createDocumentFragment();
    const clearBtn = el('button', '清空此槽', 'secondary choice-clear');
    clearBtn.type = 'button';
    clearBtn.onclick = () => {
      pickerState.onPick(0);
      closeDialog(pickerDialog);
    };
    frag.append(clearBtn);

    filtered.forEach((item, idx) => {
      const deferClass = idx >= 16 ? ' is-deferred' : '';
      const btn = el('button', '', 'secondary' + (item.id === currentId ? ' choice-selected' : '') + deferClass);
      btn.type = 'button';
      const pi = item.pIdolId ? pIdolById.get(Number(item.pIdolId)) : null;
      btn.append(iconImg(kind, item.id, pi?.idolId || filterIdol), el('span', item.name));
      const tags = el('div', '', 'choice-tags');
      if (item.rarity) tags.append(el('span', item.rarity, 'choice-tag'));
      if (item.sourceType && SOURCE_LABELS[item.sourceType]) {
        tags.append(el('span', SOURCE_LABELS[item.sourceType], 'choice-tag'));
      }
      if (Array.isArray(item.availableCustomizations) && item.availableCustomizations.length) {
        tags.append(el('span', '可加豆', 'choice-tag bean'));
      }
      if (tags.childElementCount) btn.append(tags);
      if (pi) {
        const idol = idolById.get(pi.idolId);
        btn.append(el('span', `${idol?.name || ''} ${pi.title}`.trim(), 'choice-sub'));
      }
      btn.onclick = () => {
        pickerState.onPick(item.id);
        closeDialog(pickerDialog);
      };
      frag.append(btn);
    });
    document.getElementById('choices').replaceChildren(frag);
  }

  // ---------------- 3. 体力计算器弹窗 ----------------
  const staminaDialog = document.getElementById('staminaDialog');
  let staminaCtx = null;

  function openStaminaModal(memories, onApply, { stagePlan = 'free' } = {}) {
    const resolved = resolveStaminaMemories(
      memories,
      allPIdols,
      stagePlan,
      getAvailableTrueEndScenarios,
      getMemoryStaminaBreakdown
    );
    staminaCtx = {
      idolId: resolved.idolId,
      lockedIdol: resolved.lockedIdol,
      preferredPlan: resolved.preferredPlan,
      stagePlan,
      memories: resolved.memories,
      activeTab: 0,
      onApply,
    };
    renderStaminaModal();
    openDialog(staminaDialog);
  }

  function reassignIdolForStaminaCtx(nextIdolId) {
    if (!staminaCtx) return;
    const targetIdolId = Number(nextIdolId) || staminaCtx.idolId;
    const rawFromCurrent = staminaCtx.memories.map((m) => ({
      index: m.index,
      multiplier: m.multiplier,
      hasCards: m.hasCards,
      pIdolId: null,
      settings: {
        trainingRank: m.settings.trainingRank,
        awakeningRank: m.settings.awakeningRank,
        affectionLevel: m.settings.affectionLevel,
        senseiLevels: [...m.settings.senseiLevels],
      },
    }));
    const sameIdolPool = allPIdols.filter((p) => Number(p.idolId) === targetIdolId);
    const resolved = resolveStaminaMemories(
      rawFromCurrent,
      sameIdolPool.length ? sameIdolPool : allPIdols,
      staminaCtx.stagePlan,
      getAvailableTrueEndScenarios,
      getMemoryStaminaBreakdown
    );
    staminaCtx.idolId = targetIdolId;
    staminaCtx.memories = resolved.memories.map((m) => ({ ...m, autoAssigned: false }));
  }

  function renderStaminaModal() {
    const body = document.getElementById('staminaBody');
    body.replaceChildren();
    if (!staminaCtx) return;
    const { memories, activeTab, onApply } = staminaCtx;

    if (memories.length > 1) {
      const tabs = el('div', '', 'filter-group');
      memories.forEach((m, i) => {
        const label = m.index === 0 ? '主回忆' : m.index === 1 ? '副回忆' : `回忆 ${m.index + 1}`;
        const btn = el('button', `${label} (${Math.round(m.multiplier * 100)}%)`, 'filter-chip' + (activeTab === i ? ' active' : ''));
        btn.type = 'button';
        btn.onclick = () => {
          staminaCtx.activeTab = i;
          renderStaminaModal();
        };
        tabs.append(btn);
      });
      body.append(tabs);
    }

    const { breakdowns, total } = computeStaminaSummary(memories, {
      getMemoryStaminaBreakdown,
      getLoadoutStaminaContributions,
      PIdols,
    });

    const cur = memories[activeTab];
    const curBd = breakdowns[activeTab];
    const activeIdolId = cur?.pIdol?.idolId || staminaCtx.idolId || allIdols[0]?.id || 1;

    // 顶部角色与同角色 P 偶像卡选择器（支持副回忆切换 SSR/SR/R P 卡，也支持无专属卡编成直接手动选角）
    const pickerBar = el('div', '', 'stamina-picker-grid');
    const idolLab = el('label', staminaCtx.lockedIdol ? '当前角色（可切换）' : '选择角色（编成未含专属卡）');
    const idolSel = el('select');
    idolSel.setAttribute('aria-label', '选择体力计算角色');
    for (const idol of allIdols) {
      idolSel.add(new Option(idol.name, String(idol.id)));
    }
    idolSel.value = String(activeIdolId);
    idolSel.onchange = () => {
      reassignIdolForStaminaCtx(Number(idolSel.value));
      renderStaminaModal();
    };
    idolLab.append(idolSel);

    const candidateCards = sortCandidatePIdols(
      allPIdols.filter((p) => !p.preview && Number(p.idolId) === Number(activeIdolId)),
      staminaCtx.preferredPlan
    );
    const cardLab = el('label', cur?.index > 0 ? '副回忆使用的 P 偶像卡' : '主回忆使用的 P 偶像卡');
    const cardSel = el('select');
    cardSel.setAttribute('aria-label', '选择该回忆使用的 P 偶像卡');
    for (const p of candidateCards) {
      const planText = PLAN_LABELS[p.plan] || p.plan || '';
      cardSel.add(new Option(`[${p.rarity}] ${p.title}${planText ? ' · ' + planText : ''}`, String(p.id)));
    }
    if (cur?.pIdolId) cardSel.value = String(cur.pIdolId);
    cardSel.onchange = () => {
      const nextPIdol = pIdolById.get(Number(cardSel.value)) || null;
      if (cur && nextPIdol) {
        cur.pIdolId = nextPIdol.id;
        cur.pIdol = nextPIdol;
        cur.autoAssigned = false;
        const availTe = getAvailableTrueEndScenarios(nextPIdol);
        cur.settings.trueEndScenarios = cur.settings.trueEndScenarios.filter((k) => availTe.includes(k));
        renderStaminaModal();
      }
    };
    cardLab.append(cardSel);
    pickerBar.append(idolLab, cardLab);
    body.append(pickerBar);

    if (cur?.autoAssigned) {
      const noteText = cur.index > 0
        ? '副回忆未放入第 2 张专属固有卡，已自动继承同角色候选 P 偶像（可在上方自由切换 SSR / SR / R 卡面与下方特训阶段）。'
        : '当前编成尚未放入专属固有道具或技能卡，已自动载入候选 P 偶像（可在上方手动切换角色与 P 卡）。';
      body.append(el('p', noteText, 'stamina-auto-note'));
    }

    if (!cur?.pIdol) {
      body.append(el('p', '请选择角色与 P 偶像卡以计算体力。', 'sub'));
    } else {
      const idol = idolById.get(cur.pIdol.idolId);
      const titleRow = el('div', '', 'heading');
      titleRow.append(
        el('strong', `${idol?.name || ''} — [${cur.pIdol.rarity}] ${cur.pIdol.title}`),
        curBd ? el('span', `贡献 ${Math.floor(curBd.total * cur.multiplier)} 体力`, 'tag') : el('span', '暂无数据', 'tag')
      );
      body.append(titleRow);

      if (curBd) {
        const makeChips = (label, opts, currentVal, onChange) => {
          const sec = el('div', '', 'stamina-field');
          sec.append(el('span', label, 'sub'));
          const grp = el('div', '', 'filter-group');
          for (const opt of opts) {
            const btn = el('button', opt.label, 'filter-chip' + (opt.value === currentVal ? ' active' : ''));
            btn.type = 'button';
            btn.onclick = () => { onChange(opt.value); renderStaminaModal(); };
            grp.append(btn);
          }
          sec.append(grp);
          return sec;
        };

        body.append(
          makeChips('特训阶段', Array.from({ length: 8 }, (_, v) => ({ value: v, label: String(v) })), cur.settings.trainingRank, (v) => { cur.settings.trainingRank = v; }),
          makeChips('才能开花阶段', Array.from({ length: 5 }, (_, v) => ({ value: v, label: String(v) })), cur.settings.awakeningRank, (v) => { cur.settings.awakeningRank = v; }),
          makeChips('亲爱度', AFFECTION_RANGES, cur.settings.affectionLevel, (v) => { cur.settings.affectionLevel = v; })
        );

        const teSec = el('div', '', 'stamina-field');
        teSec.append(el('span', '已达成的 True End', 'sub'));
        const teGrp = el('div', '', 'filter-group');
        const availTe = getAvailableTrueEndScenarios(cur.pIdol);
        for (const [key, lb] of TRUE_END_SCENARIOS) {
          const ok = availTe.includes(key);
          const on = cur.settings.trueEndScenarios.includes(key);
          const btn = el('button', lb, 'filter-chip' + (on ? ' active' : ''));
          btn.type = 'button';
          btn.disabled = !ok;
          btn.onclick = () => {
            cur.settings.trueEndScenarios = on
              ? cur.settings.trueEndScenarios.filter((x) => x !== key)
              : [...cur.settings.trueEndScenarios, key];
            renderStaminaModal();
          };
          teGrp.append(btn);
        }
        teSec.append(teGrp);
        body.append(teSec);

        const senseiSec = el('div', '', 'stamina-field');
        senseiSec.append(el('span', '朝里老师支援卡', 'sub'));
        const sGrid = el('div', '', 'custom-grid-2');
        [0, 1].forEach((idx) => {
          const lab = el('label', `老师卡 ${idx + 1}`);
          const sel = el('select');
          for (const opt of SENSEI_LEVELS) sel.add(new Option(opt.label, String(opt.value)));
          sel.value = String(cur.settings.senseiLevels[idx]);
          sel.onchange = () => { cur.settings.senseiLevels[idx] = Number(sel.value); renderStaminaModal(); };
          lab.append(sel);
          sGrid.append(lab);
        });
        senseiSec.append(sGrid);
        body.append(senseiSec);

        const estSuffix = curBd.estimated ? '（新卡按同档标准模板估算）' : '';
        body.append(el('p', `明细：基础 ${curBd.base} + 特训 ${curBd.training} + 开花 ${curBd.awakening} + 亲爱 ${curBd.affection} + TE ${curBd.trueEnd} + 老师 ${curBd.sensei} = ${curBd.total}${estSuffix}`, 'sub'));
      }
    }

    if (total != null) {
      const footer = el('div', '', 'stamina-footer');
      footer.append(el('strong', `预计合计体力：${total}`));
      const applyBtn = el('button', `填入 ${total} 体力`);
      applyBtn.type = 'button';
      applyBtn.onclick = () => {
        onApply(total);
        showArenaToast(`已填入合计体力：${total}`);
        closeDialog(staminaDialog);
      };
      footer.append(applyBtn);
      body.append(footer);
    }
  }

  // ---------------- 4. 手动模式交互弹窗（选卡决策 / 校准手牌 / 校准数值） ----------------
  const manualDialog = document.getElementById('manualModal');

  function openManualSelectionModal(decision, idolId, onResolve, onDismiss) {
    const title = DECISION_TITLE_ZH[decision.type] || '选择技能卡';
    document.getElementById('manualModalTitle').textContent = `${title}（${decision.optional ? '最多 ' : ''}${decision.num} 张）`;
    const body = document.getElementById('manualModalBody');
    const chosen = new Set();

    const render = () => {
      body.replaceChildren();
      const grid = el('div', '', 'manual-pick-grid');
      const cardMap = decision.state[S.cardMap];
      decision.cards.forEach((cardIdx) => {
        const entry = cardMap[cardIdx];
        const card = entry ? SkillCards.getById(entry.id) : null;
        const btn = el('button', '', 'secondary' + (chosen.has(cardIdx) ? ' choice-selected' : ''));
        btn.type = 'button';
        if (card) btn.append(iconImg('skillCard', card.id, idolId), el('span', formatRuntimeCardName(entry, SkillCards)));
        else btn.append(el('span', `#${cardIdx}`));
        btn.onclick = () => {
          if (chosen.has(cardIdx)) chosen.delete(cardIdx);
          else if (chosen.size < decision.num) chosen.add(cardIdx);
          render();
        };
        grid.append(btn);
      });
      const confirmBtn = el('button', `确认选择（${chosen.size}/${decision.num}）`);
      confirmBtn.type = 'button';
      confirmBtn.disabled = !decision.optional && chosen.size !== decision.num;
      confirmBtn.onclick = () => {
        closeDialog(manualDialog, { invokeDismiss: false });
        onResolve([...chosen]);
      };
      body.append(grid, confirmBtn);
    };
    render();
    openDialog(manualDialog, null, {
      onDismiss: () => {
        if (decision.optional) onResolve([]);
        else onDismiss?.();
      },
    });
  }

  function openSetHandModal(state, idolId, onApply) {
    const maxHand = getManualSetHandLimit(state, S);
    document.getElementById('manualModalTitle').textContent = `将手牌设为游戏中的手牌（可选 0–${maxHand} 张）`;
    const body = document.getElementById('manualModalBody');
    const chosen = new Set((state[S.handCards] || []).slice(0, maxHand));
    const piles = [
      ['当前手牌', state[S.handCards] || []],
      ['牌堆', state[S.deckCards] || []],
      ['弃牌堆', state[S.discardedCards] || []],
    ];
    const render = () => {
      body.replaceChildren();
      const cardMap = state[S.cardMap];
      for (const [label, list] of piles) {
        if (!list.length) continue;
        body.append(el('p', `${label} (${list.length})`, 'slot-label'));
        const grid = el('div', '', 'manual-pick-grid');
        for (const cardIdx of list) {
          const entry = cardMap[cardIdx];
          const card = SkillCards.getById(entry?.id);
          const btn = el('button', '', 'secondary' + (chosen.has(cardIdx) ? ' choice-selected' : ''));
          btn.type = 'button';
          if (card) btn.append(iconImg('skillCard', card.id, idolId), el('span', formatRuntimeCardName(entry, SkillCards)));
          btn.onclick = () => {
            if (chosen.has(cardIdx)) chosen.delete(cardIdx);
            else if (chosen.size < maxHand) chosen.add(cardIdx);
            render();
          };
          grid.append(btn);
        }
        body.append(grid);
      }
      const actionRow = el('div', '', 'manual-tools');
      const clearHandBtn = el('button', '清空所选手牌 (0 张)', 'secondary');
      clearHandBtn.type = 'button';
      clearHandBtn.disabled = chosen.size === 0;
      clearHandBtn.onclick = () => {
        chosen.clear();
        render();
      };
      const ok = el('button', `应用手牌（${chosen.size}/${maxHand}）`);
      ok.type = 'button';
      ok.disabled = chosen.size > maxHand;
      ok.onclick = () => {
        closeDialog(manualDialog);
        onApply([...chosen]);
      };
      actionRow.append(clearHandBtn, ok);
      body.append(actionRow);
    };
    render();
    openDialog(manualDialog);
  }

  function openSetValuesModal(state, plan, maxStamina, onApply) {
    document.getElementById('manualModalTitle').textContent = '将数值设为游戏中的数值';
    const body = document.getElementById('manualModalBody');
    body.replaceChildren();
    const fields = [...SET_VALUE_FIELDS.all, ...(SET_VALUE_FIELDS[plan] || [])];
    const form = el('form', '', 'custom-stage-form');
    const inputs = {};
    for (const field of fields) {
      const lab = el('label', STAGE_FIELD_ZH[field] || field);
      if (field === 'stance') {
        const sel = el('select');
        for (const [k, lb] of Object.entries(STANCE_ZH)) sel.add(new Option(lb, k));
        sel.value = state[S.stance] || 'none';
        lab.append(sel);
        inputs[field] = sel;
      } else {
        const inp = el('input');
        inp.type = 'number';
        inp.min = '0';
        if (field === 'stamina') inp.max = String(maxStamina);
        inp.value = String(Math.floor(state[S[field]] ?? 0));
        lab.append(inp);
        inputs[field] = inp;
      }
      form.append(lab);
    }
    const ok = el('button', '应用数值');
    ok.type = 'submit';
    form.append(ok);
    form.onsubmit = (e) => {
      e.preventDefault();
      const out = {};
      for (const [field, ctrl] of Object.entries(inputs)) {
        out[field] = field === 'stance' ? ctrl.value : Number(ctrl.value);
      }
      closeDialog(manualDialog);
      onApply(out);
    };
    body.append(form);
    openDialog(manualDialog);
  }

  // 绑定全部原生 <dialog> 的统一直连关闭、遮罩点击与 Esc 退场
  const imageDialog = document.getElementById('imageDialog');
  const deckLibDialog = document.getElementById('deckLibDialog');
  [pickerDialog, staminaDialog, manualDialog, imageDialog, deckLibDialog].forEach(wireDialog);
  document.getElementById('closePicker').onclick = () => closeDialog(pickerDialog);
  document.getElementById('closeStamina').onclick = () => closeDialog(staminaDialog);
  document.getElementById('closeManualModal').onclick = () => closeDialog(manualDialog);
  const closeImageBtn = document.getElementById('closeImage');
  if (closeImageBtn) closeImageBtn.onclick = () => closeDialog(imageDialog);
  const closeDeckLibBtn = document.getElementById('closeDeckLib');
  if (closeDeckLibBtn) closeDeckLibBtn.onclick = () => closeDialog(deckLibDialog);

  return {
    openDialog,
    closeDialog,
    openStageModal,
    openEntityPicker,
    openStaminaModal,
    openManualSelectionModal,
    openSetHandModal,
    openSetValuesModal,
  };
}
