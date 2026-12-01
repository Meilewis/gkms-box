import assert from 'node:assert/strict';
import test from 'node:test';
import apiSchema from '../koishi-plugin/arena-snapshot.js';
import * as webSchema from '../web/arena-snapshot.mjs';
import arena from '../koishi-plugin/arena.js';
import renderer from '../koishi-plugin/renderer.js';
import { postSnapshot, getSnapshot } from '../web/arena-api.mjs';

const code = 'a1234567890';
// 兼容旧版 5+5 无豆快照
const legacySnapshot = {
  version: 1,
  stage: { season: 56, stage: 3 },
  loadout: { stageId: 195, params: [2700, 800, 2000, 50], supportBonus: 0.1,
    pItemIds: [1, 0, 0, 0], skillCardIdGroups: [[2, 0, 0, 0, 0], [0, 0, 0, 0, 0]] },
  names: [['<道具>', '', '', ''], ['技能', '', '', '', ''], ['', '', '', '', '']],
  result: { min: 100, max: 111, width: 1, bins: [50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50],
    mean: 106, median: 106, runs: 100, seed: 56003, revision: 'f157c85' },
};

// 游戏真实 6+6 带豆快照
const beanSnapshot = {
  version: 1,
  stage: { season: 56, stage: 3 },
  loadout: {
    stageId: 195, params: [2700, 800, 2000, 50], supportBonus: 0.1,
    pItemIds: [1, 0, 0, 0],
    skillCardIdGroups: [
      [417, 419, 0, 0, 0, 0],
      [421, 0, 0, 0, 0, 0],
    ],
    customizationGroups: [
      [{ '59': 2, '37': 1 }, {}, {}, {}, {}, {}],
      [{ '29': 1 }, {}, {}, {}, {}, {}],
    ],
  },
  names: [
    ['<道具>', '', '', ''],
    ['潜在能力+', 'カウントダウン+', '', '', '', ''],
    ['プライド+', '', '', '', '', ''],
  ],
  result: { min: 100, max: 111, width: 1, bins: [50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50],
    mean: 106, median: 106, runs: 100, seed: 56003, revision: 'f157c85' },
};

test('竞技场快照支持 5+5 旧版与 6+6 带豆新版、幂等读回、KV 隔离并拒绝非法豆数', async () => {
  const kv = new Map([['g00000123', 'box data']]);
  const env = { BOX_BINDS: {
    get: async key => kv.get(key),
    put: async (key, body, opts) => {
      assert.equal(opts.expirationTtl, 180 * 86400);
      kv.set(key, body);
    },
  } };
  const post = (data, origin = 'https://box.example') => postSnapshot({
    env, request: new Request('https://box.example/api/snapshots', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }),
  });

  // 1. 旧版 5+5 无豆快照向后兼容
  const first = await post(legacySnapshot);
  assert.equal(first.status, 201);
  const { code: savedCode } = await first.json();
  assert.match(savedCode, apiSchema.CODE_PATTERN);
  const again = await post(legacySnapshot);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).code, savedCode);
  assert.deepEqual(await (await getSnapshot({ env, params: { code: savedCode } })).json(), legacySnapshot);

  // 2. 新版 6+6 带豆快照：键序规范化幂等、且带豆与无豆短码不同
  const beanRes = await post(beanSnapshot);
  assert.equal(beanRes.status, 201);
  const { code: beanCode } = await beanRes.json();
  const reordered = structuredClone(beanSnapshot);
  reordered.loadout.customizationGroups[0][0] = { '37': 1, '59': 2 };
  const beanAgain = await post(reordered);
  assert.equal(beanAgain.status, 200);
  assert.equal((await beanAgain.json()).code, beanCode);

  const noBean6 = structuredClone(beanSnapshot);
  delete noBean6.loadout.customizationGroups;
  const noBeanRes = await post(noBean6);
  assert.equal(noBeanRes.status, 201);
  const { code: noBeanCode } = await noBeanRes.json();
  assert.notEqual(noBeanCode, beanCode);

  // 3. 拒绝单卡超 3 豆与空槽带豆
  const overBean = structuredClone(beanSnapshot);
  overBean.loadout.customizationGroups[0][0] = { '59': 2, '37': 2 };
  assert.equal((await post(overBean)).status, 400);
  const emptySlotBean = structuredClone(beanSnapshot);
  emptySlotBean.loadout.customizationGroups[0][2] = { '59': 1 };
  assert.equal((await post(emptySlotBean)).status, 400);

  // 4. 其它隔离与安全边界
  assert.equal((await getSnapshot({ env, params: { code } })).status, 404);
  assert.equal((await getSnapshot({ env, params: { code: 'g00000123' } })).status, 400);
  assert.equal(kv.get('g00000123'), 'box data');
  assert.equal((await post(legacySnapshot, 'https://other.example')).status, 403);
  assert.equal((await post({ ...legacySnapshot, result: { ...legacySnapshot.result, bins: Array(12).fill(0) } })).status, 400);
  assert.equal((await post({ ...legacySnapshot, extra: 'x'.repeat(17_000) })).status, 413);

  // 4b. supportBonus 150% 放行、超 200%/超 999 赛季/BiDi 控制符拒绝，GET 缓存与损坏/故障状态码
  const highBonus = structuredClone(legacySnapshot);
  highBonus.loadout.supportBonus = 1.5;
  assert.equal((await post(highBonus)).status, 201);
  const overBonus = structuredClone(legacySnapshot);
  overBonus.loadout.supportBonus = 2.001;
  assert.equal((await post(overBonus)).status, 400);
  const overSeason = structuredClone(legacySnapshot);
  overSeason.stage.season = 1000;
  assert.equal((await post(overSeason)).status, 400);
  const bidiName = structuredClone(legacySnapshot);
  bidiName.names[0][0] = 'safe\u202eevil';
  assert.equal((await post(bidiName)).status, 400);

  const okGet = await getSnapshot({ env, params: { code: savedCode } });
  assert.equal(okGet.status, 200);
  assert.equal(okGet.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal(okGet.headers.get('x-content-type-options'), 'nosniff');

  kv.set('arena:snapshot:a9999999999', '{broken_json');
  assert.equal((await getSnapshot({ env, params: { code: 'a9999999999' } })).status, 500);
  const brokenKvEnv = { BOX_BINDS: { get: async () => { throw new Error('kv down'); } } };
  assert.equal((await getSnapshot({ env: brokenKvEnv, params: { code: savedCode } })).status, 503);

  // 5. 前后端 arena-snapshot 模块完全等价
  assert.equal(webSchema.CODE_PATTERN.source, apiSchema.CODE_PATTERN.source);
  assert.equal(webSchema.MAX_SNAPSHOT_BYTES, apiSchema.MAX_SNAPSHOT_BYTES);
  assert.deepEqual(webSchema.normalizeSnapshot(beanSnapshot), apiSchema.normalizeSnapshot(beanSnapshot));
  assert.equal(webSchema.normalizeSnapshot(overBean), null);
});

test('Bot 管理员写入与移除、群隔离、缓存复用、6+6 带豆出图与损坏行容错', async (t) => {
  const rows = new Map();
  let shortCodeExists = true;
  let requested = 0;
  let metaFetches = 0;
  let iconFetches = 0;
  let rendered = '';
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url) => {
    if (url === 'https://box.example/api/snapshots/' + code) {
      requested++;
      return shortCodeExists ? Response.json(beanSnapshot) : new Response(null, { status: 404 });
    }
    if (url === 'https://box.example/arena/meta.json') {
      metaFetches++;
      return Response.json({ currentSeason: 56 });
    }
    assert.match(url, /^https:\/\/gkimg\.ris\.moe\//);
    iconFetches++;
    return new Response('RIFF0000WEBP', { headers: { 'Content-Type': 'image/webp' } });
  };
  const query = (filter) => [...rows.values()].filter(row => Object.entries(filter).every(([k, v]) => row[k] === v));
  const ctx = {
    model: { extend() {} },
    database: {
      async get(_table, filter, options) { return query(filter).slice(0, options?.limit ?? rows.size); },
      async upsert(_table, records) { for (const row of records) rows.set(row.key, row); },
      async remove(_table, filter) { for (const row of query(filter)) rows.delete(row.key); },
    },
    puppeteer: { page() {} },
  };
  const middleware = arena.installArena(ctx, { webUrl: 'https://box.example' }, {
    canTriggerInSession: (_config, s) => s.mentioned,
    isAdminSession: (_ctx, s) => s.admin,
    textReply: s => s,
    imageReply: (_buffer, outCode) => 'arena:' + outCode,
    logger: { warn() {} },
    renderer: { ...renderer, renderArenaImage: async ({ html }) => {
      rendered = html;
      return { buffer: Buffer.from('image') };
    }},
  });
  const send = (content, opts = {}) => middleware({
    platform: 'qq', guildId: 'alpha', mentioned: true, admin: false, content, ...opts,
  }, () => 'next', arena.parseArenaCommand(content));

  assert.equal(await send('竞技场推荐', { mentioned: false }), 'next');
  assert.match(await send('竞技场推荐添加 ' + code), /只有 Bot 管理员/);
  assert.equal(requested, 0);
  assert.match(await send('竞技场推荐添加 ' + code, { admin: true, isDirect: true }), /对应群/);
  assert.match(await send('竞技场推荐添加 ' + code, { admin: true }), /已录入/);
  assert.match(await send('竞技场推荐添加 ' + code, { admin: true }), /已在本群/);
  assert.equal(rows.size, 1);

  // 注入一条坏 JSON 记录，验证推荐查询容错不崩
  rows.set('corrupt', { key: 'corrupt', scope: JSON.stringify(['qq', 'alpha']), code: 'a0000000000', season: 56, snapshot: '{broken' });
  const recText = await send('竞技场推荐');
  assert.match(recText, /舞台 3 · 均分 106 · 100 次 · 4豆/);
  // 第二次查询应命中 meta.json 缓存
  await send('竞技场推荐');
  assert.equal(metaFetches, 1);

  assert.match(await send('竞技场推荐 55'), /暂无/);
  assert.match(await send('竞技场推荐', { guildId: 'beta' }), /暂无/);
  assert.match(await send('竞技场推荐移除 ' + code, { admin: true, guildId: 'beta' }), /没有这个短码/);
  assert.match(await send('竞技场推荐移除 ' + code), /只有 Bot 管理员/);

  // 6+6 带豆出图与图标跨请求缓存复用
  shortCodeExists = false;
  assert.equal(await send('竞技场出图 ' + code), 'arena:' + code);
  assert.match(rendered, /&lt;道具&gt;/);
  assert.match(rendered, /<main id="canvas-root">/);
  assert.match(rendered, /data:image\/webp;base64,/);
  assert.match(rendered, /带豆 4 颗/);
  assert.match(rendered, /●●● 3豆/);
  assert.match(rendered, /●○○ 1豆/);
  assert.match(rendered, /repeat\(6,minmax\(0,1fr\)\)/);
  const firstIconFetches = iconFetches;
  assert.equal(firstIconFetches, 4);

  // 第二次出图命中图标缓存，不应再请求外网
  assert.equal(await send('竞技场出图 ' + code), 'arena:' + code);
  assert.equal(iconFetches, firstIconFetches);

  assert.match(await send('竞技场推荐移除 ' + code, { admin: true }), /已移除/);
  shortCodeExists = true;
  assert.equal(await send('竞技场出图 ' + code), 'arena:' + code);

  const origPuppeteer = ctx.puppeteer;
  ctx.puppeteer = null;
  assert.match(await send('竞技场出图 ' + code), /Puppeteer/);
  ctx.puppeteer = origPuppeteer;
});
