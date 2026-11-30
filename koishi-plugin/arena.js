'use strict';

const { CODE_PATTERN, MAX_SNAPSHOT_BYTES, normalizeSnapshot } = require('./arena-snapshot');

const COLLECTION = 'gkms_arena_recommendation';
const IMAGE_BASE = 'https://gkimg.ris.moe';
const format = n => Number(n).toLocaleString('zh-CN');
const stageName = stage => '第 ' + stage.season + ' 赛季 · 第 ' + stage.stage + ' 舞台';

async function boundedBody(response, limit) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) throw new Error('响应过大或为空');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('响应过大');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function readIcon(id, isItem) {
  if (!id) return '';
  const type = isItem ? 'p_items' : 'skill_cards';
  const variants = isItem ? [id] : [id, id + '_6'];
  for (const name of variants) {
    try {
      const response = await fetch(IMAGE_BASE + '/' + type + '/icons/' + name + '.webp', {
        redirect: 'error', signal: AbortSignal.timeout(2500),
      });
      if (response.ok && response.headers.get('content-type')?.split(';')[0] === 'image/webp') {
        const body = await boundedBody(response, 64 * 1024);
        if (body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP') {
          return 'data:image/webp;base64,' + body.toString('base64');
        }
      }
      await response.body?.cancel().catch(() => {});
    } catch {
      // The caption still identifies this card when its upstream icon is unavailable.
    }
  }
  return '';
}

async function resultHtml(snapshot, code, escape) {
  const { loadout, names, result, stage } = snapshot;
  const maxBin = Math.max(...result.bins);
  const bins = result.bins.map(count => '<i style="height:' + Math.round(count / maxBin * 100) + '%"></i>').join('');
  const groups = [loadout.pItemIds, ...loadout.skillCardIdGroups];
  const labels = ['P 道具', '主回忆', '副回忆'];
  const cache = new Map();
  const deck = await Promise.all(groups.map(async (group, i) => {
    const entries = await Promise.all(group.map(async (id, slot) => {
      if (!id) return '<div class="card"><span>空</span></div>';
      const key = Number(i === 0) + ':' + id;
      if (!cache.has(key)) cache.set(key, readIcon(id, i === 0));
      const icon = await cache.get(key);
      return '<div class="card">' + (icon ? '<img src="' + icon + '" alt="">' : '') +
        '<span>' + escape(names[i][slot]) + '</span></div>';
    }));
    return '<h2>' + labels[i] + '</h2><div class="deck">' + entries.join('') + '</div>';
  }));
  const [vo, da, vi, stamina] = loadout.params.map(format);
  return `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><style>
    *{box-sizing:border-box}body{margin:0;font:18px/1.45 system-ui,"Noto Sans CJK SC",sans-serif;color:#eef3fb;background:#131a27}
    main{background:linear-gradient(135deg,#233451,#131a27);padding:36px;min-height:620px}
    h1{font-size:37px;margin:0}h2{font-size:18px;margin:15px 0 5px}p{margin:5px 0;color:#afc6e1}
    .scores{display:flex;gap:20px;margin-top:17px}.scores div{flex:1;padding:10px 15px;background:#121c2b;border-radius:10px}
    strong{font-size:32px;color:#b6dbff}.hist{display:grid;grid-template-columns:repeat(12,1fr);align-items:end;gap:8px;height:110px;margin:12px 0 0;border-bottom:1px solid #7490af}
    i{display:block;background:#88c4ff;border-radius:4px 4px 0 0}.deck{display:flex;gap:7px}.card{display:flex;min-width:0;flex:0 1 20%;align-items:center;gap:5px;padding:6px;background:#182334;border-radius:8px;overflow-wrap:anywhere;font-size:13px}
    img{width:40px;height:40px;flex:none;object-fit:contain}footer{margin-top:17px;font-size:14px;color:#afc6e1}
  </style><main id="canvas-root"><h1>GKMS BOX · 竞技场模拟</h1><p>${stageName(stage)} · ${format(result.runs)} 次</p>
  <div class="scores"><div>平均分<br><strong>${format(result.mean)}</strong></div><div>中位数<br><strong>${format(result.median)}</strong></div></div>
  <div class="hist">${bins}</div><p>${format(result.min)} ～ ${format(result.max)} 分</p>
  <p>Vo ${vo}　Da ${da}　Vi ${vi}　体力 ${stamina}　支援 +${format(Math.round(loadout.supportBonus * 1000) / 10)}%</p>
  ${deck.join('')}<footer>网页模拟结果 · 非官方估算 · 引擎 ${escape(result.revision)} · ${escape(code)}</footer></main></html>`;
}

function parseArenaCommand(text) {
  return /^竞技场\s*(出图|推荐(?:添加|移除)?)(?:\s+([^\s]+))?$/i.exec(text);
}

function installArena(ctx, config, { canTriggerInSession, isAdminSession, textReply, imageReply, renderer, logger }) {
  ctx.model.extend(COLLECTION, {
    key: 'string', scope: 'string', code: 'string', season: 'unsigned',
    addedAt: 'timestamp', snapshot: 'text',
  }, { primary: 'key' });

  const base = (config.apiBaseUrl || config.webUrl || '').trim().replace(/\/$/, '');
  const web = (config.webUrl || config.apiBaseUrl || '').trim().replace(/\/$/, '');
  const groupScope = session => session.isDirect || !(session.guildId || session.channelId) ? '' :
    JSON.stringify([session.platform, session.guildId || session.channelId]);
  let inFlight = 0;

  async function fetchJson(path, max = MAX_SNAPSHOT_BYTES) {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('竞技场服务暂不可用');
    return JSON.parse((await boundedBody(response, max)).toString('utf8'));
  }

  async function fetchSnapshot(code) {
    return normalizeSnapshot(await fetchJson('/api/snapshots/' + code));
  }

  logger.info?.('竞技场出图和群推荐指令已注册');
  return async (session, next, match) => {
    if (!canTriggerInSession(config, session)) return next();
    const action = match[1];
    const value = (match[2] || '').toLowerCase();
    const scope = groupScope(session);
    const writing = action === '推荐添加' || action === '推荐移除';
    if (writing && !isAdminSession(ctx, session)) return textReply('只有 Bot 管理员可以修改竞技场推荐。');
    if (action !== '出图' && !scope) return textReply('竞技场推荐请在对应群里使用。');
    if (action === '推荐' && value && !/^\d{1,3}$/.test(value)) return textReply('用法：竞技场推荐 [赛季号]');
    if (action !== '推荐' && !CODE_PATTERN.test(value)) return textReply('请输入竞技场短码，例如 a0123456789。');
    if (!base) return textReply('竞技场网页地址尚未配置。');

    const key = JSON.stringify([scope, value]);
    try {
      if (action === '推荐') {
        const meta = value ? null : await fetchJson('/arena/meta.json', 2048);
        const season = value ? Number(value) : meta?.currentSeason;
        if (!Number.isSafeInteger(season) || season < 1) return textReply('暂时无法确认当前赛季，请指定赛季号。');
        const rows = await ctx.database.get(COLLECTION, { scope, season }, { sort: { addedAt: 'desc' }, limit: 12 });
        const entries = rows.map(row => ({ code: row.code, data: normalizeSnapshot(JSON.parse(row.snapshot)) })).filter(row => row.data);
        entries.sort((a, b) => a.data.stage.stage - b.data.stage.stage);
        if (!entries.length) return textReply('本群第 ' + season + ' 赛季暂无推荐编成。');
        const lines = entries.map(({ data, code }) => '舞台 ' + data.stage.stage + ' · 均分 ' +
          format(data.result.mean) + ' · ' + format(data.result.runs) + ' 次 · ' + code);
        return textReply(['本群第 ' + season + ' 赛季推荐编成', ...lines, '发送「竞技场出图 <短码>」查看详情。'].join('\n'));
      }
      if (action === '推荐移除') {
        const [row] = await ctx.database.get(COLLECTION, { key });
        if (!row) return textReply('本群推荐列表中没有这个短码。');
        await ctx.database.remove(COLLECTION, { key });
        return textReply('已移除本群推荐 ' + value + '。');
      }
      if (action === '推荐添加') {
        const [row] = await ctx.database.get(COLLECTION, { key });
        if (row) return textReply('这套编成已在本群推荐列表。');
        const snapshot = await fetchSnapshot(value);
        if (!snapshot) return textReply('未找到有效的竞技场短码。');
        await ctx.database.upsert(COLLECTION, [{
          key, scope, code: value, season: snapshot.stage.season, addedAt: new Date(), snapshot: JSON.stringify(snapshot),
        }], ['key']);
        return textReply('已录入本群推荐：' + stageName(snapshot.stage) + ' · ' + value);
      }
      if (inFlight >= 2 || renderer.getPendingRenderCount() >= 4) return textReply('出图队列已满，请稍后再试。');
      inFlight++;
      try {
        const [row] = scope ? await ctx.database.get(COLLECTION, { key }) : [];
        const snapshot = row ? normalizeSnapshot(JSON.parse(row.snapshot)) : await fetchSnapshot(value);
        if (!snapshot) return textReply('未找到有效的竞技场短码。');
        const rendered = await renderer.renderArenaImage({
          getPage: () => ctx.puppeteer.page(),
          html: await resultHtml(snapshot, value, renderer.escapeHtml),
        });
        if (!rendered?.buffer || rendered.oversized) return textReply('结果图暂时无法生成。');
        const link = web + '/arena/?code=' + value;
        return imageReply(Buffer.from(rendered.buffer), link);
      } finally {
        inFlight--;
      }
    } catch (error) {
      logger.warn('竞技场指令失败：%s', error.message);
      return textReply('竞技场服务暂不可用，请稍后再试。');
    }
  };
}

module.exports = { installArena, parseArenaCommand };
