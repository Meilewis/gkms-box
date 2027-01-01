import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const require = createRequire(import.meta.url);
const WebCodec = require(path.join(ROOT, 'web/public/codec.js'));
const PluginCodec = require(path.join(ROOT, 'koishi-plugin/codec.js'));

const bindsIndexUrl = pathToFileURL(path.join(ROOT, 'web/functions/api/binds/index.js')).href;
const bindsCodeUrl = pathToFileURL(path.join(ROOT, 'web/functions/api/binds/[code].js')).href;
const bindsIndexMod = await import(bindsIndexUrl);
const bindsCodeMod = await import(bindsCodeUrl);

const characters = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/public/data/characters.json'), 'utf8'));
const supportCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/public/data/support.json'), 'utf8'));
const cidolCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/public/data/cidol.json'), 'utf8'));

const supportByKey = Object.fromEntries(supportCatalog.map((c) => [c.key, c]));
const cidolByKey = Object.fromEntries(cidolCatalog.map((c) => [c.key, c]));

test('前后端 codec 模块保持字节级完全一致', () => {
  assert.deepEqual(Object.keys(WebCodec), Object.keys(PluginCodec));
  const webHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'web/public/codec.js')))
    .digest('hex');
  const pluginHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'koishi-plugin/codec.js')))
    .digest('hex');
  assert.equal(webHash, pluginHash);
});

test('兼容旧版 Base64 向量 My0wLTQ= 解码与回环重编码', () => {
  const res = WebCodec.decodeSupportBox('My0wLTQ=', supportByKey);
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 1);
  assert.deepEqual(res.items[0], {
    key: '3-0000',
    rarity: '3',
    number: '0000',
    breakLevel: 4,
  });
  assert.equal(res.b64, 'My0wLTQ=');
});

test('支援卡与P卡编码解码、去重排序及非法值拦截', () => {
  const sEnc = WebCodec.encodeSupportBox([
    { rarity: '2', number: '0005', breakLevel: 3 },
    { rarity: '3', number: '0012', breakLevel: 4 },
  ]);
  const sDec = PluginCodec.decodeSupportBox(sEnc, supportByKey);
  assert.equal(sDec.ok, true);
  assert.deepEqual(sDec.map, { '3-0012': 4, '2-0005': 3 });

  const badBreak = WebCodec.decodeSupportBox(Buffer.from('3-0-5').toString('base64'), supportByKey);
  assert.equal(badBreak.ok, false);

  const missingId = WebCodec.decodeSupportBox(Buffer.from('3-9999-4').toString('base64'), supportByKey);
  assert.equal(missingId.ok, false);

  const cEnc = WebCodec.encodeCidolBox(['shro-3-000', 'amao-3-001', 'shro-3-000']);
  const cDec = PluginCodec.decodeCidolBox(cEnc, cidolByKey);
  assert.equal(cDec.ok, true);
  assert.equal(cDec.items.length, 2);
  assert.deepEqual(cDec.set, { 'shro-3-000': true, 'amao-3-001': true });

  const badCidol = WebCodec.decodeCidolBox(Buffer.from('xxxx-3-999').toString('base64'), cidolByKey);
  assert.equal(badCidol.ok, false);

  // 重复支援卡条目：items、map 与回环 b64 必须保持一致（以后者覆盖为准）
  const dupSupB64 = Buffer.from('3-0-4,3-0-1', 'utf8').toString('base64');
  for (const mod of [WebCodec, PluginCodec]) {
    const dupDec = mod.decodeSupportBox(dupSupB64, supportByKey);
    assert.equal(dupDec.ok, true);
    assert.equal(dupDec.items.length, 1);
    assert.equal(dupDec.items[0].breakLevel, 1);
    assert.equal(dupDec.map['3-0000'], 1);
    assert.equal(dupDec.b64, Buffer.from('3-0-1', 'utf8').toString('base64'));
  }
});

test('detectCodePayload 能准确区分短码、S卡、P卡与非法字符串', () => {
  assert.deepEqual(WebCodec.detectCodePayload('G52396342'), { kind: 'short', code: 'g52396342' });

  const supDetect = WebCodec.detectCodePayload('My0wLTQ=', supportByKey, cidolByKey);
  assert.equal(supDetect.kind, 'support');

  const cEnc = WebCodec.encodeCidolBox(['shro-3-000']);
  const cidDetect = WebCodec.detectCodePayload(cEnc, supportByKey, cidolByKey);
  assert.equal(cidDetect.kind, 'cidol');

  const inv = WebCodec.detectCodePayload('not_valid_$$$', supportByKey, cidolByKey);
  assert.equal(inv.kind, 'invalid');

  // P卡非法目录与非法条目形态均应给出 P卡相关错误提示
  const missingCidol = WebCodec.detectCodePayload(
    Buffer.from('xxxx-3-999').toString('base64'),
    supportByKey,
    cidolByKey
  );
  assert.equal(missingCidol.kind, 'invalid');
  assert.match(missingCidol.error, /P卡/);

  const badCidolItem = WebCodec.detectCodePayload(
    Buffer.from('shro-9-000').toString('base64'),
    supportByKey,
    cidolByKey
  );
  assert.equal(badCidolItem.kind, 'invalid');
  assert.match(badCidolItem.error, /P卡/);

  // 原型属性名不应被误判为有效目录卡
  const protoCidol = WebCodec.decodeCidolBox(
    Buffer.from('constructor-3-000').toString('base64'),
    cidolByKey
  );
  assert.equal(protoCidol.ok, false);

  // summarizeBox 遇到原型属性名时不崩溃且忽略未命中 key
  const summaryProto = WebCodec.summarizeBox({
    supportMap: Object.assign(Object.create(null), { '3-0000': 4 }),
    cidolSet: { toString: true, constructor: true },
    supportCatalog,
    cidolCatalog,
    characters,
  });
  assert.equal(summaryProto.support.owned, 1);
  assert.equal(summaryProto.cidol.owned, 0);
});

test('兼容 Box导出器 旧版等级长码与带特训潜能后缀的 P 卡长码', () => {
  // 1. 支援卡旧版等级码（SSR 40/45/50/55/60，SR 30/35/40/45/50）
  const legacySupB64 = Buffer.from('3-0100-42,2-0071-40,3-0001-1,3-0000-60', 'utf8').toString('base64');
  const supDet = PluginCodec.detectCodePayload(legacySupB64, supportByKey, cidolByKey);
  assert.equal(supDet.kind, 'support');
  assert.equal(supDet.decoded.ok, true);
  assert.equal(supDet.decoded.format, 'level');
  assert.deepEqual(supDet.decoded.map, {
    '3-0100': 1,
    '2-0071': 2,
    '3-0001': 0,
    '3-0000': 4,
  });
  assert.equal(
    Buffer.from(supDet.decoded.b64, 'base64').toString('utf8'),
    '3-100-1,3-1-0,3-0-4,2-71-2'
  );

  // 2. 4位补零单张低等级 (3-0000-5) 识别为 level 并换算为 0 破
  const lowLvB64 = Buffer.from('3-0000-5', 'utf8').toString('base64');
  const lowLvDec = WebCodec.decodeSupportBox(lowLvB64, supportByKey);
  assert.equal(lowLvDec.ok, true);
  assert.equal(lowLvDec.format, 'level');
  assert.equal(lowLvDec.map['3-0000'], 0);

  for (const level of [1, 2, 3, 4]) {
    const decode = (raw) => WebCodec.decodeSupportBox(Buffer.from(raw).toString('base64'), supportByKey);
    assert.equal(decode(`3-0000-${level}`).map['3-0000'], 0);
    assert.equal(decode(`3-0-${level}`).map['3-0000'], level);
  }

  // 3. 越界等级必须拒绝；普通突破码 3-0-5 依然拒绝
  assert.equal(WebCodec.decodeSupportBox(Buffer.from('3-0000-65').toString('base64'), supportByKey).ok, false);
  assert.equal(WebCodec.decodeSupportBox(Buffer.from('2-0000-55').toString('base64'), supportByKey).ok, false);
  assert.equal(WebCodec.decodeSupportBox(Buffer.from('3-0-5').toString('base64'), supportByKey).ok, false);

  // 4. P 卡旧版码（附带 -特训-潜能 后缀）应能识别并标准化
  const legacyCidB64 = Buffer.from('amao-3-002-5-1,hski-1-000-6-0', 'utf8').toString('base64');
  const cidDet = PluginCodec.detectCodePayload(legacyCidB64, supportByKey, cidolByKey);
  assert.equal(cidDet.kind, 'cidol');
  assert.equal(cidDet.decoded.ok, true);
  assert.deepEqual(cidDet.decoded.set, { 'amao-3-002': true, 'hski-1-000': true });
  assert.equal(
    Buffer.from(cidDet.decoded.b64, 'base64').toString('utf8'),
    'amao-3-002,hski-1-000'
  );
});

test('summarizeBox 准确统计持有率与各属性/角色进度', () => {
  const summary = PluginCodec.summarizeBox({
    supportMap: { '3-0000': 4, '2-0000': 1 },
    cidolSet: { 'shro-3-000': true },
    supportCatalog,
    cidolCatalog,
    characters,
  });
  assert.equal(summary.support.owned, 2);
  assert.equal(summary.support.maxBreakTotal, 1);
  assert.equal(summary.support.maxBreakSsr, 1);
  assert.equal(summary.cidol.owned, 1);
  const shroStat = summary.cidol.byCharacter.find((c) => c.code === 'shro');
  assert.ok(shroStat && shroStat.owned === 1);
});

function createMockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const putCalls = [];
  const deleteCalls = [];
  return {
    store,
    putCalls,
    deleteCalls,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, val, options) {
      putCalls.push({ key, val: String(val), options });
      store.set(key, String(val));
    },
    async delete(key) {
      deleteCalls.push(key);
      store.delete(key);
    },
  };
}

function createMockCacheStorage() {
  const cacheMap = new Map();
  return {
    default: {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        const val = cacheMap.get(key);
        return val ? new Response(val) : undefined;
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        cacheMap.set(key, await res.text());
      },
    },
  };
}

test('Cloudflare Pages Functions /api/binds 完整读写、TTL、幂等去重、大小限制与限流', async () => {
  const jsonHeaders = { 'Content-Type': 'application/json' };

  // 1. 未配置 KV 时返回 503，且不泄露内部绑定名
  const noKvRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: 'My0wLTQ=' }),
    }),
    env: {},
  });
  assert.equal(noKvRes.status, 503);
  assert.ok(!(await noKvRes.text()).includes('BOX_BINDS'));

  const kv = createMockKv();
  const cEnc = WebCodec.encodeCidolBox(['shro-3-000', 'ttmr-3-000']);

  // 1b. 非 JSON Content-Type 返回 415，跨站 Origin 返回 403
  const badCtRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ box: 'My0wLTQ=' }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(badCtRes.status, 415);

  const badOriginRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: { ...jsonHeaders, Origin: 'https://evil.example.com' },
      body: JSON.stringify({ box: 'My0wLTQ=' }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(badOriginRes.status, 403);

  // 2. 正常写入短码并返回 201，且携带 180 天 expirationTtl
  const postRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: { ...jsonHeaders, Origin: 'https://box.example.com' },
      body: JSON.stringify({ box: 'My0wLTQ=', cidol: cEnc }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(postRes.status, 201);
  assert.equal(postRes.headers.get('x-content-type-options'), 'nosniff');
  const created = await postRes.json();
  assert.match(created.code, /^g\d{8}$/);
  assert.equal(created.box_count, 1);
  assert.equal(created.cidol_count, 2);
  assert.equal(kv.putCalls.length, 2); // 短码记录 + hash 映射
  assert.equal(kv.putCalls[0].options?.expirationTtl, 180 * 24 * 3600);
  assert.equal(kv.putCalls[1].options?.expirationTtl, 180 * 24 * 3600);

  // 3. 幂等去重：相同 payload（含乱序/重复编码规范化后）第二次 POST 返回 200 + 相同 code + reused: true
  const dupBox = Buffer.from('3-0-4,3-0-4').toString('base64');
  const dupRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: ` ${dupBox} `, cidol: cEnc }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(dupRes.status, 200);
  const reused = await dupRes.json();
  assert.equal(reused.code, created.code);
  assert.equal(reused.reused, true);
  assert.equal(kv.putCalls.length, 2);

  // 4. 查询存在的短码返回 200
  const getOk = await bindsCodeMod.onRequestGet({
    request: new Request(`https://box.example.com/api/binds/${created.code}`),
    params: { code: created.code.toUpperCase() },
    env: { BOX_BINDS: kv },
  });
  assert.equal(getOk.status, 200);
  assert.equal(getOk.headers.get('x-content-type-options'), 'nosniff');
  const loaded = await getOk.json();
  assert.equal(loaded.box, 'My0wLTQ=');
  assert.equal(loaded.cidol, cEnc);

  // 5. 查询不存在返回 404（no-store 防负缓存击穿），非法码返回 400
  const get404 = await bindsCodeMod.onRequestGet({
    request: new Request('https://box.example.com/api/binds/g00000000'),
    params: { code: 'g00000000' },
    env: { BOX_BINDS: kv },
  });
  assert.equal(get404.status, 404);
  assert.equal(get404.headers.get('cache-control'), 'no-store');

  const get400 = await bindsCodeMod.onRequestGet({
    request: new Request('https://box.example.com/api/binds/badcode'),
    params: { code: 'badcode' },
    env: { BOX_BINDS: kv },
  });
  assert.equal(get400.status, 400);

  // 5b. KV 读异常返回 503
  const brokenKv = { async get() { throw new Error('kv down'); }, async put() { throw new Error('kv down'); } };
  const get503 = await bindsCodeMod.onRequestGet({
    request: new Request(`https://box.example.com/api/binds/${created.code}`),
    params: { code: created.code },
    env: { BOX_BINDS: brokenKv },
  });
  assert.equal(get503.status, 503);

  // 6. null / 数组 / 非字符串字段 / 非法条目（不回显用户解码明文） -> 400
  for (const invalidBody of ['null', '[]', JSON.stringify({ box: 123, cidol: '' })]) {
    const r = await bindsIndexMod.onRequestPost({
      request: new Request('https://box.example.com/api/binds', { method: 'POST', headers: jsonHeaders, body: invalidBody }),
      env: { BOX_BINDS: kv },
    });
    assert.equal(r.status, 400, `body=${invalidBody} 应返回 400`);
  }

  const longBadItem = 'bad_' + 'x'.repeat(60);
  const longBadRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: Buffer.from(longBadItem).toString('base64') }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(longBadRes.status, 400);
  const longBadJson = await longBadRes.json();
  assert.ok(!longBadJson.message.includes('bad_'), '非法条目报错不得回显用户解码明文');
  assert.ok(longBadJson.message.length < 60);

  // 7. Content-Length > 65536 前置返回 413，且不会调用 request.text()
  let readCalled = false;
  const header413 = await bindsIndexMod.onRequestPost({
    request: {
      url: 'https://box.example.com/api/binds',
      headers: new Headers({ 'content-type': 'application/json', 'content-length': '70000', 'cf-connecting-ip': '203.0.113.10' }),
      async text() {
        readCalled = true;
        return '{}';
      },
    },
    env: { BOX_BINDS: kv },
  });
  assert.equal(header413.status, 413);
  assert.equal(readCalled, false);

  // 8. 实际请求体 > 65536 返回 413
  const bigBodyRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: 'A'.repeat(66000) }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(bigBodyRes.status, 413);

  // 9. 注入 mock caches 测试 POST (5次/min) 与 GET (30次/min) 429 限流
  const hasCachesDesc = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    writable: true,
    value: createMockCacheStorage(),
  });
  try {
    for (let i = 0; i < 5; i += 1) {
      const okPost = await bindsIndexMod.onRequestPost({
        request: new Request('https://box.example.com/api/binds', {
          method: 'POST',
          headers: { ...jsonHeaders, 'cf-connecting-ip': '198.51.100.5' },
          body: JSON.stringify({ box: 'My0wLTQ=', cidol: cEnc }),
        }),
        env: { BOX_BINDS: kv },
      });
      assert.equal(okPost.status, 200);
    }
    const post429 = await bindsIndexMod.onRequestPost({
      request: new Request('https://box.example.com/api/binds', {
        method: 'POST',
        headers: { ...jsonHeaders, 'cf-connecting-ip': '198.51.100.5' },
        body: JSON.stringify({ box: 'My0wLTQ=', cidol: cEnc }),
      }),
      env: { BOX_BINDS: kv },
    });
    assert.equal(post429.status, 429);
    assert.ok(Number(post429.headers.get('retry-after')) >= 1);

    for (let i = 0; i < 30; i += 1) {
      const okGet = await bindsCodeMod.onRequestGet({
        request: new Request(`https://box.example.com/api/binds/${created.code}`, {
          headers: { 'cf-connecting-ip': '198.51.100.6' },
        }),
        params: { code: created.code },
        env: { BOX_BINDS: kv },
      });
      assert.equal(okGet.status, 200);
    }
    const get429 = await bindsCodeMod.onRequestGet({
      request: new Request(`https://box.example.com/api/binds/${created.code}`, {
        headers: { 'cf-connecting-ip': '198.51.100.6' },
      }),
      params: { code: created.code },
      env: { BOX_BINDS: kv },
    });
    assert.equal(get429.status, 429);
    assert.ok(Number(get429.headers.get('retry-after')) >= 1);
  } finally {
    if (hasCachesDesc) {
      Object.defineProperty(globalThis, 'caches', hasCachesDesc);
    } else {
      delete globalThis.caches;
    }
  }
});

test('POST /api/binds 完整对齐 codec.js：支持带空白符 Base64、旧版等级制支援卡码、带特训潜能后缀 P 卡码及回滚清理', async () => {
  const jsonHeaders = { 'Content-Type': 'application/json' };
  const kv = createMockKv();

  // 1. 构造旧版等级制支援卡码 + 带 -特训-潜能 后缀的 P 卡码，并在 Base64 字符串中间混入空格与换行符
  const legacySupRaw = '3-0100-42,2-0071-40,3-0001-1,3-0000-60';
  const legacyCidRaw = 'amao-3-002-5-1,hski-1-000-6-0';
  const rawSupB64 = Buffer.from(legacySupRaw, 'utf8').toString('base64');
  const rawCidB64 = Buffer.from(legacyCidRaw, 'utf8').toString('base64');
  const multilineSupB64 = `  ${rawSupB64.slice(0, 12)}\r\n  ${rawSupB64.slice(12, 24)} \t ${rawSupB64.slice(24)}  `;
  const multilineCidB64 = `\n${rawCidB64.slice(0, 10)}   ${rawCidB64.slice(10)}\r\n`;

  const expectedSupDec = WebCodec.decodeSupportBox(multilineSupB64, supportByKey);
  const expectedCidDec = WebCodec.decodeCidolBox(multilineCidB64, cidolByKey);
  assert.equal(expectedSupDec.ok, true);
  assert.equal(expectedCidDec.ok, true);

  const postLegacyRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: { ...jsonHeaders, Origin: 'https://box.example.com' },
      body: JSON.stringify({ box: multilineSupB64, cidol: multilineCidB64 }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(postLegacyRes.status, 201);
  assert.equal(postLegacyRes.headers.get('access-control-allow-origin'), 'https://box.example.com');
  const created = await postLegacyRes.json();
  assert.match(created.code, /^g\d{8}$/);
  assert.equal(created.box_count, 4);
  assert.equal(created.cidol_count, 2);
  // 规范化落库的 Base64 必须与 codec.js 标准重编码结果字节级一致
  assert.equal(created.box, expectedSupDec.b64);
  assert.equal(created.cidol, expectedCidDec.b64);

  // 通过 GET /api/binds/:code 读回并由插件端 PluginCodec 无缝解码为突破数与标准 P 卡集合
  const getRes = await bindsCodeMod.onRequestGet({
    request: new Request(`https://box.example.com/api/binds/${created.code}`),
    params: { code: created.code },
    env: { BOX_BINDS: kv },
  });
  assert.equal(getRes.status, 200);
  const loaded = await getRes.json();
  const roundtripSup = PluginCodec.decodeSupportBox(loaded.box, supportByKey);
  const roundtripCid = PluginCodec.decodeCidolBox(loaded.cidol, cidolByKey);
  assert.equal(roundtripSup.ok, true);
  assert.equal(roundtripSup.format, 'break');
  assert.deepEqual(roundtripSup.map, {
    '3-0100': 1,
    '2-0071': 2,
    '3-0001': 0,
    '3-0000': 4,
  });
  assert.equal(roundtripCid.ok, true);
  assert.deepEqual(roundtripCid.set, { 'amao-3-002': true, 'hski-1-000': true });

  // 2. 用等价的新版标准突破码 + 无后缀 P 卡码再次提交时，哈希幂等去重应直接复用刚才的短码
  const postModernRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: expectedSupDec.b64, cidol: expectedCidDec.b64 }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(postModernRes.status, 200);
  const reused = await postModernRes.json();
  assert.equal(reused.reused, true);
  assert.equal(reused.code, created.code);

  // 3. 4 位前导零单张低等级 (3-0000-4, 3-0000-5) 按等级模式折算为 0 破；而 3-0-4 保持 4 破
  for (const lv of [4, 5]) {
    const res = await bindsIndexMod.onRequestPost({
      request: new Request('https://box.example.com/api/binds', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ box: Buffer.from(`3-0000-${lv}`).toString('base64') }),
      }),
      env: { BOX_BINDS: kv },
    });
    assert.ok(res.status === 201 || res.status === 200);
    const data = await res.json();
    assert.equal(Buffer.from(data.box, 'base64').toString('utf8'), '3-0-0');
  }

  // 4. 越界等级 (>60 / >50)、非法突破数 (3-0-5) 与越界 P 卡特训潜能后缀依然严格拒绝 400
  for (const badBoxRaw of ['3-0000-65', '2-0000-55', '3-0-5']) {
    const badRes = await bindsIndexMod.onRequestPost({
      request: new Request('https://box.example.com/api/binds', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ box: Buffer.from(badBoxRaw).toString('base64') }),
      }),
      env: { BOX_BINDS: kv },
    });
    assert.equal(badRes.status, 400, `非法支援卡 ${badBoxRaw} 必须返回 400`);
  }
  const badCidSuffixRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ cidol: Buffer.from('amao-3-002-9-9').toString('base64') }),
    }),
    env: { BOX_BINDS: kv },
  });
  assert.equal(badCidSuffixRes.status, 400);

  // 5. OPTIONS 预检 CORS 回显对齐（同源/白名单放行回显 Origin，跨站拦截 403）
  const optSameOrigin = await bindsIndexMod.onRequestOptions({
    request: new Request('https://box.example.com/api/binds', {
      method: 'OPTIONS',
      headers: { Origin: 'https://box.example.com' },
    }),
    env: {},
  });
  assert.equal(optSameOrigin.status, 204);
  assert.equal(optSameOrigin.headers.get('access-control-allow-origin'), 'https://box.example.com');
  assert.equal(optSameOrigin.headers.get('vary'), 'Origin');

  const optEvilOrigin = await bindsIndexMod.onRequestOptions({
    request: new Request('https://box.example.com/api/binds', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    }),
    env: {},
  });
  assert.equal(optEvilOrigin.status, 403);
  assert.equal(optEvilOrigin.headers.get('access-control-allow-origin'), null);

  // 6. KV 第二步写入 hashKey 失败时自动 delete 清理第一步写入的孤立短码键并返回 503
  const failSecondPutKv = createMockKv();
  let putCount = 0;
  failSecondPutKv.put = async (key, val) => {
    putCount += 1;
    if (putCount === 2) {
      throw new Error('simulated second put failure');
    }
    failSecondPutKv.store.set(key, String(val));
  };
  const partialFailRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: Buffer.from('3-2-3').toString('base64') }),
    }),
    env: { BOX_BINDS: failSecondPutKv },
  });
  assert.equal(partialFailRes.status, 503);
  assert.equal(failSecondPutKv.deleteCalls.length, 1);
  assert.equal(failSecondPutKv.store.size, 0, '回滚后不应残留孤立短码记录');

  // 7. 4位补零含 0 破的支援卡代码不得误判为等级模式而清空满破；GET 短码无 Origin 须带 Vary: Origin；POST 缺 Content-Type 返回 415
  const zeroBreakPad = Buffer.from('3-0000-0,3-0001-4', 'utf8').toString('base64');
  const decZeroPad = WebCodec.decodeSupportBox(zeroBreakPad, supportByKey);
  assert.equal(decZeroPad.ok, true);
  assert.equal(decZeroPad.format, 'break');
  assert.deepEqual(decZeroPad.map, { '3-0000': 0, '3-0001': 4 });

  const kv2 = createMockKv();
  const missingCtRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      body: JSON.stringify({ box: 'My0wLTQ=' }),
    }),
    env: { BOX_BINDS: kv2 },
  });
  assert.equal(missingCtRes.status, 415, '缺少 Content-Type 必须返回 415');

  const waitPromises = [];
  const createRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: 'My0wLTQ=' }),
    }),
    env: { BOX_BINDS: kv2 },
    waitUntil: (p) => waitPromises.push(p),
  });
  assert.equal(createRes.status, 201);
  const { code: createdCode } = await createRes.json();

  // 复用已有短码时应通过 waitUntil 触发 TTL 续期
  const reuseRes = await bindsIndexMod.onRequestPost({
    request: new Request('https://box.example.com/api/binds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ box: 'My0wLTQ=' }),
    }),
    env: { BOX_BINDS: kv2 },
    waitUntil: (p) => waitPromises.push(p),
  });
  assert.equal(reuseRes.status, 200);
  assert.ok(waitPromises.length >= 1, '复用短码应通过 waitUntil 异步续期 KV TTL');
  await Promise.all(waitPromises);

  // GET /api/binds/:code 无 Origin 时仍须携带 Vary: Origin
  const getNoOrigin = await bindsCodeMod.onRequestGet({
    request: new Request(`https://box.example.com/api/binds/${createdCode}`),
    params: { code: createdCode },
    env: { BOX_BINDS: kv2 },
  });
  assert.equal(getNoOrigin.status, 200);
  assert.equal(getNoOrigin.headers.get('vary'), 'Origin');
});
