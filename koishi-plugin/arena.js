'use strict';

const { CODE_PATTERN, MAX_SNAPSHOT_BYTES, normalizeSnapshot, countCustomizations } = require('./arena-snapshot');

const COLLECTION = 'gkms_arena_recommendation';
const IMAGE_BASE = 'https://gkimg.ris.moe';
const ICON_CACHE_MAX = 300;
const ICON_FAIL_TTL_MS = 5 * 60 * 1000;
const META_CACHE_TTL_MS = 5 * 60 * 1000;
const format = n => Number(n).toLocaleString('zh-CN');
const stageName = stage => '第 ' + stage.season + ' 赛季 · 第 ' + stage.stage + ' 舞台';
const beanDots = count => '●'.repeat(count) + '○'.repeat(Math.max(0, 3 - count));

function totalBeansOf(snapshot) {
  const groups = snapshot?.loadout?.customizationGroups;
  if (!Array.isArray(groups)) return 0;
  let sum = 0;
  for (const row of groups) {
    if (!Array.isArray(row)) continue;
    for (const slot of row) sum += countCustomizations(slot);
  }
  return sum;
}

function safeParseSnapshot(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return normalizeSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function boundedBody(response, limit) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {});
    throw new Error('响应过大或为空');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new Error('响应过大');
      }
      chunks.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function fetchIconDataUri(id, isItem) {
  if (!id) return '';
  const type = isItem ? 'p_items' : 'skill_cards';
  const variants = isItem ? [id] : [id, id + '_6'];
  for (const name of variants) {
    try {
      const response = await fetch(IMAGE_BASE + '/' + type + '/icons/' + name + '.webp', {
        redirect: 'error', signal: AbortSignal.timeout(2500),
      });
      const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (response.ok && mime === 'image/webp') {
        const body = await boundedBody(response, 64 * 1024);
        if (body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP') {
          return 'data:image/webp;base64,' + body.toString('base64');
        }
      } else {
        await response.body?.cancel().catch(() => {});
      }
    } catch {
      // 上游图标不可用时保留卡片文字标识
    }
  }
  return '';
}

function createIconLoader() {
  const cached = new Map();
  const failed = new Map();
  const pending = new Map();
  return async function readIcon(id, isItem) {
    if (!id) return '';
    const key = Number(Boolean(isItem)) + ':' + id;
    if (cached.has(key)) {
      const hit = cached.get(key);
      cached.delete(key);
      cached.set(key, hit);
      return hit;
    }
    const failUntil = failed.get(key);
    if (failUntil) {
      if (Date.now() < failUntil) return '';
      failed.delete(key);
    }
    if (pending.has(key)) return pending.get(key);
    const task = fetchIconDataUri(id, isItem).then((dataUri) => {
      pending.delete(key);
      if (dataUri) {
        failed.delete(key);
        cached.set(key, dataUri);
        if (cached.size > ICON_CACHE_MAX) {
          const oldest = cached.keys().next().value;
          cached.delete(oldest);
        }
      } else {
        failed.delete(key);
        failed.set(key, Date.now() + ICON_FAIL_TTL_MS);
        if (failed.size > ICON_CACHE_MAX) {
          const oldest = failed.keys().next().value;
          failed.delete(oldest);
        }
      }
      return dataUri;
    }, () => {
      pending.delete(key);
      failed.delete(key);
      failed.set(key, Date.now() + ICON_FAIL_TTL_MS);
      if (failed.size > ICON_CACHE_MAX) {
        const oldest = failed.keys().next().value;
        failed.delete(oldest);
      }
      return '';
    });
    pending.set(key, task);
    return task;
  };
}

async function resultHtml(snapshot, code, escape, readIcon) {
  const { loadout, names, result, stage } = snapshot;
  const maxBin = Math.max(1, ...result.bins);
  const bins = result.bins.map(count => '<i style="height:' + Math.round(count / maxBin * 100) + '%"></i>').join('');
  const groups = [loadout.pItemIds, ...loadout.skillCardIdGroups];
  const labels = ['P 道具', '主回忆', '副回忆'];
  const totalBeans = totalBeansOf(snapshot);
  const deck = await Promise.all(groups.map(async (group, i) => {
    const entries = await Promise.all(group.map(async (id, slot) => {
      if (!id) return '<div class="card empty"><span>空</span></div>';
      const icon = await readIcon(id, i === 0);
      const beans = i > 0 ? countCustomizations(loadout.customizationGroups?.[i - 1]?.[slot]) : 0;
      const beanBadge = beans > 0 ? '<em class="beans">' + beanDots(beans) + ' ' + beans + '豆</em>' : '';
      return '<div class="card">' + (icon ? '<img src="' + icon + '" alt="">' : '') +
        '<div class="meta"><span>' + escape(names[i][slot]) + '</span>' + beanBadge + '</div></div>';
    }));
    const cols = group.length;
    return '<h2>' + labels[i] + '</h2><div class="deck" style="grid-template-columns:repeat(' + cols + ',minmax(0,1fr))">' + entries.join('') + '</div>';
  }));
  const [vo, da, vi, stamina] = loadout.params.map(format);
  const beanTag = totalBeans > 0 ? '带豆 ' + totalBeans + ' 颗' : '无豆';
  return `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><style>
    *{box-sizing:border-box}body{margin:0;font:18px/1.45 system-ui,"Noto Sans CJK SC",sans-serif;color:#eef3fb;background:#131a27}
    main{background:linear-gradient(135deg,#233451,#131a27);padding:34px;min-height:640px}
    h1{font-size:36px;margin:0}h2{font-size:17px;margin:14px 0 6px;color:#cfe2f7}p{margin:5px 0;color:#afc6e1}
    .scores{display:flex;gap:20px;margin-top:16px}.scores div{flex:1;padding:10px 15px;background:#121c2b;border-radius:10px}
    strong{font-size:32px;color:#b6dbff}.hist{display:grid;grid-template-columns:repeat(12,1fr);align-items:end;gap:8px;height:106px;margin:12px 0 0;border-bottom:1px solid #7490af}
    i{display:block;background:#88c4ff;border-radius:4px 4px 0 0}
    .deck{display:grid;gap:7px}
    .card{display:flex;min-width:0;align-items:center;gap:6px;padding:6px;background:#182334;border-radius:8px;overflow-wrap:anywhere;font-size:12px}
    .card.empty{justify-content:center;color:#6f86a3;background:#141d2b}
    .meta{display:flex;flex-direction:column;min-width:0;gap:2px}
    .beans{font-style:normal;font-size:11px;font-weight:700;color:#fbbf24}
    img{width:38px;height:38px;flex:none;object-fit:contain;border-radius:5px}
    footer{margin-top:16px;font-size:14px;color:#afc6e1}
  </style><main id="canvas-root"><h1>GKMS BOX · 竞技场模拟</h1><p>${stageName(stage)} · ${format(result.runs)} 次 · ${beanTag}</p>
  <div class="scores"><div>平均分<br><strong>${format(result.mean)}</strong></div><div>中位数<br><strong>${format(result.median)}</strong></div></div>
  <div class="hist">${bins}</div><p>${format(result.min)} ～ ${format(result.max)} 分</p>
  <p>Vo ${vo}　Da ${da}　Vi ${vi}　体力 ${stamina}　支援 +${format(Math.round(loadout.supportBonus * 1000) / 10)}%</p>
  ${deck.join('')}<footer>网页模拟结果 · 引擎来源 Gakumas Tools (BSD-3) · ${escape(result.revision)} · ${escape(code)}</footer></main></html>`;
}

function parseArenaCommand(text) {
  const clean = String(text || '').trim();
  const m = /^竞技场\s*(?:(出图)|推荐(?:\s*(添加|移除|删除))?)(?:\s+([^\s]+))?$/i.exec(clean);
  if (!m) return null;
  const action = m[1]
    ? '出图'
    : m[2]
      ? (m[2] === '添加' ? '推荐添加' : '推荐移除')
      : '推荐';
  const out = [clean, action, m[3]];
  out.index = 0;
  out.input = clean;
  return out;
}

function installArena(ctx, config, {
  canTriggerInSession, isAdminSession, textReply, imageReply, renderer, logger, getPendingCount, acquireRenderCooldown,
}) {
  ctx.model.extend(COLLECTION, {
    key: 'string', scope: 'string', code: 'string', season: 'unsigned',
    addedAt: 'timestamp', snapshot: 'text',
  }, { primary: 'key' });

  const base = (config.apiBaseUrl || config.webUrl || '').trim().replace(/\/$/, '');
  const groupScope = session => session.isDirect || !(session.guildId || session.channelId) ? '' :
    JSON.stringify([session.platform, session.guildId || session.channelId]);
  const readIcon = createIconLoader();
  let metaCache = { expiresAt: 0, value: null };
  let inFlight = 0;

  async function fetchJson(path, max = MAX_SNAPSHOT_BYTES) {
    if (!base) {
      const err = new Error('竞技场网页地址尚未配置。');
      err.userFacing = true;
      throw err;
    }
    let parsedBase;
    let parsedTarget;
    try {
      parsedBase = new URL(base);
      parsedTarget = new URL(base + path);
    } catch {
      const err = new Error('竞技场网页地址配置无效。');
      err.userFacing = true;
      throw err;
    }
    if (
      (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') ||
      (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:')
    ) {
      const err = new Error('竞技场网页地址仅支持 http 或 https 协议。');
      err.userFacing = true;
      throw err;
    }
    const response = await fetch(base + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error('竞技场服务暂不可用');
    }
    return JSON.parse((await boundedBody(response, max)).toString('utf8'));
  }

  async function fetchMetaCached() {
    const now = Date.now();
    if (metaCache.value && now < metaCache.expiresAt) return metaCache.value;
    const meta = await fetchJson('/arena/meta.json', 8192);
    if (meta && Number.isSafeInteger(meta.currentSeason) && meta.currentSeason >= 1) {
      metaCache = { expiresAt: now + META_CACHE_TTL_MS, value: meta };
    }
    return meta;
  }

  async function fetchSnapshot(code) {
    return normalizeSnapshot(await fetchJson('/api/snapshots/' + code));
  }

  logger.info?.('竞技场出图和群推荐指令已注册');
  const handler = async (session, next, match) => {
    if (!canTriggerInSession(config, session)) return next();
    const action = match[1];
    const value = (match[2] || '').toLowerCase();
    const scope = groupScope(session);
    const writing = action === '推荐添加' || action === '推荐移除';
    if (writing && !isAdminSession(ctx, session)) return textReply('只有 Bot 管理员可以修改竞技场推荐。');
    if (action !== '出图' && !scope) return textReply('竞技场推荐请在对应群里使用。');
    if (action === '推荐' && value && !/^\d{1,3}$/.test(value)) return textReply('用法：竞技场推荐 [赛季号]');
    if (action !== '推荐' && !CODE_PATTERN.test(value)) return textReply('请输入竞技场短码，例如 a0123456789。');

    const key = JSON.stringify([scope, value]);
    try {
      if (action === '推荐') {
        let season = value ? Number(value) : null;
        if (!value) {
          try {
            const meta = await fetchMetaCached();
            if (Number.isSafeInteger(meta?.currentSeason) && meta.currentSeason >= 1) {
              season = meta.currentSeason;
            }
          } catch (metaErr) {
            logger.warn?.('拉取竞技场当前赛季失败，回退查询本群本地推荐：%s', metaErr && metaErr.message ? metaErr.message : metaErr);
          }
          if (!Number.isSafeInteger(season) || season < 1) {
            const localRows = await ctx.database.get(COLLECTION, { scope });
            let maxSeason = 0;
            for (const r of localRows) {
              const s = Number(r?.season);
              if (Number.isSafeInteger(s) && s > maxSeason && safeParseSnapshot(r.snapshot)) {
                maxSeason = s;
              }
            }
            if (maxSeason >= 1) {
              season = maxSeason;
            }
          }
        }
        if (!Number.isSafeInteger(season) || season < 1) return textReply('暂时无法确认当前赛季，请指定赛季号。');
        const rows = await ctx.database.get(COLLECTION, { scope, season }, { sort: { addedAt: 'desc' }, limit: 12 });
        const entries = rows.map(row => ({ code: row.code, data: safeParseSnapshot(row.snapshot) })).filter(row => row.data);
        entries.sort((a, b) => a.data.stage.stage - b.data.stage.stage);
        if (!entries.length) return textReply('本群第 ' + season + ' 赛季暂无推荐编成。');
        const lines = entries.map(({ data, code }) => {
          const beans = totalBeansOf(data);
          const beanText = beans > 0 ? (beans + '豆') : '无豆';
          return '舞台 ' + data.stage.stage + ' · 均分 ' + format(data.result.mean) + ' · ' +
            format(data.result.runs) + ' 次 · ' + beanText + ' · ' + code;
        });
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
        if (row && safeParseSnapshot(row.snapshot)) return textReply('这套编成已在本群推荐列表。');
        const snapshot = await fetchSnapshot(value);
        if (!snapshot) return textReply('未找到有效的竞技场短码。');
        await ctx.database.upsert(COLLECTION, [{
          key, scope, code: value, season: snapshot.stage.season, addedAt: new Date(), snapshot: JSON.stringify(snapshot),
        }], ['key']);
        return textReply('已录入本群推荐：' + stageName(snapshot.stage) + ' · ' + value);
      }
      if (!ctx.puppeteer || typeof ctx.puppeteer.page !== 'function') {
        return textReply('当前未启用 Puppeteer 渲染服务，暂无法生成竞技场结果图。');
      }
      const cooldown = typeof acquireRenderCooldown === 'function' ? acquireRenderCooldown(session) : null;
      if (cooldown && !cooldown.ok) {
        return textReply(`出图正在冷却中，请 ${cooldown.remainSeconds} 秒后再试。`);
      }
      let countedInFlight = false;
      let enteredRenderer = false;
      let keepCooldown = false;
      try {
        const pending = typeof getPendingCount === 'function'
          ? getPendingCount()
          : inFlight + renderer.getPendingRenderCount();
        if (pending >= 4) {
          return textReply('出图队列已满，请稍后再试。');
        }
        inFlight++;
        countedInFlight = true;
        const [row] = scope ? await ctx.database.get(COLLECTION, { key }) : [];
        const snapshot = row ? (safeParseSnapshot(row.snapshot) || await fetchSnapshot(value)) : await fetchSnapshot(value);
        if (!snapshot) return textReply('未找到有效的竞技场短码。');
        const html = await resultHtml(snapshot, value, renderer.escapeHtml, readIcon);
        inFlight--;
        enteredRenderer = true;
        const rendered = await renderer.renderArenaImage({
          getPage: () => ctx.puppeteer.page(),
          html,
        });
        if (!rendered?.buffer || rendered.oversized) {
          if (rendered?.oversized) {
            keepCooldown = true;
            cooldown?.commit?.();
          }
          return textReply('结果图暂时无法生成。');
        }
        keepCooldown = true;
        cooldown?.commit?.();
        return imageReply(Buffer.from(rendered.buffer), value);
      } finally {
        if (countedInFlight && !enteredRenderer) inFlight--;
        if (!keepCooldown) cooldown?.release?.();
      }
    } catch (error) {
      if (error && error.userFacing) return textReply(error.message);
      logger.warn('竞技场指令失败：%s', error.message);
      return textReply('竞技场服务暂不可用，请稍后再试。');
    }
  };
  handler.getInFlightCount = () => inFlight;
  return handler;
}

module.exports = { installArena, parseArenaCommand };
