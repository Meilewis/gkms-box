import { previewStages, stageEnvironments } from './stage-environments.js?v=season-57-preview';

const $ = (id) => document.getElementById(id);
const catalog = await fetch('./catalog.json').then(res => res.json());
const { stages, cards, items } = catalog;
const plans = { sense: '感性', logic: '理性', anomaly: '非凡', free: '不限流派' };
const numeric = [...document.querySelectorAll('.stats input')];
const labels = ['P 道具', '主回忆 · 技能卡', '副回忆 · 技能卡'];
const lengths = [4, 5, 5];
const stageById = new Map(stages.map(s => [s.id, s]));
const previewById = new Map(previewStages.filter(s => !stages.some(stage => stage.season === s.season && stage.stage === s.stage))
  .map(s => [s.id, s]));
const entries = [items, cards, cards];
const num = new Intl.NumberFormat('zh-CN');
let slots = lengths.map(length => Array(length).fill(0));
let latest;
let activeWorker;
let selection;

function stageLabel(stage) {
  return '第 ' + stage.season + ' 赛季 · 第 ' + stage.stage + ' 舞台';
}
for (const stage of previewById.values()) $('stage').add(new Option(stageLabel(stage) + '（预览）', stage.id));
for (const stage of [...stages].reverse()) $('stage').add(new Option(stageLabel(stage), stage.id));
$('stage').value = '195';

function element(tag, content, className) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}
function selectedStage() {
  const id = $('stage').value;
  return previewById.get(id) || stageById.get(Number(id));
}
function entryAt(group, id) {
  return entries[group].find(entry => entry.id === id);
}
function iconFor(group, item) {
  const icon = new Image();
  icon.alt = '';
  icon.crossOrigin = 'anonymous';
  const base = 'https://gkimg.ris.moe/' + (group === 0 ? 'p_items' : 'skill_cards') + '/icons/';
  icon.src = base + item.id + '.webp';
  icon.onerror = () => {
    if (group !== 0 && !icon.src.endsWith('_6.webp')) {
      icon.src = base + item.id + '_6.webp';
    } else {
      icon.remove();
    }
  };
  return icon;
}
function renderStageEnvironment(stage) {
  const target = $('stageEnvironment');
  const environment = stageEnvironments[stage.id];
  const attributes = ['Vo', 'Da', 'Vi'];
  const weights = String(stage.criteria).split(',').map(Number);
  const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
  const row = element('div', '', 'stage-attributes');
  attributes.forEach((label, i) => {
    const turns = environment ? ' · ' + environment.turns[i] + ' 回合' : '';
    row.append(element('span', label + ' ' + percent.format(weights[i]) + turns, label.toLowerCase()));
  });
  target.replaceChildren(row);
  if (previewById.has(stage.id)) {
    target.append(element('p', '共 ' + stage.totalTurns + ' 回合 · 场地道具 ' + stage.item, 'stage-turns'));
    const effects = element('ul', '', 'stage-effects');
    effects.append(...stage.effects.map(effect => element('li', effect)));
    target.append(effects,
      element('p', '下一期预览。各属性回合分配与首回合规则待核对，暂未开放跑分。', 'stage-preview-notice'));
    return;
  }
  if (!environment) {
    target.append(element('p', '该舞台暂无场地词条说明。', 'sub'));
    return;
  }
  const total = environment.turns.reduce((sum, n) => sum + n, 0);
  target.append(element('p', '共 ' + total + ' 回合 · 首回合 ' + environment.first, 'stage-turns'));
  const effects = element('ul', '', 'stage-effects');
  effects.replaceChildren(...environment.effects.map(effect => element('li', effect)));
  target.append(effects);
}

function renderEditor() {
  const stage = selectedStage();
  const plan = plans[stage.plan] || stage.plan;
  $('plan').textContent = previewById.has(stage.id) ? plan + ' · 预览' : plan;
  $('run').disabled = Boolean(activeWorker) || previewById.has(stage.id);
  $('criteria').replaceChildren(...String(stage.criteria).split(',').map(weight => {
    const bar = element('span', '');
    bar.style.flexGrow = Number(weight);
    return bar;
  }));
  renderStageEnvironment(stage);
  const count = slots.flat().filter(Boolean).length;
  $('idol').textContent = count + ' 个已选';
  $('slots').replaceChildren();
  slots.forEach((group, row) => {
    const grid = element('div', '', 'slots');
    grid.style.gridTemplateColumns = 'repeat(' + group.length + ', minmax(0, 1fr))';
    group.forEach((id, index) => {
      const item = entryAt(row, id);
      const button = element('button', item?.name || '+ 选择', 'slot' + (item ? '' : ' empty'));
      button.type = 'button';
      button.setAttribute('aria-label', labels[row] + ' ' + (index + 1) + ' · ' + (item?.name || '选择'));
      if (item) button.prepend(iconFor(row, item));
      button.onclick = () => {
        selection = [row, index];
        $('pickerTitle').textContent = labels[row];
        $('search').value = '';
        renderChoices();
        $('picker').showModal();
        $('search').focus();
      };
      grid.append(button);
    });
    $('slots').append(element('p', labels[row], 'slot-label'), grid);
  });
}
function renderChoices() {
  const [group, index] = selection;
  const search = $('search').value.normalize('NFKC').trim().toLowerCase();
  const list = entries[group].filter(item => {
    const plan = selectedStage().plan;
    return (item.plan === 'free' || item.plan === plan || !item.plan) &&
      (item.name.normalize('NFKC').toLowerCase().includes(search) || String(item.id) === search);
  });
  const choices = [{ id: 0, name: '清空此槽' }, ...list.slice(0, 80)];
  $('choices').replaceChildren(...choices.map(item => {
    const button = element('button', item.name, 'secondary');
    if (item.id) button.prepend(iconFor(group, item));
    button.onclick = () => {
      slots[group][index] = item.id;
      $('picker').close();
      renderEditor();
    };
    return button;
  }));
}
function loadout() {
  return { stageId: selectedStage().id, enterPercents: false, supportBonus: Number(numeric[4].value) / 100,
    params: numeric.slice(0, 4).map(input => Number(input.value)), pItemIds: [...slots[0]],
    skillCardIdGroups: slots.slice(1).map(group => [...group]) };
}
function example() {
  const plan = selectedStage().plan;
  const pIdolId = plan === 'anomaly' ? 137 : undefined;
  const pool = cards.filter(card => card.plan === plan && !card.pIdolId && card.name.endsWith('+'));
  const unique = cards.find(card => card.pIdolId === pIdolId && pIdolId && card.name.endsWith('+'));
  const pItem = items.find(item => item.pIdolId === pIdolId && pIdolId);
  const ordinary = items.filter(item => item.plan === plan && !item.pIdolId && item.sourceType === 'support');
  slots = [
    [pItem?.id || 0, ...ordinary.slice(0, 3).map(item => item.id)],
    [unique?.id || pool[0]?.id || 0, ...pool.slice(1, 5).map(card => card.id)],
    pool.slice(5, 10).map(card => card.id)
  ].map((group, i) => Array.from({ length: lengths[i] }, (_, j) => group[j] || 0));
  renderEditor();
}
function display(snapshot) {
  latest = snapshot;
  const { result } = snapshot;
  $('empty').hidden = true;
  $('result').hidden = false;
  $('shareBox').hidden = true;
  $('runLabel').textContent = num.format(result.runs) + ' 次';
  $('mean').textContent = num.format(result.mean);
  $('median').textContent = num.format(result.median);
  const maxBin = Math.max(1, ...result.bins);
  $('chart').replaceChildren(...result.bins.map((count, i) => {
    const bar = element('span', '');
    bar.style.height = (count / maxBin * 100) + '%';
    bar.title = num.format(result.min + i * result.width) + ' 分起 · ' + count + ' 次';
    return bar;
  }));
  $('chart').setAttribute('aria-label', '分数分布，最低 ' + result.min + '，最高 ' + result.max);
  $('range').replaceChildren(element('span', num.format(result.min)), element('span', num.format(result.max)));
  $('version').textContent = stageLabel(snapshot.stage) + ' · 引擎 ' + result.revision;
}
function running(on) {
  $('run').disabled = on || previewById.has(selectedStage().id);
  $('cancel').hidden = !on;
  $('progress').hidden = !on;
  if (on) $('progress').value = 0;
}
$('stage').onchange = renderEditor;
$('example').onclick = example;
$('search').oninput = renderChoices;
$('closePicker').onclick = () => $('picker').close();
$('editor').onsubmit = (event) => {
  event.preventDefault();
  if (activeWorker || previewById.has(selectedStage().id)) return;
  const configuration = loadout();
  const runs = Number($('runs').value);
  const seed = 56_003;
  const worker = new Worker(new URL('./engine.bundle.js', import.meta.url), { type: 'module' });
  activeWorker = worker;
  running(true);
  $('status').textContent = '正在加载模拟引擎…';
  function finish(message) {
    worker.terminate();
    activeWorker = null;
    running(false);
    $('status').textContent = message;
  }
  worker.onmessage = ({ data }) => {
    if (data.error) return finish('模拟失败：' + data.error);
    if (data.result) {
      const stage = stageById.get(configuration.stageId);
      const groups = [configuration.pItemIds, ...configuration.skillCardIdGroups];
      const names = groups.map((group, i) => group.map(id => entryAt(i, id)?.name || (id ? String(id) : '')));
      display({ version: 1, stage: { season: stage.season, stage: stage.stage }, names, loadout: configuration, result: data.result });
      return finish('模拟完成');
    }
    $('progress').value = data.completed / runs * 100;
    $('status').textContent = '已完成 ' + data.completed + ' / ' + runs;
  };
  worker.onerror = () => finish('无法启动模拟引擎。');
  worker.postMessage({ loadout: configuration, runs, seed });
};
$('cancel').onclick = () => {
  activeWorker?.terminate();
  activeWorker = null;
  running(false);
  $('status').textContent = '已取消模拟';
};
async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
$('share').onclick = async () => {
  const snapshot = latest;
  try {
    const { code } = await api('/api/snapshots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot) });
    if (snapshot !== latest) return;
    $('code').textContent = code;
    $('shareBox').hidden = false;
    $('shareStatus').textContent = '已保存结果快照。';
  } catch (error) {
    $('shareStatus').textContent = error.message;
  }
};
async function copyText(value, message) {
  try {
    await navigator.clipboard.writeText(value);
    $('shareStatus').textContent = message;
  } catch {
    $('shareStatus').textContent = '请手动复制：' + value;
  }
}
$('copy').onclick = () => copyText($('code').textContent, '已复制竞技场分享码。');
$('recommend').onclick = () => copyText('竞技场推荐添加 ' + $('code').textContent, '已复制推荐指令，请在群里发送给 Bot。');
$('importForm').onsubmit = async (event) => {
  event.preventDefault();
  const code = $('importCode').value.trim().toLowerCase();
  if (!/^a[0-9a-f]{10}$/.test(code)) {
    $('shareStatus').textContent = '请输入以 a 开头的竞技场短码。';
    return;
  }
  try {
    const snapshot = await api('/api/snapshots/' + code);
    const { loadout: configuration } = snapshot;
    const supported = stageById.has(configuration.stageId);
    if (supported) {
      $('stage').value = configuration.stageId;
      configuration.params.forEach((value, i) => { numeric[i].value = value; });
      numeric[4].value = Math.round(configuration.supportBonus * 1000) / 10;
      $('runs').value = snapshot.result.runs;
      slots = [configuration.pItemIds, ...configuration.skillCardIdGroups];
      renderEditor();
    }
    display(snapshot);
    $('code').textContent = code;
    $('shareBox').hidden = false;
    $('shareStatus').textContent = supported ? '已用短码还原原始编成和结果。' : '已还原结果。当前引擎没有该舞台的可选配置。';
  } catch (error) {
    $('shareStatus').textContent = error.message;
  }
};
async function drawImage(snapshot) {
  const canvas = $('resultImage');
  const ctx = canvas.getContext('2d');
  const { result, loadout: configuration } = snapshot;
  const background = ctx.createLinearGradient(0, 0, 960, 590);
  background.addColorStop(0, '#22334d');
  background.addColorStop(1, '#121924');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  function write(content, x, y, size, color = '#edf4fd', width = 868) {
    ctx.font = '600 ' + size + 'px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(content, x, y, width);
  }
  write('GKMS BOX  /  竞技场模拟', 46, 54, 32);
  write(stageLabel(snapshot.stage) + '  ·  ' + num.format(result.runs) + ' 次', 46, 94, 22, '#a9c3e6');
  write('平均分  ' + num.format(result.mean), 46, 153, 38);
  write('中位数  ' + num.format(result.median), 490, 153, 38);
  const highest = Math.max(1, ...result.bins);
  result.bins.forEach((value, i) => {
    const height = value / highest * 106;
    ctx.fillStyle = '#8fc8f4';
    ctx.fillRect(46 + 73 * i, 283 - height, 63, height);
  });
  write('最低 ' + num.format(result.min) + '  ·  最高 ' + num.format(result.max), 46, 309, 19, '#a9c3e6');
  const [vo, da, vi, stamina] = configuration.params;
  write('Vo ' + vo + '   Da ' + da + '   Vi ' + vi + '   体力 ' + stamina + '   支援 +' + Math.round(configuration.supportBonus * 1000) / 10 + '%', 46, 344, 20);
  const groups = [configuration.pItemIds, ...configuration.skillCardIdGroups];
  await Promise.all(groups.flatMap((group, i) => {
    const y = 369 + i * 105;
    write(labels[i], 46, y, 16, '#a9c3e6');
    return group.map(async (id, index) => {
      if (!id) return;
      const x = 46 + 175 * index;
      const icon = iconFor(i, { id });
      try {
        await icon.decode().catch(() => icon.decode());
        ctx.drawImage(icon, x, y + 8, 56, 56);
      } catch {}
      write(snapshot.names[i][index], x, y + 83, 16, '#edf4fd', 163);
    });
  }));
  write('网页模拟结果 · 非官方估算 · 引擎 ' + result.revision, 46, 704, 17, '#a9c3e6');
  $('download').href = canvas.toDataURL('image/png');
}
$('image').onclick = async () => {
  $('image').disabled = true;
  try {
    await drawImage(latest);
    $('imageDialog').showModal();
  } finally {
    $('image').disabled = false;
  }
};
example();
const query = new URLSearchParams(location.search);
const sharedCode = query.get('code')?.trim().toLowerCase();
if (sharedCode && /^a[0-9a-f]{10}$/.test(sharedCode)) {
  $('importCode').value = sharedCode;
  await $('importForm').onsubmit(new Event('submit'));
  if (latest && query.get('view') === 'image') $('image').click();
}
