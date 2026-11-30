import {
  STAGE_FIELD_ZH,
  STANCE_ZH,
  TURN_TYPE_ZH,
  el,
  beanCountOf,
  beanDots,
  formatStageTitle,
  iconImg,
  loadCanvasIcon,
  numFmt,
} from './arena-i18n.js?v=20261201-v5';

const HISTORY_STORAGE_KEY = 'gkms-box.arena.history.v1';
const MAX_HISTORY = 20;

export function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

export function saveHistory(list) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
  } catch {}
}

export function createResultsView(Core, { onLoadHistoryItem, onApplyOptimizedParams }) {
  const {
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
  } = Core;

  let activeTab = 'logs';
  let activeChart = 'hist';
  let activeRunKind = 'averageRun';
  let statSort = { by: 'score', dir: 'desc' };
  let historyFilterStage = 'all';
  let currentSim = null;

  const S_NAME_BY_INDEX = Object.fromEntries(Object.entries(S).map(([k, v]) => [v, k]));

  function cardNameById(id, level) {
    const card = SkillCards.getById(id);
    if (!card) return id ? `#${id}` : '跳过';
    return level === 2 ? card.name + '+' : card.name;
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

  function renderChartArea(sim) {
    const host = document.getElementById('chartArea');
    host.replaceChildren();
    const { snapshot, graph } = sim;
    const { result } = snapshot;
    const graphScores = graph?.graphData?.[S.score] || graph?.graphData?.score || [];
    const graphStamina = graph?.graphData?.[S.stamina] || graph?.graphData?.stamina || [];
    const graphGenki = graph?.graphData?.[S.genki] || graph?.graphData?.genki || [];
    const hasCurve = Array.isArray(graphScores) && graphScores.length > 1;
    if (activeChart === 'curve' && !hasCurve) activeChart = 'hist';

    const tabs = el('div', '', 'filter-group');
    for (const [k, lb] of [['hist', '分数分布'], ['curve', '回合均值曲线']]) {
      const btn = el('button', lb, 'filter-chip' + (activeChart === k ? ' active' : ''));
      btn.type = 'button';
      btn.disabled = k === 'curve' && !hasCurve;
      if (btn.disabled) btn.title = '短码还原结果不含逐回合曲线，重新点击「开始模拟」后即可查看';
      btn.onclick = () => { activeChart = k; renderChartArea(sim); };
      tabs.append(btn);
    }
    host.append(tabs);

    if (activeChart === 'curve' && hasCurve) {
      const scores = graphScores;
      const stamina = graphStamina;
      const genki = graphGenki;
      const n = scores.length;
      const maxS = Math.max(1, ...scores);
      const w = 520;
      const h = 140;
      const padX = 18;
      const padY = 16;
      const coord = (v, i) => [
        padX + (n > 1 ? (i / (n - 1)) * (w - padX * 2) : (w - padX * 2) / 2),
        h - padY - (v / maxS) * (h - padY * 2),
      ];
      const coords = scores.map((v, i) => coord(v, i));
      const pts = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      const areaPts = `${coords[0][0].toFixed(1)},${(h - padY).toFixed(1)} ${pts} ${coords[n - 1][0].toFixed(1)},${(h - padY).toFixed(1)}`;
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.setAttribute('class', 'curve-svg');

      // 参考水平网格线
      for (const ratio of [0.25, 0.5, 0.75, 1]) {
        const y = h - padY - ratio * (h - padY * 2);
        const line = document.createElementNS(svgNS, 'line');
        line.setAttribute('x1', String(padX));
        line.setAttribute('x2', String(w - padX));
        line.setAttribute('y1', y.toFixed(1));
        line.setAttribute('y2', y.toFixed(1));
        line.setAttribute('stroke', 'rgba(148, 173, 206, 0.14)');
        line.setAttribute('stroke-dasharray', '3 4');
        svg.append(line);
      }

      const area = document.createElementNS(svgNS, 'polygon');
      area.setAttribute('fill', 'rgba(124, 196, 250, 0.12)');
      area.setAttribute('points', areaPts);
      svg.append(area);

      const poly = document.createElementNS(svgNS, 'polyline');
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', '#7cc4fa');
      poly.setAttribute('stroke-width', '2.5');
      poly.setAttribute('stroke-linejoin', 'round');
      poly.setAttribute('stroke-linecap', 'round');
      poly.setAttribute('points', pts);
      svg.append(poly);

      scores.forEach((v, i) => {
        const [x, y] = coords[i];
        const c = document.createElementNS(svgNS, 'circle');
        c.setAttribute('cx', x.toFixed(1));
        c.setAttribute('cy', y.toFixed(1));
        c.setAttribute('r', i === n - 1 ? '4' : '3');
        c.setAttribute('fill', '#f4b942');
        const t = document.createElementNS(svgNS, 'title');
        const turnLabel = i === 0 ? '开局' : `第 ${i} 回合`;
        const stText = stamina[i] != null ? ` · 体力 ${Math.round(stamina[i])}` : '';
        const gkText = genki[i] != null && genki[i] > 0 ? ` · 元气 ${Math.round(genki[i])}` : '';
        t.textContent = `${turnLabel}：均分 ${numFmt.format(Math.round(v))}${stText}${gkText}`;
        c.append(t);
        svg.append(c);
      });
      const turnsTotal = Math.max(1, n - 1);
      const endSt = stamina[n - 1] != null ? ` · 终局体力 ${Math.round(stamina[n - 1])}` : '';
      const range = el('div', '', 'range');
      range.append(
        el('span', `开局 → 第 ${turnsTotal} 回合（悬停圆点查看各回合均分与体力）`),
        el('span', `终局均分 ${numFmt.format(Math.round(scores[n - 1]))}${endSt}`)
      );
      host.append(svg, range);
      return;
    }

    const chart = el('div', '', 'chart');
    const maxBin = Math.max(1, ...result.bins);
    const meanBin = Math.min(11, Math.floor((result.mean - result.min) / Math.max(1, result.width)));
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
        const uses = (r.uses ?? r.use ?? 0) / numRuns;
        const usePct = r.draw > 0 ? (r.use / r.draw) * 100 : (r.uses ? (r.uses / numRuns) * 100 : 0);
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

  function renderCompareTab(container, sim) {
    const history = loadHistory();
    if (!history.length) {
      container.append(el('p', '暂无本地历史记录。运行模拟后会自动保存最近 20 条供并排比较。', 'sub'));
      return;
    }

    const stages = [...new Map(history.map((h) => [h.stageKey, h.stageTitle])).entries()];
    const filterBar = el('div', '', 'filter-group');
    const sel = el('select');
    sel.add(new Option(`全部舞台 (${history.length})`, 'all'));
    for (const [k, lb] of stages) sel.add(new Option(lb, k));
    sel.value = historyFilterStage;
    sel.onchange = () => { historyFilterStage = sel.value; renderDetailTabs(sim); };
    filterBar.append(sel);
    container.append(filterBar);

    const curMean = sim?.snapshot?.result?.mean ?? null;
    const filtered = historyFilterStage === 'all' ? history : history.filter((h) => h.stageKey === historyFilterStage);
    const listWrap = el('div', '', 'compare-list');

    for (const item of filtered) {
      const card = el('div', '', 'compare-item');
      const delta = curMean != null ? item.mean - curMean : null;
      const deltaText = delta === 0 ? '基准' : delta > 0 ? `+${numFmt.format(delta)}` : numFmt.format(delta);
      const head = el('div', '', 'heading');
      head.append(
        el('strong', item.name || item.stageTitle),
        el('span', `均分 ${numFmt.format(item.mean)} · 中位 ${numFmt.format(item.median)}${delta != null ? ' (' + deltaText + ')' : ''}`, 'tag')
      );
      const meta = el('p', `${item.stageTitle} · ${item.runs} 次 · ${item.beans ? item.beans + '豆' : '无豆'} · ${item.savedAt}`, 'sub');
      const ops = el('div', '', 'filter-group');
      const loadBtn = el('button', '载入此编成', 'secondary mini-btn');
      loadBtn.type = 'button';
      loadBtn.onclick = () => onLoadHistoryItem?.(item);
      const renBtn = el('button', '重命名', 'secondary mini-btn');
      renBtn.type = 'button';
      renBtn.onclick = () => {
        const nextName = prompt('为该编成记录命名：', item.name || '');
        if (nextName == null) return;
        const all = loadHistory().map((x) => (x.id === item.id ? { ...x, name: nextName.trim() } : x));
        saveHistory(all);
        renderDetailTabs(sim);
      };
      const delBtn = el('button', '删除', 'secondary mini-btn');
      delBtn.type = 'button';
      delBtn.onclick = () => {
        const all = loadHistory().filter((x) => x.id !== item.id);
        saveHistory(all);
        renderDetailTabs(sim);
      };
      ops.append(loadBtn, renBtn, delBtn);
      card.append(head, meta, ops);
      listWrap.append(card);
    }
    container.append(listWrap);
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
    else renderCompareTab(panel, sim);
  }

  function renderAutoResult(sim) {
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

  function recordToHistory(sim) {
    const { snapshot, stageObj, fullLoadout, linkLoadouts } = sim;
    const totalBeans = (snapshot.loadout.customizationGroups || []).flat().reduce((sum, c) => sum + beanCountOf(c), 0);
    const entry = {
      id: Date.now() + '-' + Math.random().toString(16).slice(2, 6),
      name: '',
      stageKey: String(stageObj?.id ?? snapshot.loadout.stageId),
      stageTitle: formatStageTitle(stageObj || snapshot.stage),
      mean: snapshot.result.mean,
      median: snapshot.result.median,
      min: snapshot.result.min,
      max: snapshot.result.max,
      runs: snapshot.result.runs,
      beans: totalBeans,
      savedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      loadout: structuredClone(fullLoadout),
      linkLoadouts: linkLoadouts ? structuredClone(linkLoadouts) : null,
      snapshot,
    };
    const next = [entry, ...loadHistory()].slice(0, MAX_HISTORY);
    saveHistory(next);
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
    write(`第 ${snapshot.stage.season} 赛季 · 第 ${snapshot.stage.stage} 舞台  ·  ${numFmt.format(result.runs)} 次  ·  ${totalBeans ? '带豆 ' + totalBeans + ' 颗' : '无豆'}`, 46, 90, 21, '#a9c3e6');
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
    write(`Vo ${vo}   Da ${da}   Vi ${vi}   体力 ${stamina}   支援 +${Math.round(cfg.supportBonus * 1000) / 10}%`, 46, 336, 19);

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
    document.getElementById('download').href = canvas.toDataURL('image/png');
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

      // AI 推荐映射
      const expByCard = new Map();
      let bestCard = undefined;
      if (suggestion?.plays) {
        for (const p of suggestion.plays) expByCard.set(p.card, p.mean);
        bestCard = suggestion.best?.card;
        const bestLabel = bestCard == null ? '跳过回合' : cardNameById(st[S.cardMap][bestCard]?.id, st[S.cardMap][bestCard]?.level);
        host.append(el('p', `AI 推荐：${bestLabel}（预期终局 ${numFmt.format(Math.round(suggestion.best.mean))} 分）`, 'manual-recommend'));
      }

      // 持有手牌操作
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

      // P 饮料按钮（培育考试中）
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

      // 跳过 + 实机校准操作栏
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

    // 下方展示本局已走回合日志
    const structured = structureLogs(logs || []);
    if (structured?.length) {
      host.append(el('h3', '本局出牌记录', 'manual-log-head'));
      const wrap = el('div', '', 'logs-turns');
      for (const block of structured.slice().reverse()) {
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

  document.getElementById('csvBtn').onclick = exportCsv;
  document.getElementById('optimizeBtn').onclick = runOptimizeParams;

  return {
    renderAutoResult,
    recordToHistory,
    drawSnapshotCanvas,
    renderManualView,
    refreshCompare: () => currentSim && renderDetailTabs(currentSim),
  };
}
