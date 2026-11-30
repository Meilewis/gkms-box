import assert from 'node:assert/strict';
import test from 'node:test';
import apiSchema from '../koishi-plugin/arena-snapshot.js';
import arena from '../koishi-plugin/arena.js';
import renderer from '../koishi-plugin/renderer.js';
import { postSnapshot, getSnapshot } from '../web/arena-api.mjs';

const code = 'a1234567890';
const snapshot = {
  version: 1,
  stage: { season: 56, stage: 3 },
  loadout: { stageId: 195, params: [2700, 800, 2000, 50], supportBonus: 0.1,
    pItemIds: [1, 0, 0, 0], skillCardIdGroups: [[2, 0, 0, 0, 0], [0, 0, 0, 0, 0]] },
  names: [['<道具>', '', '', ''], ['技能', '', '', '', ''], ['', '', '', '', '']],
  result: { min: 100, max: 111, width: 1, bins: [50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50],
    mean: 106, median: 106, runs: 100, seed: 56003, revision: 'f157c85' },
};

test('竞技场快照幂等、读回一致、KV 隔离，并拒绝无效数据', async () => {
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
  const first = await post(snapshot);
  assert.equal(first.status, 201);
  const { code: savedCode } = await first.json();
  assert.match(savedCode, apiSchema.CODE_PATTERN);
  const again = await post(snapshot);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).code, savedCode);
  assert.deepEqual(await (await getSnapshot({ env, params: { code: savedCode } })).json(), snapshot);
  assert.equal((await getSnapshot({ env, params: { code } })).status, 404);
  assert.equal((await getSnapshot({ env, params: { code: 'g00000123' } })).status, 400);
  assert.equal(kv.get('g00000123'), 'box data');
  assert.equal((await post(snapshot, 'https://other.example')).status, 403);
  assert.equal((await post({ ...snapshot, result: { ...snapshot.result, bins: Array(12).fill(0) } })).status, 400);
  assert.equal((await post({ ...snapshot, extra: 'x'.repeat(17_000) })).status, 400);
});

test('Bot 管理员写入与移除，群友只读，群隔离，出图使用模拟快照', async (t) => {
  const rows = new Map();
  let shortCodeExists = true;
  let requested = 0;
  let rendered = '';
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url) => {
    if (url === 'https://box.example/api/snapshots/' + code) {
      requested++;
      return shortCodeExists ? Response.json(snapshot) : new Response(null, { status: 404 });
    }
    if (url === 'https://box.example/arena/meta.json') return Response.json({ currentSeason: 56 });
    assert.match(url, /^https:\/\/gkimg\.ris\.moe\//);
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
    imageReply: (_buffer, link) => link,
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
  assert.match(await send('竞技场推荐'), /舞台 3 · 均分 106 · 100 次/);
  assert.match(await send('竞技场推荐 55'), /暂无/);
  assert.match(await send('竞技场推荐', { guildId: 'beta' }), /暂无/);
  assert.match(await send('竞技场推荐移除 ' + code, { admin: true, guildId: 'beta' }), /没有这个短码/);
  assert.match(await send('竞技场推荐移除 ' + code), /只有 Bot 管理员/);
  shortCodeExists = false;
  assert.equal(await send('竞技场出图 ' + code), 'https://box.example/arena/?code=' + code);
  assert.match(rendered, /&lt;道具&gt;/);
  assert.match(rendered, /<main id="canvas-root">/);
  assert.match(rendered, /data:image\/webp;base64,/);
  assert.match(rendered, /平均分<br><strong>106/);
  assert.match(await send('竞技场推荐移除 ' + code, { admin: true }), /已移除/);
  shortCodeExists = true;
  assert.equal(await send('竞技场出图 ' + code), 'https://box.example/arena/?code=' + code);
});
