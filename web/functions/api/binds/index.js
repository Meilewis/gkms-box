/**
 * Cloudflare Pages Functions: POST /api/binds
 * 将前端或本地导出器生成的 S卡/P卡 Base64 编码保存至 Cloudflare KV，并返回 9 位短码 (g########)。
 */

const SHORT_CODE_DIGITS = 8;
const SHORT_CODE_SPACE = 10 ** SHORT_CODE_DIGITS;
const UINT32_LIMIT = Math.floor(0x100000000 / SHORT_CODE_SPACE) * SHORT_CODE_SPACE;
const MAX_PAYLOAD_BYTES = 65536;
const MAX_ALLOC_ATTEMPTS = 12;
const BIND_TTL_SECONDS = 180 * 24 * 3600; // 180 天
const POST_RATE_LIMIT = 5; // 每 IP 每分钟 5 次
const RATE_WINDOW_SECONDS = 60;
const MAX_SUPPORT_ITEMS = 1000;
const MAX_CIDOL_ITEMS = 2000;

const BASE64_CHARS_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const SUPPORT_ITEM_RE = /^([23])-(\d{1,4})-(\d{1,2})$/;
const CIDOL_ITEM_RE = /^([a-z0-9]{1,16})-([123])-(\d{1,3})(?:-([0-7])-([0-4]))?$/i;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders,
    },
  });
}

function resolveOriginCheck(request, env) {
  if (!request || !request.headers || typeof request.headers.get !== 'function') {
    return { allowed: true, corsHeaders: {} };
  }
  const origin = request.headers.get('origin');
  if (!origin) {
    return { allowed: true, corsHeaders: {} }; // 允许无 Origin 的桌面导出器与机器人客户端
  }
  let allowed = false;
  try {
    if (origin === new URL(request.url).origin) {
      allowed = true;
    }
  } catch {
    return { allowed: false, corsHeaders: {} };
  }
  if (!allowed && env && typeof env.ALLOWED_ORIGINS === 'string' && env.ALLOWED_ORIGINS.trim()) {
    const allowSet = new Set(
      env.ALLOWED_ORIGINS
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
    if (allowSet.has(origin)) {
      allowed = true;
    }
  }
  if (!allowed) {
    return { allowed: false, corsHeaders: {} };
  }
  return {
    allowed: true,
    corsHeaders: {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    },
  };
}

function getClientIp(request) {
  if (!request || !request.headers || typeof request.headers.get !== 'function') {
    return 'unknown';
  }
  // 仅信任 Cloudflare 边缘注入的 cf-connecting-ip，禁止回退到可伪造的 x-forwarded-for
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  return 'unknown';
}

async function checkRateLimit(request, scope, limit) {
  if (typeof caches === 'undefined' || !caches || !caches.default || !request) {
    return { allowed: true };
  }
  try {
    const ip = getClientIp(request);
    if (ip === 'unknown') return { allowed: true };
    const nowSec = Math.floor(Date.now() / 1000);
    const bucket = Math.floor(nowSec / RATE_WINDOW_SECONDS);
    const retryAfter = Math.max(1, RATE_WINDOW_SECONDS - (nowSec % RATE_WINDOW_SECONDS));
    let rlOrigin = 'https://rate-limit.internal';
    try {
      if (typeof request.url === 'string' && request.url) {
        rlOrigin = new URL(request.url).origin;
      }
    } catch {
      // 兜底使用内部占位域
    }
    const keyReq = new Request(
      `${rlOrigin}/__internal/rl/binds/${encodeURIComponent(scope)}/${encodeURIComponent(ip)}/${bucket}`
    );
    const hit = await caches.default.match(keyReq);
    let count = 0;
    if (hit) {
      const text = await hit.text();
      const parsed = Number.parseInt(text, 10);
      if (Number.isFinite(parsed) && parsed > 0) count = parsed;
    }
    if (count >= limit) {
      return { allowed: false, retryAfter };
    }
    await caches.default.put(
      keyReq,
      new Response(String(count + 1), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': `public, max-age=${RATE_WINDOW_SECONDS + 5}`,
        },
      })
    );
    return { allowed: true };
  } catch (err) {
    console.warn('[binds rate-limit]', err && err.message ? err.message : err);
    return { allowed: true };
  }
}

async function readBoundedText(request, maxBytes) {
  const lenHeader = request && request.headers && typeof request.headers.get === 'function'
    ? request.headers.get('content-length')
    : null;
  if (lenHeader !== null && lenHeader !== '') {
    const declaredLen = Number(lenHeader);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      const err = new Error('PAYLOAD_TOO_LARGE');
      err.status = 413;
      throw err;
    }
  }
  if (request && request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          const err = new Error('PAYLOAD_TOO_LARGE');
          err.status = 413;
          throw err;
        }
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    } finally {
      reader.releaseLock();
    }
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    const err = new Error('PAYLOAD_TOO_LARGE');
    err.status = 413;
    throw err;
  }
  return text;
}

function levelToBreakLevel(rarity, level) {
  if (rarity === '3') {
    if (level <= 40) return 0;
    if (level <= 45) return 1;
    if (level <= 50) return 2;
    if (level <= 55) return 3;
    return 4;
  }
  if (level <= 30) return 0;
  if (level <= 35) return 1;
  if (level <= 40) return 2;
  if (level <= 45) return 3;
  return 4;
}

function decodeCleanBase64(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return { ok: true, empty: true, raw: '' };
  if (!BASE64_CHARS_RE.test(clean) || clean.length % 4 !== 0) {
    return { ok: false, error: '无效的 Base64 字符串' };
  }
  try {
    const raw = atob(clean);
    if (btoa(raw).replace(/=+$/, '') !== clean.replace(/=+$/, '')) {
      return { ok: false, error: '无效的 Base64 编码' };
    }
    return { ok: true, empty: false, raw };
  } catch {
    return { ok: false, error: 'Base64 解码失败' };
  }
}

function validateAndCanonicalizeSupport(b64) {
  if (b64 !== undefined && b64 !== null && typeof b64 !== 'string') {
    return { ok: false, error: '支援卡字段必须为字符串' };
  }
  const dec = decodeCleanBase64(b64);
  if (!dec.ok) return { ok: false, error: dec.error };
  if (dec.empty) return { ok: true, count: 0, clean: '' };

  const tokens = dec.raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_SUPPORT_ITEMS) {
    return { ok: false, error: '支援卡条目数量无效' };
  }

  const parsed = [];
  for (const token of tokens) {
    const m = SUPPORT_ITEM_RE.exec(token);
    if (!m) {
      return { ok: false, error: '包含非法的支援卡条目' };
    }
    parsed.push({
      rarity: m[1],
      numRaw: m[2],
      numInt: Number(m[2]),
      rawVal: Number(m[3]),
    });
  }

  // 与 codec.js 保持完全一致的旧版等级码识别与折算规则，同时严格拦截 3-0-5 等非法突破值
  const isLevelMode =
    parsed.some((p) => p.rawVal >= 10) ||
    (parsed.every((p) => p.numRaw.length === 4) &&
      parsed.some((p) => p.rawVal >= 5 || p.numRaw.startsWith('0')));

  const byKey = new Map();
  for (const p of parsed) {
    let lvInt;
    if (isLevelMode) {
      const maxLv = p.rarity === '3' ? 60 : 50;
      if (p.rawVal < 0 || p.rawVal > maxLv) {
        return { ok: false, error: '支援卡等级超出范围' };
      }
      lvInt = levelToBreakLevel(p.rarity, p.rawVal);
    } else {
      if (p.rawVal < 0 || p.rawVal > 4) {
        return { ok: false, error: '包含非法的支援卡条目' };
      }
      lvInt = p.rawVal;
    }
    byKey.set(`${p.rarity}-${p.numInt}`, { rarity: p.rarity, numInt: p.numInt, lvInt });
  }

  const canonical = Array.from(byKey.values());
  canonical.sort((a, b) => Number(b.rarity) - Number(a.rarity) || b.numInt - a.numInt);
  const canonicalRaw = canonical.map((v) => `${v.rarity}-${v.numInt}-${v.lvInt}`).join(',');
  return { ok: true, count: canonical.length, clean: btoa(canonicalRaw) };
}

function validateAndCanonicalizeCidol(b64) {
  if (b64 !== undefined && b64 !== null && typeof b64 !== 'string') {
    return { ok: false, error: 'P卡字段必须为字符串' };
  }
  const dec = decodeCleanBase64(b64);
  if (!dec.ok) return { ok: false, error: dec.error };
  if (dec.empty) return { ok: true, count: 0, clean: '' };

  const tokens = dec.raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_CIDOL_ITEMS) {
    return { ok: false, error: 'P卡条目数量无效' };
  }

  const byKey = new Map();
  for (const token of tokens) {
    const m = CIDOL_ITEM_RE.exec(token);
    if (!m) {
      return { ok: false, error: '包含非法的 P 卡条目' };
    }
    const character = m[1].toLowerCase();
    const rarity = m[2];
    const number = m[3].padStart(3, '0');
    const key = `${character}-${rarity}-${number}`;
    byKey.set(key, { key, character, rarity, number });
  }
  const canonical = Array.from(byKey.values());
  canonical.sort(
    (a, b) =>
      a.character.localeCompare(b.character) ||
      Number(b.rarity) - Number(a.rarity) ||
      b.number.localeCompare(a.number)
  );
  const canonicalRaw = canonical.map((v) => v.key).join(',');
  return { ok: true, count: canonical.length, clean: btoa(canonicalRaw) };
}

async function computePayloadHashKey(boxClean, cidolClean) {
  const bytes = new TextEncoder().encode(JSON.stringify({ box: boxClean, cidol: cidolClean }));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest).subarray(0, 16);
  let hex = '';
  for (const b of view) {
    hex += b.toString(16).padStart(2, '0');
  }
  return `h:${hex}`;
}

function allocShortCode() {
  const arr = new Uint32Array(1);
  let val = UINT32_LIMIT;
  while (val >= UINT32_LIMIT) {
    crypto.getRandomValues(arr);
    val = arr[0];
  }
  const num = val % SHORT_CODE_SPACE;
  return 'g' + String(num).padStart(SHORT_CODE_DIGITS, '0');
}

export async function onRequestOptions(context) {
  const request = context && context.request;
  const env = context && context.env;
  const originCheck = resolveOriginCheck(request, env);
  if (!originCheck.allowed) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
      'Access-Control-Max-Age': '86400',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...originCheck.corsHeaders,
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const originCheck = resolveOriginCheck(request, env);
  if (!originCheck.allowed) {
    return jsonResponse({ error: 'FORBIDDEN_ORIGIN', message: '禁止跨站提交短码请求' }, 403);
  }
  const corsHeaders = originCheck.corsHeaders;

  if (!env || !env.BOX_BINDS) {
    return jsonResponse(
      {
        error: 'KV_NOT_CONFIGURED',
        message: '短码云端存储服务暂未启用，当前可先使用 Base64 长码导入/绑定',
      },
      503,
      corsHeaders
    );
  }

  const contentType = request && request.headers && typeof request.headers.get === 'function'
    ? request.headers.get('content-type') || ''
    : '';
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return jsonResponse(
      { error: 'UNSUPPORTED_MEDIA_TYPE', message: '请求 Content-Type 必须为 application/json' },
      415,
      corsHeaders
    );
  }

  const rl = await checkRateLimit(request, 'post', POST_RATE_LIMIT);
  if (!rl.allowed) {
    return jsonResponse(
      { error: 'RATE_LIMITED', message: '生成短码过于频繁，请稍后再试' },
      429,
      { ...corsHeaders, 'Retry-After': String(rl.retryAfter || RATE_WINDOW_SECONDS) }
    );
  }

  let bodyText = '';
  try {
    bodyText = await readBoundedText(request, MAX_PAYLOAD_BYTES);
  } catch (err) {
    if (err && err.status === 413) {
      return jsonResponse({ error: 'PAYLOAD_TOO_LARGE', message: '请求体积超出 64KB 限制' }, 413, corsHeaders);
    }
    return jsonResponse({ error: 'INVALID_BODY', message: '读取请求体失败' }, 400, corsHeaders);
  }

  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return jsonResponse({ error: 'INVALID_JSON', message: '请求体必须是合法 JSON' }, 400, corsHeaders);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ error: 'INVALID_JSON', message: '请求体必须是 JSON 对象' }, 400, corsHeaders);
  }

  const boxCheck = validateAndCanonicalizeSupport(body.box);
  if (!boxCheck.ok) {
    return jsonResponse({ error: 'INVALID_BOX', message: boxCheck.error }, 400, corsHeaders);
  }

  const cidolCheck = validateAndCanonicalizeCidol(body.cidol);
  if (!cidolCheck.ok) {
    return jsonResponse({ error: 'INVALID_CIDOL', message: cidolCheck.error }, 400, corsHeaders);
  }

  if (boxCheck.count === 0 && cidolCheck.count === 0) {
    return jsonResponse(
      { error: 'EMPTY_PAYLOAD', message: '支援卡与角色皮肤不能同时为空' },
      400,
      corsHeaders
    );
  }

  try {
    // 幂等去重：按规范化重编码后的内容哈希优先复用未过期的已有短码
    const hashKey = await computePayloadHashKey(boxCheck.clean, cidolCheck.clean);
    const existingCode = await env.BOX_BINDS.get(hashKey);
    if (existingCode) {
      const existingRaw = await env.BOX_BINDS.get(existingCode);
      if (existingRaw) {
        try {
          const existingRecord = JSON.parse(existingRaw);
          if (existingRecord && typeof existingRecord === 'object' && !Array.isArray(existingRecord)) {
            if (context && typeof context.waitUntil === 'function') {
              context.waitUntil(
                Promise.all([
                  env.BOX_BINDS.put(existingCode, existingRaw, { expirationTtl: BIND_TTL_SECONDS }),
                  env.BOX_BINDS.put(hashKey, existingCode, { expirationTtl: BIND_TTL_SECONDS }),
                ]).catch((err) => {
                  console.warn('[binds ttl-refresh]', err && err.message ? err.message : err);
                })
              );
            }
            return jsonResponse({ ...existingRecord, reused: true }, 200, corsHeaders);
          }
        } catch {
          // 已损坏的旧记录继续往下重新分配
        }
      }
    }

    let allocatedCode = '';
    for (let i = 0; i < MAX_ALLOC_ATTEMPTS; i += 1) {
      const candidate = allocShortCode();
      const existing = await env.BOX_BINDS.get(candidate);
      if (existing === null) {
        allocatedCode = candidate;
        break;
      }
    }

    if (!allocatedCode) {
      return jsonResponse(
        { error: 'ALLOC_FAILED', message: '短码分配碰撞重试超限，请稍后再试' },
        503,
        corsHeaders
      );
    }

    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const record = {
      v: 1,
      code: allocatedCode,
      box: boxCheck.clean,
      cidol: cidolCheck.clean,
      box_count: boxCheck.count,
      cidol_count: cidolCheck.count,
      created_at: nowIso,
    };

    await env.BOX_BINDS.put(allocatedCode, JSON.stringify(record), {
      expirationTtl: BIND_TTL_SECONDS,
    });
    try {
      await env.BOX_BINDS.put(hashKey, allocatedCode, {
        expirationTtl: BIND_TTL_SECONDS,
      });
    } catch (hashPutErr) {
      if (typeof env.BOX_BINDS.delete === 'function') {
        await env.BOX_BINDS.delete(allocatedCode).catch(() => {});
      }
      throw hashPutErr;
    }
    return jsonResponse(record, 201, corsHeaders);
  } catch {
    return jsonResponse(
      { error: 'STORAGE_UNAVAILABLE', message: '短码存储服务暂时不可用，请稍后重试' },
      503,
      corsHeaders
    );
  }
}
