/**
 * Cloudflare Pages Functions: GET /api/binds/:code
 * 按 9 位短码 (g########) 读取存入 KV 的玩家 BOX 数据。
 */

const SHORT_CODE_RE = /^g\d{8}$/i;
const GET_RATE_LIMIT = 30; // 每 IP 每分钟 30 次
const RATE_WINDOW_SECONDS = 60;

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
    return { allowed: true, corsHeaders: {} };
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
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
      'Access-Control-Max-Age': '86400',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...originCheck.corsHeaders,
    },
  });
}

export async function onRequestGet(context) {
  const { request, params, env } = context;

  const originCheck = resolveOriginCheck(request, env);
  if (!originCheck.allowed) {
    return jsonResponse({ error: 'FORBIDDEN_ORIGIN', message: '禁止跨站查询短码' }, 403);
  }
  const corsHeaders = originCheck.corsHeaders;

  if (!env || !env.BOX_BINDS) {
    return jsonResponse(
      { error: 'KV_NOT_CONFIGURED', message: '短码云端存储服务暂未启用' },
      503,
      corsHeaders
    );
  }

  const rl = await checkRateLimit(request, 'get', GET_RATE_LIMIT);
  if (!rl.allowed) {
    return jsonResponse(
      { error: 'RATE_LIMITED', message: '查询短码过于频繁，请稍后再试' },
      429,
      { ...corsHeaders, 'Retry-After': String(rl.retryAfter || RATE_WINDOW_SECONDS) }
    );
  }

  const rawCode = String((params && params.code) || '').trim();
  if (!SHORT_CODE_RE.test(rawCode)) {
    return jsonResponse(
      { error: 'INVALID_CODE', message: '短码格式不正确，应为 g 加 8 位数字' },
      400,
      corsHeaders
    );
  }

  const code = rawCode.toLowerCase();
  let value;
  try {
    value = await env.BOX_BINDS.get(code);
  } catch {
    return jsonResponse(
      { error: 'STORAGE_UNAVAILABLE', message: '短码存储服务暂时不可用，请稍后重试' },
      503,
      corsHeaders
    );
  }
  if (value === null) {
    return jsonResponse(
      { error: 'NOT_FOUND', message: `未找到短码 ${code} 对应的 BOX 数据` },
      404,
      corsHeaders
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    return jsonResponse({ error: 'CORRUPT_RECORD', message: '存储记录损坏' }, 500, corsHeaders);
  }

  return jsonResponse(parsed, 200, {
    ...corsHeaders,
    Vary: 'Origin',
    'Cache-Control': 'public, max-age=300',
  });
}
