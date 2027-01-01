import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'web', 'public');

// ---------------------------------------------------------------------------
// 极简 koishi 桩
// ---------------------------------------------------------------------------
const KOISHI_STUB_ID = '\u0000koishi-stub-gkms-box';

function createChainableSchema() {
  const target = function schema() {};
  const proxy = new Proxy(target, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => '[Schema]';
      return proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

function unescapeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

const hStub = {
  text(s) {
    return { type: 'text', attrs: { content: String(s) }, children: [] };
  },
  escape(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },
  image(data, mime, attrs = {}) {
    return {
      type: 'image',
      attrs: typeof data === 'string' ? { src: data, ...attrs } : { data, mime, ...attrs },
      children: [],
    };
  },
  parse(src) {
    const tokens = [];
    const tagRe = /<\/?(?:at|quote|forward)(?:\s+[^>]*)?\/?>/g;
    let last = 0;
    let m;
    while ((m = tagRe.exec(src))) {
      if (m.index > last) tokens.push({ type: 'text', text: unescapeXml(src.slice(last, m.index)) });
      tokens.push({ type: 'tag', raw: m[0] });
      last = tagRe.lastIndex;
    }
    if (last < src.length) tokens.push({ type: 'text', text: unescapeXml(src.slice(last)) });

    const stack = [{ children: [] }];
    for (const tk of tokens) {
      const top = stack[stack.length - 1];
      if (tk.type === 'text') {
        top.children.push(hStub.text(tk.text));
        continue;
      }
      const raw = tk.raw;
      if (raw.startsWith('</')) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const selfClosing = raw.endsWith('/>');
      const nameMatch = /^<([a-z]+)/i.exec(raw);
      const tagName = nameMatch ? nameMatch[1].toLowerCase() : 'unknown';
      const idMatch = /\bid="([^"]*)"/.exec(raw);
      const nameAttr = /\bname="([^"]*)"/.exec(raw);
      const attrs = {};
      if (idMatch) attrs.id = idMatch[1];
      if (nameAttr) attrs.name = nameAttr[1];
      const node = { type: tagName, attrs, children: [] };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    }
    return stack[0].children;
  },
};

const koishiStub = { Schema: createChainableSchema(), h: hStub };
const origResolve = Module._resolveFilename;
const origLoad = Module._load;
Module._resolveFilename = function (req, ...rest) {
  if (req === 'koishi') return KOISHI_STUB_ID;
  return origResolve.call(this, req, ...rest);
};
Module._load = function (req, ...rest) {
  if (req === 'koishi' || req === KOISHI_STUB_ID) return koishiStub;
  return origLoad.call(this, req, ...rest);
};

const Plugin = require(path.join(ROOT, 'koishi-plugin', 'index.js'));
const Renderer = require(path.join(ROOT, 'koishi-plugin', 'renderer.js'));
const HifXlsxImporter = require(path.join(ROOT, 'koishi-plugin', 'hif-xlsx-importer.js'));

const characters = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'data', 'characters.json'), 'utf8'));

// ---------------------------------------------------------------------------
// 测试辅助：内存 Mock 数据库、Ctx、Page
// ---------------------------------------------------------------------------

function matchQuery(row, query) {
  for (const [k, v] of Object.entries(query || {})) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createMockDb() {
  const tables = new Map();
  const primaries = new Map();
  const ensure = (t) => {
    if (!tables.has(t)) tables.set(t, []);
    return tables.get(t);
  };
  return {
    tables,
    setPrimary(t, key) {
      primaries.set(t, key);
    },
    async get(t, query) {
      return ensure(t).filter((r) => matchQuery(r, query)).map((r) => ({ ...r }));
    },
    async upsert(t, rows) {
      const pk = primaries.get(t) || 'userKey';
      const arr = ensure(t);
      for (const doc of rows) {
        const idx = arr.findIndex((r) => r[pk] === doc[pk]);
        if (idx >= 0) arr[idx] = { ...doc };
        else arr.push({ ...doc });
      }
    },
    async remove(t, query) {
      const arr = ensure(t);
      tables.set(
        t,
        arr.filter((r) => !matchQuery(r, query))
      );
    },
  };
}

function createFakePage(options = {}) {
  let requestHandler = null;
  const handlers = {
    continueCalls: [],
    abortCalls: [],
    closed: false,
    setViewportCalls: [],
  };
  const page = {
    handlers,
    async setRequestInterception(enabled) {
      handlers.interception = enabled;
    },
    on(evt, fn) {
      if (evt === 'request') requestHandler = fn;
    },
    async setViewport(vp) {
      handlers.setViewportCalls.push(vp);
    },
    async setContent(html) {
      handlers.html = html;
      if (typeof options.onSetContent === 'function') {
        await options.onSetContent(html, page);
      }
    },
    async evaluate() {
      if (typeof options.onEvaluate === 'function') {
        return options.onEvaluate();
      }
    },
    async $(selector) {
      if (selector !== '#canvas-root') return null;
      return {
        async boundingBox() {
          return options.boundingBox || { x: 0, y: 0, width: 1400, height: 800 };
        },
      };
    },
    async screenshot({ quality }) {
      if (typeof options.onScreenshot === 'function') {
        return options.onScreenshot(quality);
      }
      return Buffer.alloc(1024, 1);
    },
    async close() {
      handlers.closed = true;
    },
    emitRequest(url) {
      if (!requestHandler) return;
      requestHandler({
        url: () => url,
        isInterceptResolutionHandled: () => false,
        continue() {
          handlers.continueCalls.push(url);
        },
        abort() {
          handlers.abortCalls.push(url);
        },
      });
    },
  };
  return page;
}

function createMockCtx(db, configOverrides = {}, pageFactory = () => createFakePage()) {
  const middlewares = [];
  const logs = { info: [], warn: [], error: [] };
  const fmt = (args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');

  const ctx = {
    baseDir: ROOT,
    database: db,
    puppeteer: {
      page: () => pageFactory(),
    },
    model: {
      extend(table, _fields, opts = {}) {
        if (opts.primary) db.setPrimary(table, opts.primary);
      },
    },
    logger() {
      return {
        info: (...a) => logs.info.push(fmt(a)),
        warn: (...a) => logs.warn.push(fmt(a)),
        error: (...a) => logs.error.push(fmt(a)),
      };
    },
    middleware(fn) {
      middlewares.push(fn);
    },
    setInterval() {
      return {};
    },
    setTimeout() {
      return {};
    },
    async dispatch(session) {
      let nextCalled = false;
      const ret = await middlewares[0](session, async () => {
        nextCalled = true;
        return 'NEXT';
      });
      return { ret, nextCalled };
    },
    logs,
  };

  Plugin.apply(ctx, {
    webUrl: 'https://box.example.com',
    apiBaseUrl: 'https://box.example.com',
    dataDir: DATA_DIR,
    requireAt: true,
    allowDirectWithoutAt: true,
    cooldownSeconds: 20,
    slangCooldownSeconds: 120,
    bindSuccessRecallSeconds: 30,
    boxQueryRecallSeconds: 30,
    botDisplayName: 'Hiro',
    ...configOverrides,
  });

  return ctx;
}

function createSession(text, overrides = {}) {
  const sent = [];
  return {
    platform: 'qq',
    selfId: 'bot001',
    userId: 'u100',
    channelId: 'ch1',
    username: '制作人',
    author: { nick: '制作人' },
    isDirect: false,
    content: `<at id="bot001"/> ${text}`,
    elements: [
      { type: 'at', attrs: { id: 'bot001' }, children: [] },
      { type: 'text', attrs: { content: ` ${text}` }, children: [] },
    ],
    stripped: { appel: true, content: text },
    sent,
    async send(payload) {
      sent.push(payload);
      return [`msg-${sent.length}`];
    },
    bot: {
      async deleteMessage() {},
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// G-H1：恶意 Base64 与恶意昵称一律以 h.text 输出并做截断
// ---------------------------------------------------------------------------
test('G-H1: 恶意 Base64 解码报错与恶意昵称一律输出为 text 元素且截断', async () => {
  const db = createMockDb();
  const ctx = createMockCtx(db);

  // 1. 恶意 Base64 解码为 <at type="all"/> + 超长内容，报错须包装为 h.text 且严禁回显任何恶意明文
  const evilRaw = '<at type="all"/>' + 'A'.repeat(120);
  const evilB64 = Buffer.from(evilRaw).toString('base64');
  const { ret: bindRet, nextCalled } = await ctx.dispatch(createSession(`绑定 ${evilB64}`));
  assert.equal(nextCalled, false);
  assert.equal(bindRet.type, 'text', '绑定失败提示必须是 h.text 元素而非原始字符串');
  assert.ok(bindRet.attrs.content.includes('绑定失败：'));
  assert.ok(!bindRet.attrs.content.includes('<at'), '绑定失败提示不得回显恶意解码标签');
  assert.ok(!bindRet.attrs.content.includes('AAAA'), '绑定失败提示不得回显超长用户明文');
  assert.ok(bindRet.attrs.content.length < 140);

  // 2. 先绑定成功，再构造超长恶意昵称查box（无图文字统计/失败兜底路径也均经 textReply）
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u100',
      shortCode: '',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  // 制造一个返回 oversized 的 ctx 来检查纯文本响应里的 ownerLabel 截断与 h.text 包装
  const oversizedCtx = createMockCtx(db, {}, () =>
    createFakePage({ onScreenshot: () => Buffer.alloc(Renderer.MAX_JPEG_BYTES + 100) })
  );
  const evilNick = '<img src="file:///etc/passwd"/>'.repeat(3);
  const qSession = createSession('查box', {
    author: { nick: evilNick },
    username: evilNick,
  });
  const { ret: qRet } = await oversizedCtx.dispatch(qSession);
  assert.equal(qRet.type, 'text', 'oversized 统计回退必须返回 h.text 元素');
  assert.ok(!qRet.attrs.content.includes(evilNick), '恶意超长昵称应截断为 <=32 字');
  assert.ok(qRet.attrs.content.includes('…'));
});

// ---------------------------------------------------------------------------
// G-M1：绑定指令明确错误提示 vs 普通句子放行 & help 触发词收紧
// ---------------------------------------------------------------------------
test('G-M1: 普通句子「绑定身份证...」与单独「box」放行 next()；明确绑定指令错误码提示格式有误', async (t) => {
  const db = createMockDb();
  const ctx = createMockCtx(db);

  // 与「绑定」指令无关的普通句子应放行 next()
  assert.equal((await ctx.dispatch(createSession('绑定身份证后无法解绑怎么办'))).nextCalled, true);
  assert.equal((await ctx.dispatch(createSession('绑定的账号怎么改'))).nextCalled, true);
  assert.equal((await ctx.dispatch(createSession('今天绑定了吗'))).nextCalled, true);

  // 明确发送「绑定 <非法内容> / 绑定box <非法内容> / box绑定 <非法内容>」不再静默无响应，而是返回格式错误提示
  for (const badCmd of ['绑定 原神 1234', '绑定 12345678', '绑定 g1234567', '绑定box invalid_code', 'box绑定 xyz']) {
    const badRes = await ctx.dispatch(createSession(badCmd));
    assert.equal(badRes.nextCalled, false, `${badCmd} 应明确提示错误而非静默忽略`);
    assert.equal(badRes.ret.type, 'text');
    assert.match(badRes.ret.attrs.content, /绑定失败：.*9 位绑定短码/);
  }
  // 单独 box 应放行；绑定 / box帮助 触发帮助且绝不含裸 http(s):// URL
  assert.equal((await ctx.dispatch(createSession('box'))).nextCalled, true);
  assert.equal((await ctx.dispatch(createSession('box 怎么用'))).nextCalled, true);

  const helpRes = await ctx.dispatch(createSession('box帮助'));
  assert.equal(helpRes.nextCalled, false);
  assert.equal(helpRes.ret.type, 'text');
  assert.match(helpRes.ret.attrs.content, /学园偶像大师 BOX 助手/);
  assert.ok(!/https?:\/\//i.test(helpRes.ret.attrs.content), '帮助文案不得含裸 URL 防 QQ 拦截');

  const emptyBindRes = await ctx.dispatch(createSession('绑定'));
  assert.equal(emptyBindRes.nextCalled, false);
  assert.ok(!/https?:\/\//i.test(emptyBindRes.ret.attrs.content), '缺参绑定引导不得含裸 URL 防 QQ 拦截');

  // 绑定My0wLTQ=（无空格）成功
  const sDirect = createSession('绑定My0wLTQ=');
  const res1 = await ctx.dispatch(sDirect);
  assert.equal(res1.nextCalled, false);
  assert.equal(sDirect.sent.length, 1);
  assert.equal(sDirect.sent[0].type, 'text');
  assert.match(sDirect.sent[0].attrs.content, /BOX 绑定成功/);

  // Mock fetch 测试 绑定+g12345678 与 绑定box g12345678
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ code: 'g12345678', box: 'My0wLTQ=', cidol: '' }), { status: 200 })
  );
  const sPlus = createSession('绑定+g12345678');
  await ctx.dispatch(sPlus);
  assert.match(sPlus.sent[0].attrs.content, /BOX 绑定成功/);

  const sBox = createSession('绑定box g12345678');
  await ctx.dispatch(sBox);
  assert.match(sBox.sent[0].attrs.content, /BOX 绑定成功/);
});

// ---------------------------------------------------------------------------
// G-M2 & L3 & L4 & L8 & L13
// ---------------------------------------------------------------------------
test('G-M2 / L3 / L4 / L8 / L13 边界安全与异常兜底检查', async (t) => {
  // G-M2: sendAndAutoRecall 异常兜底与 oversized 分支
  const logger = { info() {}, warn() {}, error() {} };
  const dummyCtx = { setTimeout() {} };
  const sErrWithFallback = createSession('', {
    async send(payload) {
      sErrWithFallback.sent.push(payload);
      if (sErrWithFallback.sent.length === 1) throw new Error('send image failed');
      return ['fallback-1'];
    },
  });
  const r1 = await Plugin.sendAndAutoRecall(
    dummyCtx,
    sErrWithFallback,
    ['img'],
    30,
    logger,
    '拼图',
    '文字兜底内容'
  );
  assert.equal(r1, undefined, '绝不返回原 payload 导致框架重发');
  assert.equal(sErrWithFallback.sent.length, 2);
  assert.equal(sErrWithFallback.sent[1].type, 'text');
  assert.equal(sErrWithFallback.sent[1].attrs.content, '文字兜底内容');

  const sErrNoFallback = createSession('', {
    async send() {
      throw new Error('send bind failed');
    },
  });
  const r2 = await Plugin.sendAndAutoRecall(dummyCtx, sErrNoFallback, 'hi', 30, logger, '绑定');
  assert.equal(r2, undefined);

  // L3: fetchShortBindRecord 限制响应体积与字段类型
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('ok', { status: 200, headers: { 'content-length': String(300000) } })
  );
  await assert.rejects(Plugin.fetchShortBindRecord('https://box.example.com', 'g12345678'), /体积异常/);

  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('{' + '"a":"' + 'x'.repeat(270000) + '"}', { status: 200 })
  );
  await assert.rejects(Plugin.fetchShortBindRecord('https://box.example.com', 'g12345678'), /体积异常/);

  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify([]), { status: 200 })
  );
  await assert.rejects(Plugin.fetchShortBindRecord('https://box.example.com', 'g12345678'), /格式无效/);

  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ box: 123 }), { status: 200 })
  );
  await assert.rejects(Plugin.fetchShortBindRecord('https://box.example.com', 'g12345678'), /box 格式无效/);

  // 中间件测试 L8 + L4
  const db = createMockDb();
  const ctx = createMockCtx(db);

  // L8: 无 session.userId 拒绝
  const noUserRes = await ctx.dispatch(createSession('查box', { userId: '' }));
  assert.equal(noUserRes.ret.type, 'text');
  assert.match(noUserRes.ret.attrs.content, /无法识别你的账号/);

  // L4: 全角 ＠某人 与 @他人元素均拦截
  const fullWidthAt = await ctx.dispatch(createSession('查box ＠小明'));
  assert.match(fullWidthAt.ret.attrs.content, /不支持 @群友/);

  const halfWidthAt = await ctx.dispatch(createSession('查box @小明'));
  assert.match(halfWidthAt.ret.attrs.content, /不支持 @群友/);

  const otherAtEl = await ctx.dispatch(
    createSession('查box', {
      elements: [
        { type: 'at', attrs: { id: 'bot001' }, children: [] },
        { type: 'text', attrs: { content: ' 查box' }, children: [] },
        { type: 'at', attrs: { id: 'other999' }, children: [] },
      ],
    })
  );
  assert.match(otherAtEl.ret.attrs.content, /不支持 @群友/);

  // L13: 单字别名精确匹配（「广」命中，「广州」不命中）
  assert.equal(Plugin.resolveCharacterFilter('广州', characters), null);
  assert.equal(Plugin.resolveCharacterFilter('广', characters)?.code, 'shro');
  assert.equal(Plugin.resolveCharacterFilter('筱泽广', characters)?.code, 'shro');
});

// ---------------------------------------------------------------------------
// G-M5 & L5: 排队上限与失败清除冷却
// ---------------------------------------------------------------------------
test('G-M5 & L5: 渲染排队 >=4 直接拦截不扣冷却；普通失败退还冷却，「拼图过长」保留冷却', async () => {
  const db = createMockDb();
  for (let i = 1; i <= 5; i += 1) {
    await db.upsert('gkms_box_binding', [
      {
        userKey: `qq:u${i}`,
        shortCode: '',
        supportCode: 'My0wLTQ=',
        cidolCode: '',
        supportCount: 1,
        cidolCount: 0,
        updatedAt: new Date(),
      },
    ]);
  }

  let releaseFirst;
  const firstGate = new Promise((r) => {
    releaseFirst = r;
  });
  let notifyFirstEntered;
  const firstEntered = new Promise((r) => {
    notifyFirstEntered = r;
  });
  let firstCall = true;
  const ctx = createMockCtx(db, { cooldownSeconds: 60 }, async () => {
    if (firstCall) {
      firstCall = false;
      notifyFirstEntered();
      await firstGate;
    }
    return createFakePage();
  });

  const p1 = ctx.dispatch(createSession('查box', { userId: 'u1' }));
  const p2 = ctx.dispatch(createSession('查box', { userId: 'u2' }));
  const p3 = ctx.dispatch(createSession('查box', { userId: 'u3' }));
  const p4 = ctx.dispatch(createSession('查box', { userId: 'u4' }));
  try {
    await firstEntered;
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(Renderer.getPendingRenderCount(), 4);

    // 第 5 个用户直接提示排队过多，且不写入冷却
    const p5 = await ctx.dispatch(createSession('查box', { userId: 'u5' }));
    assert.match(p5.ret.attrs.content, /排队较多/);
  } finally {
    releaseFirst();
    await Promise.allSettled([p1, p2, p3, p4]);
  }
  assert.equal(Renderer.getPendingRenderCount(), 0);

  // 第 5 个用户此前未扣冷却，现在应当能立即成功发起拼图（不再提示排队或冷却）
  const s5Again = createSession('查box', { userId: 'u5' });
  await ctx.dispatch(s5Again);
  assert.equal(s5Again.sent.length, 1);

  // L5: 普通渲染异常退还冷却 -> 马上再查不报冷却；「拼图过长」保留冷却 -> 马上再查提示冷却
  let mode = 'fail';
  const ctxFail = createMockCtx(db, { cooldownSeconds: 60 }, async () => {
    if (mode === 'fail') throw new Error('chrome crashed');
    if (mode === 'toolong') return createFakePage({ boundingBox: { x: 0, y: 0, width: 1400, height: 32000 } });
    return createFakePage();
  });

  const f1 = await ctxFail.dispatch(createSession('查box', { userId: 'u1' }));
  assert.match(f1.ret.attrs.content, /拼图生成暂时失败/);

  mode = 'toolong';
  // 此前普通失败已删冷却，本次应真正执行并命中「拼图过长」
  const f2 = await ctxFail.dispatch(createSession('查box', { userId: 'u1' }));
  assert.match(f2.ret.attrs.content, /拼图过长/);

  // 「拼图过长」保留了冷却，紧接着再查应提示冷却中
  mode = 'ok';
  const f3 = await ctxFail.dispatch(createSession('查box', { userId: 'u1' }));
  assert.match(f3.ret.attrs.content, /拼图正在冷却中/);
});

// ---------------------------------------------------------------------------
// renderer.js: escapeHtml、请求拦截、超时关闭 page、过长拒绝、dataURL 缓存
// ---------------------------------------------------------------------------
test('renderer.js: HTML 转义、请求拦截、超时关 page、过长拦截与缓存机制', async () => {
  // 1. escapeHtml 包含单引号等特殊字符
  assert.equal(
    Renderer.escapeHtml(`<script>'a'&"b"</script>`),
    '&lt;script&gt;&#39;a&#39;&amp;&quot;b&quot;&lt;/script&gt;'
  );

  // 2. 请求拦截：只放行 data: 和 about:，拦截 http://
  const pageReq = createFakePage({
    async onSetContent(_html, p) {
      p.emitRequest('about:blank');
      p.emitRequest('data:image/webp;base64,AAA');
      p.emitRequest('http://127.0.0.1:5140/secret');
      p.emitRequest('https://evil.example.com/track.png');
    },
  });
  const basePayload = {
    mode: 'support',
    ownerLabel: 'Test',
    summary: {
      support: { owned: 0, total: 201, maxBreakTotal: 0 },
      cidol: { owned: 0, total: 100, ssrOwned: 0, percent: 0 },
    },
    supportItems: [],
    cidolItems: [],
    characters: {},
  };
  await Renderer.renderBoxImage({
    getPage: async () => pageReq,
    dataDir: DATA_DIR,
    htmlPayload: basePayload,
  });
  assert.deepEqual(pageReq.handlers.continueCalls, ['about:blank', 'data:image/webp;base64,AAA']);
  assert.deepEqual(pageReq.handlers.abortCalls, [
    'http://127.0.0.1:5140/secret',
    'https://evil.example.com/track.png',
  ]);
  assert.equal(pageReq.handlers.closed, true);

  // 3. 渲染超时主动 page.close() 并释放锁（pending 归零）
  const slowPage = createFakePage({
    onEvaluate: () => new Promise(() => {}), // 永不 resolve，强制超时
  });
  await assert.rejects(
    Renderer.renderBoxImage({
      getPage: async () => slowPage,
      dataDir: DATA_DIR,
      htmlPayload: basePayload,
      timeoutMs: 40,
    }),
    /超时/
  );
  assert.equal(slowPage.handlers.closed, true, '超时后必须主动关闭泄漏中的 page');
  assert.equal(Renderer.getPendingRenderCount(), 0, '超时后必须归零渲染队列计数');

  // 4. 画布高度 >= 32000px（scale < 0.5）抛「拼图过长」
  const tallPage = createFakePage({
    boundingBox: { x: 0, y: 0, width: 1400, height: 32000 },
  });
  await assert.rejects(
    Renderer.renderBoxImage({
      getPage: async () => tallPage,
      dataDir: DATA_DIR,
      htmlPayload: basePayload,
    }),
    /拼图过长/
  );
  assert.equal(tallPage.handlers.closed, true);

  // 5. fileToDataUrl 缓存命中与 clearDataUrlCache
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gkms-r-cache-'));
  try {
    const imgPath = path.join(tmpDir, 'card.webp');
    fs.writeFileSync(imgPath, Buffer.from('WEBP_TEST'));
    Renderer.clearDataUrlCache();
    assert.equal(Renderer.getDataUrlCacheSize(), 0);
    const u1 = Renderer.fileToDataUrl(imgPath);
    assert.ok(u1.startsWith('data:image/webp;base64,'));
    assert.equal(Renderer.getDataUrlCacheSize(), 1);
    const u2 = Renderer.fileToDataUrl(imgPath);
    assert.equal(u2, u1);
    Renderer.clearDataUrlCache();
    assert.equal(Renderer.getDataUrlCacheSize(), 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// hif配卡 指令端到端校验（纯图片回复、6卡渲染、XSS转义、冷却与排队）
// ---------------------------------------------------------------------------
test('hif配卡: 未绑定提示、绑定后严格只返回单张 6 配卡拼图、XSS 转义及冷却排队限制', async () => {
  assert.deepEqual(Plugin.parseHifDeckCommand('hif配卡 姬崎莉波 ガラクタロード'), {
    rawArg: '姬崎莉波 ガラクタロード',
  });
  assert.deepEqual(Plugin.parseHifDeckCommand('HIF 配卡 莉波 感性'), {
    rawArg: '莉波 感性',
  });
  assert.deepEqual(Plugin.parseHifDeckCommand('hif配卡'), { rawArg: '' });

  const db = createMockDb();
  const capturedPages = [];
  const ctx = createMockCtx(db, { cooldownSeconds: 60, boxQueryRecallSeconds: 30 }, () => {
    const p = createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } });
    capturedPages.push(p);
    return p;
  });

  // 1. 未绑定用户先提示绑定
  const unbindRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード'));
  assert.equal(unbindRes.nextCalled, false);
  assert.equal(unbindRes.ret.type, 'text');
  assert.match(unbindRes.ret.attrs.content, /还没有绑定支援卡 BOX/);

  // 2. 绑定真实 Base64 BOX（使用含 XSS 的昵称）
  const realB64 =
    'My0xMjItNCwzLTExNC0xLDMtMTEwLTQsMy0xMDctNCwzLTk2LTEsMy05NC0xLDMtOTItMCwzLTkwLTAsMy04OS0xLDMtODMtMSwzLTgyLTEsMy04MS0xLDMtNzktMSwzLTc4LTEsMy03Ni0wLDMtNzAtMCwzLTY5LTQsMy02Ni00LDMtNjQtNCwzLTYyLTAsMy01OC0zLDMtNTctMCwzLTU1LTAsMy00Ni0wLDMtNDQtMCwzLTQyLTAsMy0zNy0wLDMtMzUtMCwzLTM0LTMsMy0zMS0wLDMtMjgtMSwzLTI3LTMsMy0yNS00LDMtMjQtMCwzLTIyLTEsMy0xOC0wLDMtMTctMCwzLTE2LTAsMy0xMy0wLDMtMTItMSwzLTExLTIsMy05LTQsMy03LTQsMy02LTAsMy01LTQsMy00LTAsMy0zLTAsMy0yLTQsMy0wLTAsMi04Mi0wLDItODEtMCwyLTcyLTQsMi02OC0wLDItNjEtNCwyLTQzLTQsMi03LTQsMi0zLTQsMi0xLTQ=';
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u100',
      shortCode: '',
      supportCode: realB64,
      cidolCode: '',
      supportCount: 58,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  // 2a. 缺少卡名且多流派时仅给文字引导，且不扣冷却
  const askPlanRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波'));
  assert.equal(askPlanRes.ret.type, 'text');
  assert.match(askPlanRes.ret.attrs.content, /流派/);

  // 2b. 正常命中：严格只返回一张图片，且即使配置了 boxQueryRecallSeconds 也不会自动撤回
  let deleteCalls = 0;
  let timerCalls = 0;
  const origSetTimeout = ctx.setTimeout;
  ctx.setTimeout = (...args) => {
    timerCalls += 1;
    return origSetTimeout(...args);
  };
  const sessOk = createSession('hif配卡 姬崎莉波 ガラクタロード', {
    author: { nick: '<script>alert(1)</script>' },
    bot: {
      async deleteMessage() {
        deleteCalls += 1;
      },
    },
  });
  const okRes = await ctx.dispatch(sessOk);
  ctx.setTimeout = origSetTimeout;
  assert.equal(okRes.nextCalled, false);
  assert.equal(sessOk.sent.length, 0, '不应走自动撤回队列，应由中间件直接返图');
  assert.equal(timerCalls, 0, '不应调度自动撤回定时器');
  assert.equal(deleteCalls, 0, '不应触发 deleteMessage');
  const sentPayload = okRes.ret;
  assert.equal(Array.isArray(sentPayload), false, '不得返回含文字的多元素数组');
  assert.equal(sentPayload.type, 'image');
  assert.ok(Buffer.isBuffer(sentPayload.attrs.data));

  const html = capturedPages[0].handlers.html;
  const cardMatches = html.match(/class="s-card /g) || [];
  assert.equal(cardMatches.length, 6, '拼图必须严格展示 6 张支援卡');
  assert.ok(html.includes('FRIEND 借卡') && html.includes('借·4破'), '拼图必须包含借卡标识');
  assert.equal(html.includes('右下'), false, '拼图不应再出现多余的借卡位置文字');
  const baseRatingMatch = /预计 HIF 总评<\/div>\s*<div class="sb-big-row">\s*<span class="sb-rating">(\d+)<\/span>/.exec(html);
  assert.ok(baseRatingMatch && Number(baseRatingMatch[1]) >= 34910, '拼图必须包含精准预计 HIF 总评');
  assert.ok(html.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), '默认 34 瓶流程饮料应展示明细拆解');
  assert.ok(html.includes('完整 26 日培育行动日历'), '拼图必须展示完整 26 日行动日历');
  assert.ok(html.includes('data-day="5日" data-kind="free" data-label="外出"'), '第 5 日必须标为外出');
  assert.ok(html.includes('HIF全局 +10%/+100'), '拼图注脚须标注 HIF 全局 +10%/+100');
  assert.ok(html.includes('ガラクタロード'), '拼图必须包含目标 P 卡名');
  assert.equal(html.includes('<script>alert(1)</script>'), false, '昵称 XSS 必须被转义');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 2c. 冷却中再次请求应拦截
  const cdRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード'));
  assert.equal(cdRes.ret.type, 'text');
  assert.match(cdRes.ret.attrs.content, /冷却中/);

  // 3. recallSeconds=0 时同样直接返回单个 image 元素（不含 text）
  const ctxNoRecall = createMockCtx(db, { cooldownSeconds: 0, boxQueryRecallSeconds: 0 }, () =>
    createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } })
  );
  const directRes = await ctxNoRecall.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード'));
  assert.equal(directRes.ret.type, 'image');
  assert.equal(Array.isArray(directRes.ret), false);

  // 4. 渲染异常时自动退还冷却（立即重试可直接触发渲染）
  let failNext = true;
  const ctxFail = createMockCtx(db, { cooldownSeconds: 60, boxQueryRecallSeconds: 0 }, async () => {
    if (failNext) throw new Error('render crashed');
    return createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } });
  });
  const errRes = await ctxFail.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード'));
  assert.equal(errRes.ret.type, 'text');
  assert.match(errRes.ret.attrs.content, /暂时失败/);

  failNext = false;
  const retryRes = await ctxFail.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード'));
  assert.equal(retryRes.ret.type, 'image');

  // 5. hif配卡 同样受 MAX_RENDER_PENDING (>=4) 排队拦截且不扣冷却
  for (let i = 1; i <= 5; i += 1) {
    await db.upsert('gkms_box_binding', [
      {
        userKey: `qq:hq${i}`,
        shortCode: '',
        supportCode: realB64,
        cidolCode: '',
        supportCount: 58,
        cidolCount: 0,
        updatedAt: new Date(),
      },
    ]);
  }
  let releaseQ;
  const gateQ = new Promise((r) => {
    releaseQ = r;
  });
  let notifyEnterQ;
  const enterQ = new Promise((r) => {
    notifyEnterQ = r;
  });
  let firstQ = true;
  const ctxQueue = createMockCtx(db, { cooldownSeconds: 60, boxQueryRecallSeconds: 0 }, async () => {
    if (firstQ) {
      firstQ = false;
      notifyEnterQ();
      await gateQ;
    }
    return createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } });
  });
  const qp1 = ctxQueue.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'hq1' }));
  const qp2 = ctxQueue.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'hq2' }));
  const qp3 = ctxQueue.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'hq3' }));
  const qp4 = ctxQueue.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'hq4' }));
  try {
    await enterQ;
    await new Promise((r) => setTimeout(r, 10));
    const qp5 = await ctxQueue.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'hq5' }));
    assert.equal(qp5.ret.type, 'text');
    assert.match(qp5.ret.attrs.content, /排队较多/);
  } finally {
    releaseQ();
    await Promise.allSettled([qp1, qp2, qp3, qp4]);
  }
  const q5After = await ctxQueue.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'hq5' }));
  assert.equal(q5After.ret.type, 'image');

  // 6. 带自定义参数代码（前置/后置）求解出图 & 非法参数码文字提示且不扣冷却
  const HifParamsCodec = require(path.join(ROOT, 'koishi-plugin', 'hif-params-codec.js'));
  const customCode = HifParamsCodec.encodeHifParams({
    ...HifParamsCodec.getDefaultParams(),
    mp1: 20,
    B40: 35,
    B44: 12,
  });
  const customPages = [];
  const ctxCustom = createMockCtx(db, { cooldownSeconds: 60, boxQueryRecallSeconds: 30 }, () => {
    const p = createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } });
    customPages.push(p);
    return p;
  });

  // 6a. 非法参数码返回提示，且不写入冷却
  const badParamRes = await ctxCustom.dispatch(
    createSession('hif配卡 姬崎莉波 ガラクタロード hp1_!!!', { userId: 'u100' })
  );
  assert.equal(badParamRes.ret.type, 'text');
  assert.match(badParamRes.ret.attrs.content, /参数代码有误/);

  // 6b. 带合法参数码（放在卡名后面），直接返图、不撤回、底部含自定义参数说明且总评高于默认 34910
  const okParamRes = await ctxCustom.dispatch(
    createSession(`hif配卡 姬崎莉波 ガラクタロード ${customCode}`, { userId: 'u100' })
  );
  assert.equal(okParamRes.ret.type, 'image');
  assert.equal(Array.isArray(okParamRes.ret), false);
  const customHtml = customPages[0].handlers.html;
  assert.ok(customHtml.includes('自定义参数：'), '拼图注脚须显示自定义参数说明');
  assert.ok(customHtml.includes('一属回忆%=20%'), '自定义参数摘要应包含修改项');
  assert.equal(customHtml.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), false, '自定义改饮料 B40=35 时不应输出默认 34 瓶拆解');
  assert.ok(customHtml.includes('流程 35 + S卡'), '自定义饮料应直接输出实际流程瓶数');
  const ratingMatch = /预计 HIF 总评<\/div>\s*<div class="sb-big-row">\s*<span class="sb-rating">(\d+)<\/span>/.exec(customHtml);
  assert.ok(ratingMatch && Number(ratingMatch[1]) > Number(baseRatingMatch[1]), '自定义提高回忆%和饮料后总评应高于默认基准');

  // 6c. 带参数码放在最前面的格式同样可被剥离解析
  const ctxPrefix = createMockCtx(db, { cooldownSeconds: 0, boxQueryRecallSeconds: 0 }, () =>
    createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } })
  );
  const prefixRes = await ctxPrefix.dispatch(
    createSession(`hif配卡 ${customCode} 姬崎莉波 ガラクタロード`, { userId: 'u100' })
  );
  assert.equal(prefixRes.ret.type, 'image');
});

// ---------------------------------------------------------------------------
// 黑话 / 黑话表 指令（纯长图返图、群共享 2 分钟冷却、跨群独立与管理员跳过）
// ---------------------------------------------------------------------------
test('黑话 / 黑话表: 静态长图返回、群共享 2 分钟冷却、跨群独立与管理员跳过', async () => {
  assert.equal(Plugin.parseSlangCommand('黑话'), true);
  assert.equal(Plugin.parseSlangCommand(' 黑话表 '), true);
  assert.equal(Plugin.parseSlangCommand('黑话是什么'), false);
  assert.equal(Plugin.parseSlangCommand('查黑话表'), false);

  const db = createMockDb();
  let puppeteerCalls = 0;
  const ctx = createMockCtx(db, { slangCooldownSeconds: 120, boxQueryRecallSeconds: 30 }, () => {
    puppeteerCalls += 1;
    return createFakePage();
  });

  // 1. 帮助文案应包含黑话指令说明
  const helpRes = await ctx.dispatch(createSession('box帮助'));
  assert.match(helpRes.ret.attrs.content, /黑话 \/ 黑话表/);

  // 2. 闲聊与群聊未 @bot 应放行 next()
  assert.equal((await ctx.dispatch(createSession('这个黑话是什么意思'))).nextCalled, true);
  assert.equal(
    (
      await ctx.dispatch(
        createSession('黑话', {
          guildId: 'g1',
          content: '黑话',
          elements: [{ type: 'text', attrs: { content: '黑话' }, children: [] }],
          stripped: { appel: false, content: '黑话' },
        })
      )
    ).nextCalled,
    true
  );

  // 3. 群 A 成员 u1 @bot 黑话 -> 返回单张 JPEG 图片，不走 Puppeteer、不调度撤回
  let deleteCalls = 0;
  const sessG1U1 = createSession('黑话', {
    guildId: 'g1',
    channelId: 'ch1',
    userId: 'u1',
    bot: {
      async deleteMessage() {
        deleteCalls += 1;
      },
    },
  });
  const res1 = await ctx.dispatch(sessG1U1);
  assert.equal(res1.nextCalled, false);
  assert.equal(Array.isArray(res1.ret), false);
  assert.equal(res1.ret.type, 'image');
  assert.equal(res1.ret.attrs.mime, 'image/jpeg');
  assert.ok(Buffer.isBuffer(res1.ret.attrs.data) && res1.ret.attrs.data.length > 10000);
  assert.equal(puppeteerCalls, 0);
  assert.equal(sessG1U1.sent.length, 0);
  assert.equal(deleteCalls, 0);

  // 4. 群 A 另一成员 u2 发送 黑话表 -> 命中群共享 120s 冷却
  const res2 = await ctx.dispatch(
    createSession('黑话表', {
      guildId: 'g1',
      channelId: 'ch1',
      userId: 'u2',
    })
  );
  assert.equal(res2.nextCalled, false);
  assert.equal(res2.ret.type, 'text');
  assert.match(res2.ret.attrs.content, /黑话表正在冷却中，请 \d+ 秒后再试/);

  // 5. 群 B 成员 u3 发送 黑话表 -> 独立冷却，正常出图
  const resOtherGuild = await ctx.dispatch(
    createSession('黑话表', {
      guildId: 'g2',
      channelId: 'ch2',
      userId: 'u3',
    })
  );
  assert.equal(resOtherGuild.ret.type, 'image');
  assert.ok(Buffer.isBuffer(resOtherGuild.ret.attrs.data));

  // 6. 群 A 管理员 (_adminBypass: true) 冷却期内跳过冷却出图
  const resBypass = await ctx.dispatch(
    createSession('黑话', {
      guildId: 'g1',
      channelId: 'ch1',
      userId: 'admin1',
      _adminBypass: true,
    })
  );
  assert.equal(resBypass.ret.type, 'image');

  // 7. 私聊不 @bot 也能触发，且独立冷却
  const resDirect = await ctx.dispatch(
    createSession('黑话表', {
      isDirect: true,
      guildId: undefined,
      channelId: 'dm-u9',
      userId: 'u9',
      content: '黑话表',
      elements: [{ type: 'text', attrs: { content: '黑话表' }, children: [] }],
      stripped: { appel: false, content: '黑话表' },
    })
  );
  assert.equal(resDirect.ret.type, 'image');
});

// ---------------------------------------------------------------------------
// 回归测试：超时关闭锁等待、鉴权兼容、引用消息隔离、损坏存档提示、求解兜底与黑话热刷新
// ---------------------------------------------------------------------------
test('回归：renderer 超时必须等待 page.close 完成或超时后再释放渲染锁', async () => {
  const events = [];
  let releaseSlowClose;
  const slowCloseGate = new Promise((r) => {
    releaseSlowClose = r;
  });

  const slowPage = createFakePage({
    onEvaluate: () => new Promise(() => {}),
  });
  slowPage.close = async () => {
    events.push('slow-close-start');
    await slowCloseGate;
    slowPage.handlers.closed = true;
    events.push('slow-close-done');
  };

  const nextPage = createFakePage();
  const basePayload = {
    mode: 'support',
    ownerLabel: 'Test',
    summary: {
      support: { owned: 0, total: 201, maxBreakTotal: 0 },
      cidol: { owned: 0, total: 100, ssrOwned: 0, percent: 0 },
    },
    supportItems: [],
    cidolItems: [],
    characters: {},
  };

  const p1 = Renderer.renderBoxImage({
    getPage: async () => slowPage,
    dataDir: DATA_DIR,
    htmlPayload: basePayload,
    timeoutMs: 30,
  });

  const p2 = Renderer.renderBoxImage({
    getPage: async () => {
      events.push('next-getPage');
      return nextPage;
    },
    dataDir: DATA_DIR,
    htmlPayload: basePayload,
    timeoutMs: 1000,
  });

  // 即使 p1 在 30ms 时超时，只要 slowPage.close 尚未结束，p2 绝不能进入 getPage
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(events, ['slow-close-start'], 'close 完成前渲染锁不得放行下一个任务');

  releaseSlowClose();
  await assert.rejects(p1, /超时/);
  await p2;
  assert.deepEqual(events, ['slow-close-start', 'slow-close-done', 'next-getPage']);
});

test('回归：adminAuth/isAdmin 绕过、quote 隔离、@自己+@他人 拦截、损坏存档提示、求解异常退冷却与黑话热刷新', async (t) => {
  const db = createMockDb();
  const ctx = createMockCtx(db, { cooldownSeconds: 60, slangCooldownSeconds: 120 });
  ctx.adminAuth = {
    isAdmin(s) {
      return s.userId === 'auth-admin';
    },
  };

  // 1. 管理员绕过：仅 _isAdmin 或仅 ctx.adminAuth.isAdmin（无 _adminBypass）在黑话、查box、hif配卡均生效
  const sNormal = await ctx.dispatch(createSession('黑话', { guildId: 'g-auth', userId: 'normal1' }));
  assert.equal(sNormal.ret.type, 'image');
  const sBlocked = await ctx.dispatch(createSession('黑话', { guildId: 'g-auth', userId: 'normal2' }));
  assert.equal(sBlocked.ret.type, 'text');
  assert.match(sBlocked.ret.attrs.content, /冷却中/);

  const sIsAdmin = await ctx.dispatch(
    createSession('黑话', { guildId: 'g-auth', userId: 'u-is-admin', _isAdmin: true })
  );
  assert.equal(sIsAdmin.ret.type, 'image');

  const sAuthAdmin = await ctx.dispatch(
    createSession('黑话', { guildId: 'g-auth', userId: 'auth-admin' })
  );
  assert.equal(sAuthAdmin.ret.type, 'image');

  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:auth-admin',
      shortCode: '',
      supportCode:
        'My0xMjItNCwzLTExNC0xLDMtMTEwLTQsMy0xMDctNCwzLTk2LTEsMy05NC0xLDMtOTItMCwzLTkwLTAsMy04OS0xLDMtODMtMSwzLTgyLTEsMy04MS0xLDMtNzktMSwzLTc4LTEsMy03Ni0wLDMtNzAtMCwzLTY5LTQsMy02Ni00LDMtNjQtNCwzLTYyLTAsMy01OC0zLDMtNTctMCwzLTU1LTAsMy00Ni0wLDMtNDQtMCwzLTQyLTAsMy0zNy0wLDMtMzUtMCwzLTM0LTMsMy0zMS0wLDMtMjgtMSwzLTI3LTMsMy0yNS00LDMtMjQtMCwzLTIyLTEsMy0xOC0wLDMtMTctMCwzLTE2LTAsMy0xMy0wLDMtMTItMSwzLTExLTIsMy05LTQsMy03LTQsMy02LTAsMy01LTQsMy00LTAsMy0zLTAsMy0yLTQsMy0wLTAsMi04Mi0wLDItODEtMCwyLTcyLTQsMi02OC0wLDItNjEtNCwyLTQzLTQsMi03LTQsMi0zLTQsMi0xLTQ=',
      cidolCode: '',
      supportCount: 58,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);
  const sQ1 = createSession('查box', { userId: 'auth-admin' });
  const qAuth1 = await ctx.dispatch(sQ1);
  assert.equal(qAuth1.nextCalled, false);
  assert.equal(sQ1.sent.length, 1);
  const sQ2 = createSession('查box', { userId: 'auth-admin' });
  const qAuth2 = await ctx.dispatch(sQ2);
  assert.equal(qAuth2.nextCalled, false);
  assert.equal(sQ2.sent.length, 1);
  const hAuth1 = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'auth-admin' }));
  assert.equal(hAuth1.ret.type, 'image');
  const hAuth2 = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'auth-admin' }));
  assert.equal(hAuth2.ret.type, 'image');

  // 2. 纯 quote+image 消息（含 quote 内指令文本与 @bot）不跌落、不误触发
  const pureQuoteSess = createSession('', {
    guildId: 'g-quote',
    content: '<quote id="q1"><at id="bot001"/> 黑话</quote><image url="https://example.com/a.png"/>',
    elements: [
      {
        type: 'quote',
        attrs: { id: 'q1' },
        children: [
          { type: 'at', attrs: { id: 'bot001' }, children: [] },
          { type: 'text', attrs: { content: ' 黑话' }, children: [] },
        ],
      },
      { type: 'image', attrs: { url: 'https://example.com/a.png' }, children: [] },
    ],
    stripped: { appel: true, content: '黑话' },
  });
  assert.equal(Plugin.extractPlainText(pureQuoteSess), '');
  assert.equal((await ctx.dispatch(pureQuoteSess)).nextCalled, true);

  // elements 为空时 fallback 正则也必须先剥离 <quote>...</quote>
  assert.equal(
    Plugin.extractPlainText({
      elements: [],
      content: '<quote id="q1">黑话</quote> <at id="bot001"/>',
    }),
    ''
  );

  // isMentioningBot: selfId 为空不触发；支持 h.parse(content) 兜底；跳过 quote 内 @bot
  assert.equal(
    Plugin.isMentioningBot({ selfId: '', elements: [{ type: 'at', attrs: { id: '' }, children: [] }] }),
    false
  );
  assert.equal(
    Plugin.isMentioningBot({ selfId: 'bot001', elements: [], content: '<at id="bot001"/> 查box' }),
    true
  );
  assert.equal(
    Plugin.isMentioningBot({
      selfId: 'bot001',
      elements: [],
      content: '<quote id="q1"><at id="bot001"/></quote> 查box',
    }),
    false
  );

  // 3. extractTargetMention: 跳过 quote 内的 @other，不误拦截；先 @自己 再 @他人 时必须拦截
  const quoteWithOtherAt = createSession('查box', {
    userId: 'auth-admin',
    elements: [
      {
        type: 'quote',
        attrs: { id: 'q2' },
        children: [{ type: 'at', attrs: { id: 'other888' }, children: [] }],
      },
      { type: 'at', attrs: { id: 'bot001' }, children: [] },
      { type: 'text', attrs: { content: ' 查box' }, children: [] },
    ],
  });
  assert.equal(Plugin.extractTargetMention(quoteWithOtherAt), null);
  const qQuoteRes = await ctx.dispatch(quoteWithOtherAt);
  assert.equal(qQuoteRes.nextCalled, false);
  assert.equal(quoteWithOtherAt.sent.length, 1);

  const selfThenOther = createSession('查box', {
    userId: 'auth-admin',
    elements: [
      { type: 'at', attrs: { id: 'bot001' }, children: [] },
      { type: 'at', attrs: { id: 'auth-admin' }, children: [] },
      { type: 'at', attrs: { id: 'other888' }, children: [] },
      { type: 'text', attrs: { content: ' 查box' }, children: [] },
    ],
  });
  const blockedSelfOther = await ctx.dispatch(selfThenOther);
  assert.equal(blockedSelfOther.ret.type, 'text');
  assert.match(blockedSelfOther.ret.attrs.content, /不支持 @群友/);

  // 4. 查box 遇到非空但解码失败的绑定数据时明确提示无效/目录不匹配，不再静默为空 BOX
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:bad-archive',
      shortCode: '',
      supportCode: Buffer.from('3-9999-4', 'utf8').toString('base64'),
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);
  const badArchiveRes = await ctx.dispatch(createSession('查box', { userId: 'bad-archive' }));
  assert.equal(badArchiveRes.ret.type, 'text');
  assert.match(badArchiveRes.ret.attrs.content, /无效|不匹配/);
  assert.ok(ctx.logs.warn.some((w) => w.includes('解码已绑定数据失败')));

  // 5. solveBestHifDeck 抛出异常时必须捕获、退还冷却并返回兜底提示
  const { HifWorker } = require(path.join(ROOT, 'koishi-plugin', 'hif-worker.js'));
  let throwOnce = true;
  const origSolve = HifWorker.prototype.solve;
  t.mock.method(HifWorker.prototype, 'solve', function (...args) {
    if (throwOnce) {
      throwOnce = false;
      throw new Error('unexpected solver failure');
    }
    return origSolve.apply(this, args);
  });
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:solve-err',
      shortCode: '',
      supportCode:
        'My0xMjItNCwzLTExNC0xLDMtMTEwLTQsMy0xMDctNCwzLTk2LTEsMy05NC0xLDMtOTItMCwzLTkwLTAsMy04OS0xLDMtODMtMSwzLTgyLTEsMy04MS0xLDMtNzktMSwzLTc4LTEsMy03Ni0wLDMtNzAtMCwzLTY5LTQsMy02Ni00LDMtNjQtNCwzLTYyLTAsMy01OC0zLDMtNTctMCwzLTU1LTAsMy00Ni0wLDMtNDQtMCwzLTQyLTAsMy0zNy0wLDMtMzUtMCwzLTM0LTMsMy0zMS0wLDMtMjgtMSwzLTI3LTMsMy0yNS00LDMtMjQtMCwzLTIyLTEsMy0xOC0wLDMtMTctMCwzLTE2LTAsMy0xMy0wLDMtMTItMSwzLTExLTIsMy05LTQsMy03LTQsMy02LTAsMy01LTQsMy00LTAsMy0zLTAsMy0yLTQsMy0wLTAsMi04Mi0wLDItODEtMCwyLTcyLTQsMi02OC0wLDItNjEtNCwyLTQzLTQsMi03LTQsMi0zLTQsMi0xLTQ=',
      cidolCode: '',
      supportCount: 58,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);
  const solveErrRes = await ctx.dispatch(
    createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'solve-err' })
  );
  assert.equal(solveErrRes.ret.type, 'text');
  assert.match(solveErrRes.ret.attrs.content, /计算暂时失败/);
  // 因异常退还了冷却，紧接着重试应成功出图
  const solveRetryRes = await ctx.dispatch(
    createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'solve-err' })
  );
  assert.equal(solveRetryRes.ret.type, 'image');

  // 6. 黑话表图片优先从外部 dataDir 读取，且文件变化时支持热刷新
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gkms-slang-hot-'));
  try {
    fs.mkdirSync(path.join(tmpDataDir, 'data'), { recursive: true });
    fs.copyFileSync(path.join(DATA_DIR, 'data', 'characters.json'), path.join(tmpDataDir, 'data', 'characters.json'));
    fs.copyFileSync(path.join(DATA_DIR, 'data', 'support.json'), path.join(tmpDataDir, 'data', 'support.json'));
    fs.copyFileSync(path.join(DATA_DIR, 'data', 'cidol.json'), path.join(tmpDataDir, 'data', 'cidol.json'));
    const slangFile = path.join(tmpDataDir, 'data', 's_card_slang_sheet.jpg');
    fs.writeFileSync(slangFile, Buffer.from('SLANG_V1'));

    const hotCtx = createMockCtx(db, { dataDir: tmpDataDir, slangCooldownSeconds: 0 });
    const v1Res = await hotCtx.dispatch(createSession('黑话', { userId: 'hot1' }));
    assert.equal(v1Res.ret.type, 'image');
    assert.equal(v1Res.ret.attrs.data.toString('utf8'), 'SLANG_V1');

    fs.writeFileSync(slangFile, Buffer.from('SLANG_V2_UPDATED'));
    const v2Res = await hotCtx.dispatch(createSession('黑话', { userId: 'hot1' }));
    assert.equal(v2Res.ret.type, 'image');
    assert.equal(v2Res.ret.attrs.data.toString('utf8'), 'SLANG_V2_UPDATED');
  } finally {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

test('控制台配置导出：usage 与分组 Config 完整存在', () => {
  assert.equal(typeof Plugin.usage, 'string');
  assert.ok(Plugin.usage.includes('绑定'));
  assert.ok(Plugin.usage.includes('查box'));
  assert.ok(Plugin.usage.includes('hif配卡'));
  assert.ok(Plugin.usage.includes('黑话'));
  assert.ok(Plugin.usage.includes('更新支援卡表'));
  assert.ok(Plugin.usage.includes('database'));
  assert.ok(Plugin.usage.includes('puppeteer'));
  assert.ok(Plugin.usage.includes('adminAuth'));
  assert.ok(Plugin.usage.includes('s_card_slang_sheet.jpg'));
  assert.ok(Plugin.Config);
});

test('更新支援卡表: 权限隔离、路径越界拦截、端到端热重载与坏表/上游失败降级', async (t) => {
  assert.equal(Plugin.parseUpdateCardsCommand('更新支援卡表！'), true);
  assert.equal(Plugin.parseUpdateCardsCommand('更新hif卡表'), true);
  assert.equal(Plugin.parseUpdateCardsCommand('今天更新支援卡表吗'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gkms-hot-xlsx-'));
  const dataSub = path.join(tmpDir, 'data');
  fs.mkdirSync(dataSub, { recursive: true });
  for (const fn of ['characters.json', 'support.json', 'cidol.json', 'meta.json']) {
    fs.copyFileSync(path.join(DATA_DIR, 'data', fn), path.join(dataSub, fn));
  }
  fs.copyFileSync(path.join(ROOT, 'koishi-plugin', 'data', 'hif_cards.json'), path.join(dataSub, 'hif_cards.json'));
  const initSlang = Buffer.from('OLD_SLANG_BYTES');
  fs.writeFileSync(path.join(dataSub, 's_card_slang_sheet.jpg'), initSlang);

  t.after(() => {
    HifXlsxImporter.setUpstreamFetcher(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 路径越界校验
  assert.throws(() => Plugin.resolveSafeXlsxPath(tmpDir, tmpDir, '../outside.xlsx'), /越界/);
  assert.throws(() => Plugin.resolveSafeXlsxPath(tmpDir, tmpDir, path.resolve(os.tmpdir(), 'other.xlsx')), /越界/);

  const db = createMockDb();
  const realB64 =
    'My0xMjItNCwzLTExNC0xLDMtMTEwLTQsMy0xMDctNCwzLTk2LTEsMy05NC0xLDMtOTItMCwzLTkwLTAsMy04OS0xLDMtODMtMSwzLTgyLTEsMy04MS0xLDMtNzktMSwzLTc4LTEsMy03Ni0wLDMtNzAtMCwzLTY5LTQsMy02Ni00LDMtNjQtNCwzLTYyLTAsMy01OC0zLDMtNTctMCwzLTU1LTAsMy00Ni0wLDMtNDQtMCwzLTQyLTAsMy0zNy0wLDMtMzUtMCwzLTM0LTMsMy0zMS0wLDMtMjgtMSwzLTI3LTMsMy0yNS00LDMtMjQtMCwzLTIyLTEsMy0xOC0wLDMtMTctMCwzLTE2LTAsMy0xMy0wLDMtMTItMSwzLTExLTIsMy05LTQsMy03LTQsMy02LTAsMy01LTQsMy00LTAsMy0zLTAsMy0yLTQsMy0wLTAsMi04Mi0wLDItODEtMCwyLTcyLTQsMi02OC0wLDItNjEtNCwyLTQzLTQsMi03LTQsMi0zLTQsMi0xLTQ=';
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u100',
      shortCode: '',
      supportCode: realB64,
      cidolCode: '',
      supportCount: 58,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  let fakeSlangBuf = Buffer.from('NEW_SLANG_JPEG_V2');
  const ctx = createMockCtx(
    db,
    {
      dataDir: tmpDir,
      slangCooldownSeconds: 0,
      cooldownSeconds: 0,
      supportXlsxPath: 'support_cards.xlsx',
      upstreamProxyUrl: 'http://proxyuser:SuperSecretPass@127.0.0.1:7890',
    },
    () =>
      createFakePage({
        boundingBox: { x: 0, y: 0, width: 1856, height: 1200 },
        onScreenshot: () => fakeSlangBuf,
      })
  );
  ctx.baseDir = tmpDir;
  ctx.adminAuth = {
    isAdmin: (s) => Boolean(s && s.userId === 'admin-u1'),
  };

  // 1. 非管理员静默忽略；群聊未 @bot 放行 next()
  const nonAdminRes = await ctx.dispatch(createSession('更新支援卡表', { userId: 'normal-u2' }));
  assert.equal(nonAdminRes.nextCalled, false);
  assert.equal(nonAdminRes.ret, undefined);

  const noAtRes = await ctx.dispatch(
    createSession('更新支援卡表', {
      userId: 'admin-u1',
      content: '更新支援卡表',
      elements: [{ type: 'text', attrs: { content: '更新支援卡表' }, children: [] }],
      stripped: { appel: false, content: '更新支援卡表' },
    })
  );
  assert.equal(noAtRes.nextCalled, true);

  // 2. 管理员配置路径越界 & 文件缺失提示
  const ctxBadPath = createMockCtx(db, { dataDir: tmpDir, supportXlsxPath: '../escape.xlsx' });
  ctxBadPath.baseDir = tmpDir;
  ctxBadPath.adminAuth = { isAdmin: () => true };
  const badPathRes = await ctxBadPath.dispatch(createSession('更新支援卡表', { userId: 'admin-u1' }));
  assert.equal(badPathRes.ret.type, 'text');
  assert.match(badPathRes.ret.attrs.content, /越界/);

  const missingRes = await ctx.dispatch(createSession('更新支援卡表', { userId: 'admin-u1' }));
  assert.equal(missingRes.ret.type, 'text');
  assert.ok(missingRes.ret.attrs.content.includes('support_cards.xlsx'), '缺失提示应保留文件名');
  assert.equal(missingRes.ret.attrs.content.includes(tmpDir), false, '缺失提示不得暴露服务器绝对路径');

  // 3. 坏表/损坏 ZIP 写入后，拒绝覆盖线上 hif_cards.json
  const xlsxTarget = path.join(tmpDir, 'support_cards.xlsx');
  const prevHifBytes = fs.readFileSync(path.join(dataSub, 'hif_cards.json'));
  fs.writeFileSync(xlsxTarget, Buffer.from('NOT_A_ZIP_CORRUPT_FILE'));
  HifXlsxImporter.setUpstreamFetcher(async () => {
    throw new Error('offline skip');
  });
  const corruptRes = await ctx.dispatch(createSession('更新支援卡表', { userId: 'admin-u1' }));
  assert.equal(corruptRes.ret.type, 'text');
  assert.match(corruptRes.ret.attrs.content, /HIF 公式与黑话图未被修改/);
  assert.deepEqual(fs.readFileSync(path.join(dataSub, 'hif_cards.json')), prevHifBytes);

  const supportPath = path.join(dataSub, 'support.json');
  const priorSupport = fs.readFileSync(supportPath);
  const upstream = t.mock.method(HifXlsxImporter, 'fetchUpstreamCatalog', async () => ({
    support: JSON.parse(priorSupport).reverse(),
    cidol: JSON.parse(fs.readFileSync(path.join(dataSub, 'cidol.json'))),
  }));
  const rejected = await ctx.dispatch(createSession('更新支援卡表', { userId: 'admin-u1' }));
  assert.match(rejected.ret.attrs.content, /HIF 公式与黑话图未被修改/);
  assert.deepEqual(fs.readFileSync(supportPath), priorSupport);
  upstream.mock.restore();

  const newPath = path.join(dataSub, 'new.json');
  await assert.rejects(Plugin.writeJsonBatchWithRollback([
    [supportPath, []],
    [newPath, {}],
    [path.join(supportPath, 'invalid-child.json'), {}],
  ]));
  assert.deepEqual(fs.readFileSync(supportPath), priorSupport);
  assert.equal(fs.existsSync(newPath), false);

  // 4. 若通过环境变量提供了真实 xlsx，测试完整端到端热更新与上游失败脱敏降级
  const realXlsx = process.env.GKMS_TEST_XLSX || '';
  if (realXlsx && fs.existsSync(realXlsx)) {
    fs.copyFileSync(realXlsx, xlsxTarget);

    // 4a. 上游拉取抛出带密码错误，验证脱敏且降级成功用本地 support.json 完成热更新
    HifXlsxImporter.setUpstreamFetcher(async () => {
      throw new Error('connect via http://proxyuser:SuperSecretPass@127.0.0.1:7890 failed');
    });
    const degradedRes = await ctx.dispatch(createSession('更新支援卡表', { userId: 'admin-u1' }));
    assert.equal(degradedRes.ret.type, 'text');
    const summaryText = degradedRes.ret.attrs.content;
    assert.match(summaryText, /支援卡表热更新完成/);
    assert.match(summaryText, /降级沿用本地目录/);
    assert.equal(summaryText.includes('SuperSecretPass'), false, '返回消息不得泄露代理密码');
    assert.equal(ctx.logs.warn.join('\n').includes('SuperSecretPass'), false, '日志不得泄露代理密码');
    assert.ok(fs.existsSync(path.join(dataSub, 'hif_cards.json.bak-prev')));
    assert.ok(fs.existsSync(path.join(dataSub, 's_card_slang_sheet.jpg.bak-prev')));

    // 验证普通用户黑话指令立即拿到新版重绘黑话图，hif配卡使用热重载后引擎
    const slangAfter = await ctx.dispatch(createSession('黑话', { userId: 'u100' }));
    assert.equal(slangAfter.ret.type, 'image');
    assert.equal(slangAfter.ret.attrs.data.toString('utf8'), 'NEW_SLANG_JPEG_V2');

    const hifAfter = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'u100' }));
    assert.equal(hifAfter.ret.type, 'image');

    // 4b. 上游拉取成功 mock（模拟 100+ 合法目录项）并验证目录同步成功
    const baseChars = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'data', 'characters.json'), 'utf8'));
    const baseSup = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'data', 'support.json'), 'utf8'));
    const baseCid = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'data', 'cidol.json'), 'utf8'));
    const charYaml = Object.entries(baseChars)
      .map(([id, name]) => `- id: ${id}\n  isPlayable: true\n  name: ${name}`)
      .join('\n');
    const supYaml = baseSup
      .map((s) => {
        const typeMap = { vo: 'SupportCardType_Vocal', da: 'SupportCardType_Dance', vi: 'SupportCardType_Visual', as: 'SupportCardType_Assist' };
        const planMap = { Sense: 'ProducePlanType_Plan1', Logic: 'ProducePlanType_Plan2', Anomaly: 'ProducePlanType_Plan3', Common: 'ProducePlanType_Common' };
        const rarMap = { '3': 'SupportCardRarity_Ssr', '2': 'SupportCardRarity_Sr' };
        return `- id: ${s.id || `s_card-${s.key}`}\n  name: ${JSON.stringify(s.name)}\n  type: ${typeMap[s.attr]}\n  planType: ${planMap[s.plan]}\n  rarity: ${rarMap[s.rarity]}\n  order: ${s.order || 0}`;
      })
      .join('\n');
    const cidYaml = baseCid
      .filter((c) => !c.isSkinVariant)
      .map((c) => {
        const planMap = { Sense: 'ProducePlanType_Plan1', Logic: 'ProducePlanType_Plan2', Anomaly: 'ProducePlanType_Plan3' };
        const rarMap = { '3': 'IdolCardRarity_Ssr', '2': 'IdolCardRarity_Sr', '1': 'IdolCardRarity_R' };
        return `- id: ${c.idolCardId || `i_card-${c.key}`}\n  characterId: ${c.character}\n  name: ${JSON.stringify(c.name)}\n  planType: ${planMap[c.plan]}\n  rarity: ${rarMap[c.rarity]}`;
      })
      .join('\n');
    const skinYaml = baseCid
      .map(
        (c) =>
          `- id: ${c.id}\n  assetId: cidol-${c.key}\n  idolCardId: ${c.idolCardId || `i_card-${c.key}`}\n  name: ${JSON.stringify(c.isSkinVariant ? c.name : '')}`
      )
      .join('\n');

    HifXlsxImporter.setUpstreamFetcher(async (filename) => {
      if (filename === 'Character.yaml') return charYaml;
      if (filename === 'SupportCard.yaml') return supYaml;
      if (filename === 'IdolCard.yaml') return cidYaml;
      if (filename === 'IdolCardSkin.yaml') return skinYaml;
      return '';
    });
    fakeSlangBuf = Buffer.from('NEW_SLANG_JPEG_V3');
    const fullOkRes = await ctx.dispatch(createSession('更新支援卡表', { userId: 'admin-u1' }));
    assert.equal(fullOkRes.ret.type, 'text');
    assert.match(fullOkRes.ret.attrs.content, /已在线同步上游目录/);
    const slangV3 = await ctx.dispatch(createSession('黑话', { userId: 'u100' }));
    assert.equal(slangV3.ret.attrs.data.toString('utf8'), 'NEW_SLANG_JPEG_V3');
  }
});

test('buildSlangSheetHtml: SSR 独立分区在 SR 上方，且各自组内按实装批次倒序', () => {
  const supportCatalog = [
    { key: '3-0116', rarity: '3', number: '0116', attr: 'da', plan: 'Anomaly', name: '新SSR小号', order: 1989200116 },
    { key: '3-0117', rarity: '3', number: '0117', attr: 'vo', plan: 'Sense', name: '新SSR大号', order: 1989200117 },
    { key: '3-0019', rarity: '3', number: '0019', attr: 'vi', plan: 'Logic', name: '老SSR卡', order: 1999900019 },
    { key: '2-0085', rarity: '2', number: '0085', attr: 'vo', plan: 'Sense', name: '最新SR卡', order: 1989200085 },
    { key: '2-0010', rarity: '2', number: '0010', attr: 'da', plan: 'Common', name: '老SR卡', order: 2999900010 },
  ];
  // 故意打乱输入顺序，且让 2-0085 的 batch(8920) 小于 3-0019 的 batch(9999)，确保 SR 不会插队到 SSR 上方
  const cards = [
    { supportKey: '2-0010', rarity: 2, attr: 2, plan: 0, isSp: 0, alias: '老SR别名', jpName: '老SR卡' },
    { supportKey: '3-0019', rarity: 3, attr: 3, plan: 2, isSp: 0, alias: '老SSR别名', jpName: '老SSR卡' },
    { supportKey: '2-0085', rarity: 2, attr: 1, plan: 1, isSp: 0, alias: '新SR别名', jpName: '最新SR卡' },
    { supportKey: '3-0116', rarity: 3, attr: 2, plan: 3, isSp: 1, alias: '新SSR小号别名', jpName: '新SSR小号' },
    { supportKey: '3-0117', rarity: 3, attr: 1, plan: 1, isSp: 1, alias: '新SSR大号别名', jpName: '新SSR大号' },
  ];

  const html = Renderer.buildSlangSheetHtml({ cards, supportCatalog, dataDir: DATA_DIR });

  assert.ok(html.includes('SSR 3 / SR 2 · 最新实装在前'), '顶部统计应展示 SSR/SR 数量');
  const ssrTitlePos = html.indexOf('<span class="slang-section-title">SSR 支援卡</span>');
  const srTitlePos = html.indexOf('<span class="slang-section-title">SR 支援卡</span>');
  assert.ok(ssrTitlePos !== -1 && srTitlePos !== -1 && ssrTitlePos < srTitlePos, 'SSR 分区标题必须严格位于 SR 分区标题之前');

  const p3117 = html.indexOf('<span class="slang-key">3-0117</span>');
  const p3116 = html.indexOf('<span class="slang-key">3-0116</span>');
  const p3019 = html.indexOf('<span class="slang-key">3-0019</span>');
  const p2085 = html.indexOf('<span class="slang-key">2-0085</span>');
  const p2010 = html.indexOf('<span class="slang-key">2-0010</span>');

  assert.ok(
    p3117 > ssrTitlePos && p3117 < p3116 && p3116 < p3019 && p3019 < srTitlePos,
    `SSR 组内应按最新实装倒序且全部在 SR 标题之前: ${JSON.stringify({ ssrTitlePos, p3117, p3116, p3019, srTitlePos })}`
  );
  assert.ok(
    p2085 > srTitlePos && p2085 < p2010,
    `SR 组内应全部在 SR 标题之后并按最新实装倒序: ${JSON.stringify({ srTitlePos, p2085, p2010 })}`
  );
});

test('绑定+<旧版代码> 端到端支持 Box导出器1.0 支援卡与 P 卡旧版代码', async () => {
  const db = createMockDb();
  const ctx = createMockCtx(db);

  const legacySupB64 = Buffer.from('3-0100-42,2-0071-40', 'utf8').toString('base64');
  const legacyCidB64 = Buffer.from('amao-3-002-5-1,hski-1-000-6-0', 'utf8').toString('base64');

  const s1 = createSession(`绑定+${legacySupB64}`, { userId: 'legacy-u1' });
  const r1 = await ctx.dispatch(s1);
  assert.equal(r1.nextCalled, false);
  assert.equal(s1.sent.length, 1);
  assert.match(s1.sent[0].attrs.content, /BOX 绑定成功/);
  assert.match(s1.sent[0].attrs.content, /支援卡 2 张/);
  assert.match(s1.sent[0].attrs.content, /已自动从支援卡等级换算为 0~4 破/);

  const s2 = createSession(`绑定+${legacyCidB64}`, { userId: 'legacy-u1' });
  const r2 = await ctx.dispatch(s2);
  assert.equal(r2.nextCalled, false);
  assert.match(s2.sent[0].attrs.content, /P卡 2 项/);

  const s3 = createSession(`绑定+${legacySupB64} ${legacyCidB64}`, { userId: 'legacy-u2' });
  const r3 = await ctx.dispatch(s3);
  assert.equal(r3.nextCalled, false);
  assert.match(s3.sent[0].attrs.content, /支援卡 2 张、P卡 2 项/);
});

test('extractHifSpOption 与 hif配卡 默认1sp 及 0sp/1sp/2sp/3sp 指令端到端集成测试', async () => {
  // 1. 纯参数剥离单元测试（默认 1sp，支持 0sp 取消限制）
  const s1 = Plugin.extractHifSpOption('莉波 2sp');
  assert.deepEqual(s1, { ok: true, primaryMinSp: 2, explicitSp: true, remainQuery: '莉波' });

  const s2 = Plugin.extractHifSpOption('３ＳＰ 姬崎莉波 ガラクタロード');
  assert.deepEqual(s2, { ok: true, primaryMinSp: 3, explicitSp: true, remainQuery: '姬崎莉波 ガラクタロード' });

  const sSame = Plugin.extractHifSpOption('1sp 莉波 1SP');
  assert.deepEqual(sSame, { ok: true, primaryMinSp: 1, explicitSp: true, remainQuery: '莉波' });

  const sConflict = Plugin.extractHifSpOption('1sp 莉波 3sp');
  assert.equal(sConflict.ok, false);
  assert.match(sConflict.error, /请勿同时指定多个不同的 SP 卡下限/);

  const sZeroConflict = Plugin.extractHifSpOption('0sp 莉波 2sp');
  assert.equal(sZeroConflict.ok, false);
  assert.match(sZeroConflict.error, /请勿同时指定多个不同的 SP 卡下限/);

  const sZero = Plugin.extractHifSpOption('莉波 0sp');
  assert.deepEqual(sZero, { ok: true, primaryMinSp: 0, explicitSp: true, remainQuery: '莉波' });

  const sFour = Plugin.extractHifSpOption('莉波 4sp');
  assert.equal(sFour.ok, false);
  assert.match(sFour.error, /仅支持 0sp \/ 1sp \/ 2sp \/ 3sp/);

  // 普通包含 sp 字样的文本若非 <数字>sp 独立 token 不应误伤，且默认 primaryMinSp=1
  const sNormal = Plugin.extractHifSpOption('莉波 special');
  assert.deepEqual(sNormal, { ok: true, primaryMinSp: 1, explicitSp: false, remainQuery: '莉波 special' });

  // 2. 端到端 hif配卡 指令测试
  const realB64 =
    'My0xMjItNCwzLTExNC0xLDMtMTEwLTQsMy0xMDctNCwzLTk2LTEsMy05NC0xLDMtOTItMCwzLTkwLTAsMy04OS0xLDMtODMtMSwzLTgyLTEsMy04MS0xLDMtNzktMSwzLTc4LTEsMy03Ni0wLDMtNzAtMCwzLTY5LTQsMy02Ni00LDMtNjQtNCwzLTYyLTAsMy01OC0zLDMtNTctMCwzLTU1LTAsMy00Ni0wLDMtNDQtMCwzLTQyLTAsMy0zNy0wLDMtMzUtMCwzLTM0LTMsMy0zMS0wLDMtMjgtMSwzLTI3LTMsMy0yNS00LDMtMjQtMCwzLTIyLTEsMy0xOC0wLDMtMTctMCwzLTE2LTAsMy0xMy0wLDMtMTItMSwzLTExLTIsMy05LTQsMy03LTQsMy02LTAsMy01LTQsMy00LTAsMy0zLTAsMy0yLTQsMy0wLTAsMi04Mi0wLDItODEtMCwyLTcyLTQsMi02OC0wLDItNjEtNCwyLTQzLTQsMi03LTQsMi0zLTQsMi0xLTQ=';
  const sparseNoSpEnoughB64 = Buffer.from('3-0070-4,3-0069-4,3-0055-4,3-0064-4,3-0107-4', 'utf8').toString('base64');

  const db = createMockDb();
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:sp-rich',
      shortCode: '',
      supportCode: realB64,
      cidolCode: '',
      supportCount: 58,
      cidolCount: 0,
      updatedAt: new Date(),
    },
    {
      userKey: 'qq:sp-poor',
      shortCode: '',
      supportCode: sparseNoSpEnoughB64,
      cidolCode: '',
      supportCount: 5,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  const capturedPages = [];
  const ctx = createMockCtx(db, { cooldownSeconds: 60, boxQueryRecallSeconds: 0 }, () => {
    const p = createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } });
    capturedPages.push(p);
    return p;
  });

  // 2a. 4sp 越界拦截且不扣冷却
  const badSpRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード 4sp', { userId: 'sp-rich' }));
  assert.equal(badSpRes.ret.type, 'text');
  assert.match(badSpRes.ret.attrs.content, /仅支持 0sp \/ 1sp \/ 2sp \/ 3sp/);

  // 2b. 只发 2sp 缺少 P 卡提示且不扣冷却
  const onlySpRes = await ctx.dispatch(createSession('hif配卡 2sp', { userId: 'sp-rich' }));
  assert.equal(onlySpRes.ret.type, 'text');
  assert.match(onlySpRes.ret.attrs.content, /请附上 P 卡名称/);

  // 2c. 合法 2sp（前两步均未扣冷却，此处可直接成功出图，且 HTML 页脚展示 主练属性≥2SP）
  const ok2SpRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード 2sp', { userId: 'sp-rich' }));
  assert.equal(ok2SpRes.ret.type, 'image');
  assert.ok(capturedPages[0].handlers.html.includes('主练属性≥2SP'));

  // 2d. 3sp 与 hp1_ 参数码前置混排同样成功
  const HifParamsCodec = require(path.join(ROOT, 'koishi-plugin', 'hif-params-codec.js'));
  const customCode = HifParamsCodec.encodeHifParams({ ...HifParamsCodec.getDefaultParams(), mp1: 20 });
  const ctxNoCd = createMockCtx(db, { cooldownSeconds: 0, boxQueryRecallSeconds: 0 }, () => {
    const p = createFakePage({ boundingBox: { x: 0, y: 0, width: 1200, height: 960 } });
    capturedPages.push(p);
    return p;
  });
  const mixRes = await ctxNoCd.dispatch(
    createSession(`hif配卡 3SP ${customCode} 姬崎莉波 ガラクタロード`, { userId: 'sp-rich' })
  );
  assert.equal(mixRes.ret.type, 'image');
  const mixHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.ok(mixHtml.includes('一属回忆%=20%'));
  assert.ok(mixHtml.includes('主练属性≥3SP'));

  // 2e. SP 卡不足 BOX 请求 3sp 优雅报错并退还冷却（后续无 sp 可直接成功）
  const poorErrRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード 3sp', { userId: 'sp-poor' }));
  assert.equal(poorErrRes.ret.type, 'text');
  assert.match(poorErrRes.ret.attrs.content, /主练属性至少 3 张 SP 卡/);

  const poorRetryRes = await ctx.dispatch(createSession('hif配卡 姬崎莉波 ガラクタロード', { userId: 'sp-poor' }));
  assert.equal(poorRetryRes.ret.type, 'image');
  const default1SpHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.ok(default1SpHtml.includes('默认口径：主练属性≥1SP'), '未指定 sp 时应默认按 1sp 求解并展示在默认口径中');

  // 2f. 显式传入 0sp 可解除 SP 下限并在页脚标明 不限SP(0sp)
  const zeroSpRes = await ctxNoCd.dispatch(
    createSession('hif配卡 姬崎莉波 ガラクタロード 0sp', { userId: 'sp-poor' })
  );
  assert.equal(zeroSpRes.ret.type, 'image');
  const zeroSpHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.ok(zeroSpHtml.includes('不限SP(0sp)'), '显式 0sp 应标明不限 SP');

  // 2g. 理性流派默认不带小饮料，附带 hp1_bG1kPTE (lmd=1) 开启理性携带小饮料
  const logicDefRes = await ctxNoCd.dispatch(createSession('hif配卡 琴音 理性', { userId: 'sp-rich' }));
  assert.equal(logicDefRes.ret.type, 'image');
  const logicDefHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.equal(logicDefHtml.includes('蓝饮料'), false, '理性默认配卡拼图不得携带小饮料');

  const logicLmdRes = await ctxNoCd.dispatch(createSession('hif配卡 琴音 理性 hp1_bG1kPTE', { userId: 'sp-rich' }));
  assert.equal(logicLmdRes.ret.type, 'image');
  const logicLmdHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.ok(logicLmdHtml.includes('蓝饮料'), '开启 hp1_bG1kPTE 后理性配卡应允许并展示小饮料');
  assert.ok(logicLmdHtml.includes('理性带小饮料=开启'), '页脚须标明理性带小饮料=开启');
  assert.ok(logicLmdHtml.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), '未改流程饮料时仍保留默认 34 瓶拆解');

  // 2h. extractHifPotentialOption 与 3花 / 三花 / 3凸 / 4花 / 满花 / 2sp3花 端到端集成校验
  assert.deepEqual(Plugin.extractHifPotentialOption('莉波 感性 3花'), {
    ok: true,
    idolPotential3: true,
    remainQuery: '莉波 感性',
  });
  assert.deepEqual(Plugin.extractHifPotentialOption('花海咲季 感性 2sp3花'), {
    ok: true,
    idolPotential3: true,
    remainQuery: '花海咲季 感性 2sp',
  });
  assert.deepEqual(Plugin.extractHifPotentialOption('３花2SP 莉波 感性'), {
    ok: true,
    idolPotential3: true,
    remainQuery: '2SP 莉波 感性',
  });
  assert.deepEqual(Plugin.extractHifPotentialOption('花海佑芽 感性'), {
    ok: true,
    idolPotential3: false,
    remainQuery: '花海佑芽 感性',
  });
  assert.deepEqual(Plugin.extractHifPotentialOption('莉波 感性 满花'), {
    ok: true,
    idolPotential3: true,
    remainQuery: '莉波 感性',
  });

  // 只发 3花 缺少 P 卡应提示补充卡名
  const onlyPotRes = await ctxNoCd.dispatch(createSession('hif配卡 3花', { userId: 'sp-rich' }));
  assert.equal(onlyPotRes.ret.type, 'text');
  assert.match(onlyPotRes.ret.attrs.content, /请附上 P 卡名称/);

  // 端到端 2sp3花 连写：正确生效 2sp + P卡3花 且总评高于同条件 0 花 2sp
  const p3MixRes = await ctxNoCd.dispatch(
    createSession('hif配卡 姬崎莉波 ガラクタロード 2sp3花', { userId: 'sp-rich' })
  );
  assert.equal(p3MixRes.ret.type, 'image');
  const p3MixHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.ok(p3MixHtml.includes('<span class="sb-p3-tag">3花</span>'));
  assert.ok(p3MixHtml.includes('主练属性≥2SP · P卡3花(黄+5%/蓝+3%)'));

  // 同时传 3花 与 hp1_cDM9MQ 去重不重复输出
  const p3DupRes = await ctxNoCd.dispatch(
    createSession('hif配卡 姬崎莉波 ガラクタロード 3花 hp1_cDM9MQ', { userId: 'sp-rich' })
  );
  assert.equal(p3DupRes.ret.type, 'image');
  const p3DupHtml = capturedPages[capturedPages.length - 1].handlers.html;
  assert.equal((p3DupHtml.match(/P卡3花/g) || []).length, 1, '指令 3花 与网页 p3=1 同时传入不得重复展示');

  // 帮助文案应包含 3花 说明
  const helpUpdated = await ctxNoCd.dispatch(createSession('box帮助', { userId: 'sp-rich' }));
  assert.match(helpUpdated.ret.attrs.content, /\[3花\]/);
});

test('绑定防刷限制与 buildHifDeckHtml 三属全蓝布局渲染验证', async () => {
  // 1. 绑定指令超多 token / 重复刷屏 / 超长 token 必须被拦截且不触发任何短码 fetch
  const db = createMockDb();
  const ctx = createMockCtx(db);

  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('不应触发 fetch');
  };
  try {
    const manyDupRes = await ctx.dispatch(
      createSession('绑定 g12345678 g12345678 g12345678 g12345678 g12345678', { userId: 'spam-u1' })
    );
    assert.equal(manyDupRes.ret.type, 'text');
    assert.match(manyDupRes.ret.attrs.content, /最多同时传入 2 段代码/);

    const threeDiffRes = await ctx.dispatch(
      createSession('绑定 g11111111 g22222222 g33333333', { userId: 'spam-u1' })
    );
    assert.equal(threeDiffRes.ret.type, 'text');
    assert.match(threeDiffRes.ret.attrs.content, /最多同时传入 2 段代码/);

    const hugeTok = 'A'.repeat(70000);
    const hugeRes = await ctx.dispatch(createSession(`绑定 ${hugeTok}`, { userId: 'spam-u1' }));
    assert.equal(hugeRes.ret.type, 'text');
    assert.match(hugeRes.ret.attrs.content, /长度超出允许上限/);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 2. VEIL 1/1/4 全蓝 8 次 + 小饮料+16瓶 + 超长自定义参数与长借卡名渲染验证
  const HifPlanner = require(path.join(ROOT, 'koishi-plugin', 'hif-planner.js'));
  const HifParamsCodec = require(path.join(ROOT, 'koishi-plugin', 'hif-params-codec.js'));
  const pluginDataDir = path.join(ROOT, 'koishi-plugin');
  const engine = HifPlanner.loadHifEngine(pluginDataDir);
  const supportCatalog = JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'data', 'support.json'), 'utf8'));
  const cidolCatalog = JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'data', 'cidol.json'), 'utf8'));
  const supportByKey = Object.fromEntries(supportCatalog.map((c) => [c.key, c]));
  const cidolByKey = Object.fromEntries(cidolCatalog.map((c) => [c.key, c]));

  const veilCode =
    'hp1_QjI1PTAsQjI3PTAsQjM1PTUsQjM3PTIsQjM5PTIwLEI0MD0zMSxCNDI9MCxCNDM9MCxCNDU9MCxCNTA9MyxtZjI9ODAsbWYzPTAsbXAxPTE0LG1wMj0wLG1wMz0xMi42';
  const dec = HifParamsCodec.decodeHifParams(veilCode);
  const solved = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    ...dec.solveOptions,
    primaryMinSp: 2,
  });
  assert.equal(solved.ok, true);

  const html = Renderer.buildHifDeckHtml({
    ownerLabel: 'VEIL测试',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: solved.result,
    dataDir: pluginDataDir,
  });
  assert.ok(html.includes('text-overflow: ellipsis'), '卡名与借卡名应具备省略号截断防撑爆布局');
  assert.ok(html.includes('grid-template-columns: repeat(13, minmax(0, 1fr))'), '26 日行动日历应采用 2×13 网格布局');
  assert.equal((html.match(/data-kind="sp" data-sp-attr="2"/g) || []).length, 8, 'VEIL 全蓝路线应在 26 日日历中展示 8 次 SP蓝');
  assert.equal(html.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), false, '自定义饮料 B40=31/B39=20 时不应展示默认 34 瓶拆解');
  assert.ok(html.includes('借卡：无（全自持）'), '全自持无借卡时应清晰标示无借卡');
  assert.ok(html.includes('蓝饮料+16'), '产饮料 S 卡应以卡面黑话同步展示在饮料统计中');
  assert.ok(html.includes('主练属性≥2SP'), '自定义参数摘要置前应保留主练属性≥2SP不被截断');

  // 3. 锁定三次选拔控分颜色 (一测=红 · 二测=蓝 · 三测=黄) 在拼图 HTML 中的展示验证
  const HifParamsCodec2 = require(path.join(ROOT, 'koishi-plugin', 'hif-params-codec.js'));
  const examLockCode = HifParamsCodec2.encodeHifParams({
    ...HifParamsCodec2.getDefaultParams(),
    ex1: 1,
    ex2: 2,
    ex3: 3,
  });
  const decExam = HifParamsCodec2.decodeHifParams(examLockCode);
  assert.equal(decExam.ok, true);
  const solvedExam = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, decExam.solveOptions);
  assert.equal(solvedExam.ok, true);
  const htmlExam = Renderer.buildHifDeckHtml({
    ownerLabel: '控分锁定测试',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: solvedExam.result,
    dataDir: pluginDataDir,
  });
  assert.ok(
    htmlExam.includes('data-day="一测" data-kind="exam" data-attr="1" data-label="控红"') &&
      htmlExam.includes('data-day="二测" data-kind="exam" data-attr="2" data-label="控蓝"') &&
      htmlExam.includes('data-day="三测" data-kind="exam" data-attr="3" data-label="控黄"'),
    '26 日日历中的三次选拔必须按锁定输出 控红/控蓝/控黄'
  );
  assert.ok(htmlExam.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), '仅锁选拔颜色未改饮料时仍按默认 34 瓶展示拆解');
  assert.ok(htmlExam.includes('一测=红 · 二测=蓝 · 三测=黄'), '页脚摘要必须展示选拔颜色锁定参数');
});

test('回归 #8/#15/#21: 查box连写与未知筛选提示、短码单分区覆盖提醒、慢渲染冷却保护与更新支援卡表安全闸门/补录保留', async (t) => {
  // 1. #21 ① 查box / 晒box 无空格连写、简繁日文角色别名与未知筛选词友好提示（不扣冷却）
  const db = createMockDb();
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u100',
      shortCode: '',
      supportCode: 'My0wLTQ=',
      cidolCode: Buffer.from('shro-3-000,kllj-3-000,hkne-3-000', 'utf8').toString('base64'),
      supportCount: 1,
      cidolCount: 3,
      updatedAt: new Date(),
    },
  ]);

  const renderedPayloads = [];
  let sweepFn = null;
  const ctx = createMockCtx(db, { cooldownSeconds: 60, boxQueryRecallSeconds: 0 }, () =>
    createFakePage({
      onSetContent(html) {
        renderedPayloads.push(html);
      },
    })
  );

  // 未知筛选词直接返回友好用法提示，且不触发渲染、不扣冷却
  const unknownFilterRes = await ctx.dispatch(createSession('查box 火星未知参数', { userId: 'u100' }));
  assert.equal(unknownFilterRes.nextCalled, false);
  assert.equal(unknownFilterRes.ret.type, 'text');
  assert.match(unknownFilterRes.ret.attrs.content, /未识别的筛选条件/);
  assert.equal(renderedPayloads.length, 0);

  // 紧接着无空格连写「查box支援卡」可直接成功出图（证明上一步未扣冷却）
  const compactSupRes = await ctx.dispatch(createSession('查box支援卡', { userId: 'u100' }));
  assert.equal(Array.isArray(compactSupRes.ret), true);
  assert.match(compactSupRes.ret[0].attrs.content, /支援卡 BOX/);

  // 管理员免冷却连续测试无空格连写 P卡 / 简繁日文角色别名
  for (const [cmd, expectedText] of [
    ['查boxP卡', /角色与皮肤 BOX/],
    ['查box筱泽广', /【筱泽广】P卡收集/],
    ['晒box篠澤広', /【筱泽广】P卡收集/],
    ['查box葛城リーリヤ', /【葛城莉莉娅】P卡收集/],
    ['查box香名江', /【冰渡香名江】P卡收集/],
  ]) {
    const r = await ctx.dispatch(createSession(cmd, { userId: 'u100', _isAdmin: true }));
    assert.equal(Array.isArray(r.ret), true, `${cmd} 应成功渲染`);
    assert.match(r.ret[0].attrs.content, expectedText);
  }

  // 2. #15 ② 9位短码单分区为空覆盖已有非空分区时追加温馨提醒
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ code: 'g87654321', box: 'My0wLTQ=', cidol: '' }), { status: 200 });
  try {
    const sShort = createSession('绑定 g87654321', { userId: 'u100' });
    await ctx.dispatch(sShort);
    assert.equal(sShort.sent.length, 1);
    assert.match(sShort.sent[0].attrs.content, /BOX 绑定成功/);
    assert.match(sShort.sent[0].attrs.content, /⚠️ 注意：该短码未包含 P偶像 数据，原有对应存档已同步清空/);
    const [afterRow] = await db.get('gkms_box_binding', { userKey: 'qq:u100' });
    assert.equal(afterRow.cidolCode, '');
    assert.equal(afterRow.supportCount, 1);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 3. #15 ③ 慢渲染在途期间触发定时清理不得误删在途锁或放行重入，完成后冷却依然生效
  let releaseSlowRender;
  const slowRenderGate = new Promise((r) => {
    releaseSlowRender = r;
  });
  let notifySlowStart;
  const slowStarted = new Promise((r) => {
    notifySlowStart = r;
  });

  const dbSlow = createMockDb();
  await dbSlow.upsert('gkms_box_binding', [
    {
      userKey: 'qq:slow-u1',
      shortCode: '',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);
  const middlewaresSlow = [];
  const ctxSlow = {
    baseDir: ROOT,
    database: dbSlow,
    puppeteer: {
      page: async () => {
        notifySlowStart();
        await slowRenderGate;
        return createFakePage();
      },
    },
    model: { extend(table, _f, opts = {}) { if (opts.primary) dbSlow.setPrimary(table, opts.primary); } },
    logger: () => ({ info() {}, warn() {}, error() {} }),
    middleware(fn) { middlewaresSlow.push(fn); },
    setInterval(fn) { sweepFn = fn; return {}; },
    setTimeout() { return {}; },
    async dispatch(session) {
      let nextCalled = false;
      const ret = await middlewaresSlow[0](session, async () => { nextCalled = true; return 'NEXT'; });
      return { ret, nextCalled };
    },
  };
  Plugin.apply(ctxSlow, {
    webUrl: 'https://box.example.com',
    apiBaseUrl: 'https://box.example.com',
    dataDir: DATA_DIR,
    requireAt: true,
    allowDirectWithoutAt: true,
    cooldownSeconds: 1,
    boxQueryRecallSeconds: 0,
    botDisplayName: 'Hiro',
  });
  assert.equal(typeof sweepFn, 'function');

  const slowTask = ctxSlow.dispatch(createSession('查box', { userId: 'slow-u1' }));
  await slowStarted;
  // 等待超过 cooldownSeconds (1s) 后手动触发定时清理
  await new Promise((r) => setTimeout(r, 1100));
  sweepFn();
  // 在途慢请求尚未结束，同用户并发再次查box 必须被冷却/在途锁拦截
  const reenterRes = await ctxSlow.dispatch(createSession('查box', { userId: 'slow-u1' }));
  assert.equal(reenterRes.ret.type, 'text');
  assert.match(reenterRes.ret.attrs.content, /冷却中/);

  releaseSlowRender();
  const slowDone = await slowTask;
  assert.equal(Array.isArray(slowDone.ret), true);
  // 刚完成渲染 commit() 后立即再查也必须处于新刷新的 1s 冷却期内
  const afterCommitRes = await ctxSlow.dispatch(createSession('查box', { userId: 'slow-u1' }));
  assert.equal(afterCommitRes.ret.type, 'text');
  assert.match(afterCommitRes.ret.attrs.content, /冷却中/);

  // 4. #8 ① & ② 更新支援卡表：未匹配卡名拒绝、自检失败拒绝、手工补录新卡自动保留
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gkms-gate-test-'));
  const dataSub = path.join(tmpDir, 'data');
  fs.mkdirSync(dataSub, { recursive: true });
  for (const fn of ['characters.json', 'support.json', 'cidol.json', 'meta.json']) {
    fs.copyFileSync(path.join(DATA_DIR, 'data', fn), path.join(dataSub, fn));
  }
  const origHifData = JSON.parse(fs.readFileSync(path.join(ROOT, 'koishi-plugin', 'data', 'hif_cards.json'), 'utf8'));
  fs.writeFileSync(path.join(dataSub, 'hif_cards.json'), JSON.stringify(origHifData, null, 2));
  const xlsxDummy = path.join(tmpDir, 'support_cards.xlsx');
  fs.writeFileSync(xlsxDummy, Buffer.from('DUMMY'));

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const ctxGate = createMockCtx(db, {
    dataDir: tmpDir,
    supportXlsxPath: 'support_cards.xlsx',
    syncUpstreamCatalog: false,
    regenerateSlangOnUpdate: false,
  });
  ctxGate.baseDir = tmpDir;
  ctxGate.adminAuth = { isAdmin: () => true };

  // 4a. 存在未匹配卡名 -> 拒绝覆盖并返回未匹配清单
  const baseCards202 = origHifData.cards.filter((c) => c.supportKey !== '3-0119' && c.supportKey !== '3-0137');
  let mockExtractResult = {
    source: 'test.xlsx',
    cardCount: baseCards202.length + 1,
    supportMatchCount: baseCards202.length,
    unmatchedNames: ['未知新支援卡A'],
    selfCheckPassed: 24,
    selfCheckTotal: 24,
    cards: [...baseCards202, { ...baseCards202[0], id: 999, supportKey: null, rarity: null, jpName: '未知新支援卡A' }],
  };
  const extractMock = t.mock.method(HifXlsxImporter, 'extractHifCardsFromXlsx', () => mockExtractResult);

  const unmatchedReject = await ctxGate.dispatch(createSession('更新支援卡表', { userId: 'admin' }));
  assert.equal(unmatchedReject.ret.type, 'text');
  assert.match(unmatchedReject.ret.attrs.content, /未匹配.*未知新支援卡A/);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(dataSub, 'hif_cards.json'), 'utf8')).cards.some((c) => c.supportKey === null),
    false,
    '不得写入 supportKey: null 脏数据'
  );

  // 4b. 自检未全过 -> 拒绝覆盖并返回不一致详情
  mockExtractResult = {
    source: 'test.xlsx',
    cardCount: baseCards202.length,
    supportMatchCount: baseCards202.length,
    unmatchedNames: [],
    selfCheckPassed: 23,
    selfCheckTotal: 24,
    unexpectedSelfCheckFailures: [
      { supportKey: '3-0001', jpName: 'テスト', slot: 1, valD: 120, valJ: 180 },
    ],
    cards: baseCards202,
  };
  const selfCheckReject = await ctxGate.dispatch(createSession('更新支援卡表', { userId: 'admin' }));
  assert.equal(selfCheckReject.ret.type, 'text');
  assert.match(selfCheckReject.ret.attrs.content, /自检未通过.*3-0001/);

  // 4c. 表格全部匹配且自检通过，但尚未收录 3-0119 与 3-0137 -> 自动克隆保留并顺延分配不冲突 id
  mockExtractResult = {
    source: '支援卡-12.17新卡实装.xlsx',
    cardCount: baseCards202.length,
    supportMatchCount: baseCards202.length,
    unmatchedNames: [],
    selfCheckPassed: 2410,
    selfCheckTotal: 2424,
    knownSelfCheckTypos: 14,
    unexpectedSelfCheckFailures: [],
    cards: baseCards202,
  };
  const preserveOk = await ctxGate.dispatch(createSession('更新支援卡表', { userId: 'admin' }));
  extractMock.mock.restore();

  assert.equal(preserveOk.ret.type, 'text');
  assert.match(preserveOk.ret.attrs.content, /支援卡表热更新完成/);
  assert.match(preserveOk.ret.attrs.content, /已自动保留 2 张表格尚未收录的补录支援卡（如 3-0119、3-0137）/);
  const updatedHif = JSON.parse(fs.readFileSync(path.join(dataSub, 'hif_cards.json'), 'utf8'));
  assert.equal(updatedHif.cardCount, 204);
  assert.ok(updatedHif.cards.some((c) => c.supportKey === '3-0119'));
  assert.ok(updatedHif.cards.some((c) => c.supportKey === '3-0137'));
  const allIds = updatedHif.cards.map((c) => c.id);
  assert.equal(new Set(allIds).size, updatedHif.cards.length, '保留补录卡顺延分配的 id 必须全局唯一不冲突');
});

test('审计回归：竞技场 oversized 不死锁冷却、解绑串行锁、混传短码拦截与三花目录降级保留', async (t) => {
  const db = createMockDb();
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u-audit',
      shortCode: '',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  // 1. 混传长码 + 短码直接拒绝且不发网络请求
  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ code: 'g12345678', box: 'My0wLTQ=', cidol: '' }), { status: 200 });
  };
  try {
    const ctxMix = createMockCtx(db, { cooldownSeconds: 1, boxQueryRecallSeconds: 0 });
    const mixRes = await ctxMix.dispatch(createSession('绑定 My0wLTQ= g12345678', { userId: 'u-audit' }));
    assert.equal(mixRes.ret.type, 'text');
    assert.match(mixRes.ret.attrs.content, /短码已包含完整存档，请勿与其他代码混传/);
    assert.equal(fetchCalls, 0);

    // 2. 解绑box 纳入 runWithBindLock：在途短码绑定完成后再执行解绑，不会把解绑存档写复活
    let releaseShort;
    const shortGate = new Promise((r) => {
      releaseShort = r;
    });
    globalThis.fetch = async () => {
      await shortGate;
      return new Response(JSON.stringify({ code: 'g12345678', box: 'My0wLTQ=', cidol: '' }), { status: 200 });
    };
    const sBind = createSession('绑定 g12345678', { userId: 'u-race' });
    const sUnbind = createSession('解绑box', { userId: 'u-race' });
    const pBind = ctxMix.dispatch(sBind);
    await new Promise((r) => setTimeout(r, 15));
    const pUnbind = ctxMix.dispatch(sUnbind);
    releaseShort();
    await Promise.all([pBind, pUnbind]);
    const rowsAfterRace = await db.get('gkms_box_binding', { userKey: 'qq:u-race' });
    assert.equal(rowsAfterRace.length, 0, '并发解绑在短码绑定后串行执行，最终必须清空存档');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 3. 竞技场出图遇到 oversized 后必须正常 commit 冷却并在冷却结束后恢复（不永久死锁）
  const ctxArenaLock = createMockCtx(db, { cooldownSeconds: 1, boxQueryRecallSeconds: 0 });
  const renderArenaMock = t.mock.method(Renderer, 'renderArenaImage', async () => ({
    buffer: Buffer.alloc(10),
    oversized: true,
  }));
  const snapFetchOrig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/snapshots/')) {
      return new Response(
        JSON.stringify({
          version: 1,
          stage: { season: 58, stage: 1 },
          loadout: {
            stageId: 581,
            params: [1800, 1500, 1200, 80],
            supportBonus: 1,
            pItemIds: [0, 0, 0, 0],
            skillCardIdGroups: [
              [1, 0, 0, 0, 0, 0],
              [1, 0, 0, 0, 0, 0],
            ],
          },
          names: [['', '', '', ''], ['A', '', '', '', '', ''], ['A', '', '', '', '', '']],
          result: {
            min: 100,
            max: 111,
            width: 1,
            bins: [50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50],
            mean: 106,
            median: 106,
            runs: 100,
            seed: 56003,
            revision: 'f157c85',
          },
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  };
  try {
    const overRes = await ctxArenaLock.dispatch(createSession('竞技场出图 a1234567890', { userId: 'u-audit' }));
    assert.equal(overRes.ret.type, 'text');
    assert.match(overRes.ret.attrs.content, /暂时无法生成/);
    // 立即再查应处于 1s 冷却期
    const cdHit = await ctxArenaLock.dispatch(createSession('查box', { userId: 'u-audit' }));
    assert.equal(cdHit.ret.type, 'text');
    assert.match(cdHit.ret.attrs.content, /冷却中/);
    // 等待超过 1s 后必须彻底解除冷却，不得永久死锁
    await new Promise((r) => setTimeout(r, 1150));
    const afterCd = await ctxArenaLock.dispatch(createSession('查box', { userId: 'u-audit' }));
    assert.equal(Array.isArray(afterCd.ret), true, '冷却结束后应正常放行查box，不得被 oversized 永久死锁');
  } finally {
    renderArenaMock.mock.restore();
    globalThis.fetch = snapFetchOrig;
  }

  // 4. 热更新同步上游目录时若 IdolCardPotential.yaml 拉取失败，保留本地 322 条 potential3 并提醒管理员
  const tmpPot = fs.mkdtempSync(path.join(os.tmpdir(), 'gkms-pot-keep-'));
  const dataSub = path.join(tmpPot, 'data');
  fs.mkdirSync(dataSub, { recursive: true });
  for (const fn of ['characters.json', 'support.json', 'cidol.json', 'meta.json']) {
    fs.copyFileSync(path.join(DATA_DIR, 'data', fn), path.join(dataSub, fn));
  }
  const origHif = JSON.parse(fs.readFileSync(path.join(ROOT, 'koishi-plugin', 'data', 'hif_cards.json'), 'utf8'));
  fs.writeFileSync(path.join(dataSub, 'hif_cards.json'), JSON.stringify(origHif, null, 2));
  fs.writeFileSync(path.join(tmpPot, 'support_cards.xlsx'), Buffer.from('DUMMY'));
  t.after(() => fs.rmSync(tmpPot, { recursive: true, force: true }));

  const ctxPot = createMockCtx(db, {
    dataDir: tmpPot,
    supportXlsxPath: 'support_cards.xlsx',
    syncUpstreamCatalog: true,
    regenerateSlangOnUpdate: false,
  });
  ctxPot.baseDir = tmpPot;
  ctxPot.adminAuth = { isAdmin: () => true };

  const origCidol = JSON.parse(fs.readFileSync(path.join(dataSub, 'cidol.json'), 'utf8'));
  const strippedCidol = origCidol.map(({ potential3, ...rest }) => rest);
  const mockUp = t.mock.method(HifXlsxImporter, 'fetchUpstreamCatalog', async () => ({
    characters: JSON.parse(fs.readFileSync(path.join(dataSub, 'characters.json'), 'utf8')),
    support: JSON.parse(fs.readFileSync(path.join(dataSub, 'support.json'), 'utf8')),
    cidol: strippedCidol,
    meta: JSON.parse(fs.readFileSync(path.join(dataSub, 'meta.json'), 'utf8')),
    potentialSynced: false,
  }));
  const mockExt = t.mock.method(HifXlsxImporter, 'extractHifCardsFromXlsx', () => ({
    source: 'test.xlsx',
    cardCount: origHif.cards.length,
    supportMatchCount: origHif.cards.length,
    unmatchedNames: [],
    selfCheckPassed: 2410,
    selfCheckTotal: 2424,
    knownSelfCheckTypos: 14,
    unexpectedSelfCheckFailures: [],
    cards: origHif.cards,
  }));
  try {
    const potRes = await ctxPot.dispatch(createSession('更新支援卡表', { userId: 'admin' }));
    assert.equal(potRes.ret.type, 'text');
    assert.match(potRes.ret.attrs.content, /IdolCardPotential\.yaml 拉取失败，已保留本地三花数据/);
    const savedCidol = JSON.parse(fs.readFileSync(path.join(dataSub, 'cidol.json'), 'utf8'));
    const keptCount = savedCidol.filter((c) => c && c.potential3).length;
    assert.equal(keptCount, origCidol.filter((c) => c && c.potential3).length, '所有本地 potential3 必须完整保留');
  } finally {
    mockUp.mock.restore();
    mockExt.mock.restore();
  }
});

// ---------------------------------------------------------------------------
// 查代码指令：短码直出、过期/老用户自动补签回写、隐私拦截、群撤回 vs 私聊保留、冷却与降级
// ---------------------------------------------------------------------------
test('查代码：解析别名与防误触、未绑定提示、隐私拦截与多余参数提示', async () => {
  assert.deepEqual(Plugin.parseCodeQueryCommand('查代码'), { rawArg: '' });
  assert.deepEqual(Plugin.parseCodeQueryCommand('查代码？'), { rawArg: '' });
  assert.deepEqual(Plugin.parseCodeQueryCommand('查看绑定代码'), { rawArg: '' });
  assert.deepEqual(Plugin.parseCodeQueryCommand('我的代码'), { rawArg: '' });
  assert.deepEqual(Plugin.parseCodeQueryCommand('绑定短码'), { rawArg: '' });
  assert.deepEqual(Plugin.parseCodeQueryCommand('查代码 @群友'), { rawArg: '@群友' });
  assert.equal(Plugin.parseCodeQueryCommand('绑定 g12345678'), null);
  assert.equal(Plugin.parseCodeQueryCommand('绑定 My0wLTQ='), null);
  assert.equal(Plugin.parseCodeQueryCommand('查box'), null);

  const db = createMockDb();
  const ctx = createMockCtx(db);

  // 未绑定提示
  const noBind = await ctx.dispatch(createSession('查代码', { userId: 'u-empty' }));
  assert.equal(noBind.nextCalled, false);
  assert.equal(noBind.ret.type, 'text');
  assert.match(noBind.ret.attrs.content, /还没有绑定 BOX/);

  // 隐私拦截：禁止 @群友 查别人代码
  const atOther = await ctx.dispatch(
    createSession('查代码', {
      userId: 'u-self',
      elements: [
        { type: 'at', attrs: { id: 'bot001' }, children: [] },
        { type: 'text', attrs: { content: ' 查代码 ' }, children: [] },
        { type: 'at', attrs: { id: 'u-other', name: '别人' }, children: [] },
      ],
    })
  );
  assert.equal(atOther.ret.type, 'text');
  assert.match(atOther.ret.attrs.content, /保护隐私.*仅支持查询自己的绑定代码/);

  // 多余参数提示
  const extraArg = await ctx.dispatch(createSession('查代码 随便参数', { userId: 'u-self' }));
  assert.equal(extraArg.ret.type, 'text');
  assert.match(extraArg.ret.attrs.content, /无需附加其他参数/);
});

test('查代码：已有有效短码直出且不触发 POST、群聊 60s 撤回、私聊不撤回与冷却校验', async () => {
  const db = createMockDb();
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u-code1',
      shortCode: 'g11223344',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  const scheduled = [];
  const deleted = [];
  const ctx = createMockCtx(db, {
    codeQueryCooldownSeconds: 10,
    codeQueryRecallSeconds: 60,
  });
  ctx.setTimeout = (fn, ms) => {
    scheduled.push({ fn, ms });
    return {};
  };

  const fetchCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method || 'GET' });
    if (String(url).endsWith('/api/binds/g11223344')) {
      return new Response(JSON.stringify({ code: 'g11223344', box: 'My0wLTQ=', cidol: '' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  try {
    // 1. 群聊查询：应通过 sendAndAutoRecall 发出并调度 60s 撤回，且仅走 GET 不走 POST
    const groupSession = createSession('查代码', {
      userId: 'u-code1',
      isDirect: false,
      bot: {
        async deleteMessage(channelId, msgId) {
          deleted.push({ channelId, msgId });
        },
      },
    });
    const res1 = await ctx.dispatch(groupSession);
    assert.equal(res1.nextCalled, false);
    assert.equal(res1.ret, undefined, '群聊带自动撤回时应由 sendAndAutoRecall 直接发送并返回 undefined');
    assert.equal(groupSession.sent.length, 1);
    const groupText = groupSession.sent[0].attrs.content;
    assert.match(groupText, /\ng11223344\n/);
    assert.match(groupText, /支援卡 1 张 · P卡 0 项/);
    assert.match(groupText, /60 秒后自动撤回/);
    assert.ok(!groupText.includes('https://box.example.com'), '不得输出原始 URL 域名');
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].method, 'GET');
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].ms, 60000);
    await scheduled[0].fn();
    assert.deepEqual(deleted, [{ channelId: 'ch1', msgId: 'msg-1' }]);

    // 2. 紧接着再查应命中 10s 冷却（不发网络请求）
    const cdRes = await ctx.dispatch(createSession('我的代码', { userId: 'u-code1' }));
    assert.equal(cdRes.ret.type, 'text');
    assert.match(cdRes.ret.attrs.content, /查代码正在冷却中/);
    assert.equal(fetchCalls.length, 1);

    // 3. 管理员私聊查询：绕过冷却且不自动撤回（直接返回 h.text，无撤回提示）
    ctx.adminAuth = { isAdmin: () => true };
    const dmSession = createSession('查代码', {
      userId: 'u-code1',
      isDirect: true,
      elements: [{ type: 'text', attrs: { content: '查代码' }, children: [] }],
      stripped: { appel: false, content: '查代码' },
    });
    const dmRes = await ctx.dispatch(dmSession);
    assert.equal(dmRes.ret.type, 'text', '私聊不自动撤回，应直接返回 text 元素');
    assert.match(dmRes.ret.attrs.content, /\ng11223344\n/);
    assert.ok(!dmRes.ret.attrs.content.includes('自动撤回'), '私聊提示不应出现自动撤回文案');
    assert.equal(scheduled.length, 1, '私聊不得调度自动撤回');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('查代码：无短码老用户与已过期短码自动 POST 补签并回写数据库；并发解绑不复活存档；服务异常优雅降级', async () => {
  const db = createMockDb();
  // 用户 A：纯 Base64 绑定老用户（shortCode 为空）
  await db.upsert('gkms_box_binding', [
    {
      userKey: 'qq:u-legacy',
      shortCode: '',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
    // 用户 B：旧短码已 404 过期
    {
      userKey: 'qq:u-expired',
      shortCode: 'g00000001',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
    // 用户 C：查询中途并发解绑，不应被回写复活
    {
      userKey: 'qq:u-unbind-race',
      shortCode: '',
      supportCode: 'My0wLTQ=',
      cidolCode: '',
      supportCount: 1,
      cidolCount: 0,
      updatedAt: new Date(),
    },
  ]);

  const ctx = createMockCtx(db, {
    codeQueryCooldownSeconds: 0,
    codeQueryRecallSeconds: 0,
  });

  const postBodies = [];
  let raceRelease;
  const raceGate = new Promise((r) => {
    raceRelease = r;
  });
  let postSeq = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();
    if (method === 'GET' && u.endsWith('/api/binds/g00000001')) {
      return new Response(JSON.stringify({ error: 'NOT_FOUND', message: '未找到短码' }), { status: 404 });
    }
    if (method === 'POST' && u.endsWith('/api/binds')) {
      postSeq += 1;
      const body = JSON.parse(init.body);
      postBodies.push(body);
      if (postSeq === 3) {
        await raceGate;
      }
      const code = `g9988776${postSeq}`;
      return new Response(JSON.stringify({ code, box: body.box, cidol: body.cidol, reused: false }), { status: 201 });
    }
    return new Response('{}', { status: 503 });
  };

  try {
    // 1. 老用户（无 shortCode）-> 自动 POST 补签并回写 shortCode
    const legacyRes = await ctx.dispatch(createSession('查代码', { userId: 'u-legacy' }));
    assert.equal(legacyRes.ret.type, 'text');
    assert.match(legacyRes.ret.attrs.content, /\ng99887761\n/);
    assert.match(legacyRes.ret.attrs.content, /自动生成\/续签最新 9 位短码/);
    const legacyRow = (await db.get('gkms_box_binding', { userKey: 'qq:u-legacy' }))[0];
    assert.equal(legacyRow.shortCode, 'g99887761');

    // 2. 过期短码（GET 404）-> 自动 POST 续签并覆盖旧 shortCode
    const expRes = await ctx.dispatch(createSession('查代码', { userId: 'u-expired' }));
    assert.equal(expRes.ret.type, 'text');
    assert.match(expRes.ret.attrs.content, /\ng99887762\n/);
    const expRow = (await db.get('gkms_box_binding', { userKey: 'qq:u-expired' }))[0];
    assert.equal(expRow.shortCode, 'g99887762');

    // 3. 并发解绑竞态：查代码 POST 挂起期间用户执行解绑box -> POST 返回后不得复活已删除记录
    const pCode = ctx.dispatch(createSession('查代码', { userId: 'u-unbind-race' }));
    await new Promise((r) => setTimeout(r, 15));
    const pUnbind = ctx.dispatch(createSession('解绑box', { userId: 'u-unbind-race' }));
    await pUnbind;
    raceRelease();
    await pCode;
    const raceRows = await db.get('gkms_box_binding', { userKey: 'qq:u-unbind-race' });
    assert.equal(raceRows.length, 0, '查代码补签回写绝不得把并发解绑的存档写复活');

    // 4. 短码服务 503 故障：群聊不刷 Base64，私聊降级返回 Base64 长码
    globalThis.fetch = async () => new Response(JSON.stringify({ message: 'KV 暂时不可用' }), { status: 503 });
    await db.upsert('gkms_box_binding', [
      {
        userKey: 'qq:u-fallback',
        shortCode: '',
        supportCode: 'My0wLTQ=',
        cidolCode: '',
        supportCount: 1,
        cidolCount: 0,
        updatedAt: new Date(),
      },
    ]);
    const grpFail = await ctx.dispatch(createSession('查代码', { userId: 'u-fallback', isDirect: false }));
    assert.equal(grpFail.ret.type, 'text');
    assert.ok(!grpFail.ret.attrs.content.includes('My0wLTQ='), '群聊降级不得吐出 Base64 刷屏');
    assert.match(grpFail.ret.attrs.content, /私聊我发送「查代码」/);

    const dmFail = await ctx.dispatch(
      createSession('查代码', {
        userId: 'u-fallback',
        isDirect: true,
        elements: [{ type: 'text', attrs: { content: '查代码' }, children: [] }],
        stripped: { appel: false, content: '查代码' },
      })
    );
    assert.equal(dmFail.ret.type, 'text');
    assert.match(dmFail.ret.attrs.content, /My0wLTQ=/, '私聊降级应直接返回 Base64 长码方便修改');
  } finally {
    globalThis.fetch = origFetch;
  }
});
