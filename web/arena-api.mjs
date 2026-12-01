import { CODE_PATTERN, MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './arena-snapshot.mjs';

const TTL = 180 * 24 * 3600;
const RATE_WINDOW_SECONDS = 60;
const POST_LIMIT = 8;
const GET_LIMIT = 60;
const prefix = 'arena:snapshot:';
const json = (data, status = 200, extraHeaders = {}) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders,
    },
  });

async function readRequest(request) {
  const cl = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(cl) && cl > MAX_SNAPSHOT_BYTES) {
    const err = new Error('结果过长。');
    err.status = 413;
    throw err;
  }
  if (!request.body) {
    const err = new Error('请求体为空。');
    err.status = 400;
    throw err;
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SNAPSHOT_BYTES) {
        await reader.cancel().catch(() => {});
        const err = new Error('结果过长。');
        err.status = 413;
        throw err;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(text + decoder.decode());
}

async function checkRateLimit(request, scope, limit) {
  const cache = globalThis.caches?.default;
  const ip = request?.headers?.get?.('cf-connecting-ip')?.trim();
  if (!cache || !ip) return { limited: false, retryAfter: 0 };
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const minute = Math.floor(nowSec / RATE_WINDOW_SECONDS);
    const retryAfter = Math.max(1, RATE_WINDOW_SECONDS - (nowSec % RATE_WINDOW_SECONDS));
    const key = new Request(`https://rate-limit.internal/arena/${scope}/${encodeURIComponent(ip)}/${minute}`);
    const match = await cache.match(key);
    const count = match ? (Number(await match.text()) || 0) : 0;
    if (count >= limit) return { limited: true, retryAfter };
    await cache.put(key, new Response(String(count + 1), { headers: { 'Cache-Control': 'public, max-age=65' } }));
    return { limited: false, retryAfter: 0 };
  } catch {
    return { limited: false, retryAfter: 0 };
  }
}

export async function postSnapshot({ request, env }) {
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin) return json({ error: '请从竞技场网页生成短码。' }, 403);
  if (!env?.BOX_BINDS) return json({ error: '暂未配置短码存储。' }, 503);
  const mediaType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') return json({ error: '需要 JSON 数据。' }, 415);

  const rl = await checkRateLimit(request, 'post', POST_LIMIT);
  if (rl.limited) {
    return json({ error: '生成太频繁，请稍后再试。' }, 429, { 'Retry-After': String(rl.retryAfter || 60) });
  }

  let snapshot;
  try {
    snapshot = normalizeSnapshot(await readRequest(request));
  } catch (err) {
    if (err && err.status === 413) return json({ error: '结果体积超出限制。' }, 413);
    return json({ error: '结果格式错误。' }, 400);
  }
  if (!snapshot) return json({ error: '无效的模拟结果。' }, 400);
  try {
    const body = JSON.stringify(snapshot);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
    const code = 'a' + Array.from(hash.subarray(0, 5), byte => byte.toString(16).padStart(2, '0')).join('');
    const key = prefix + code;
    const existing = await env.BOX_BINDS.get(key);
    if (existing && existing !== body) return json({ error: '短码冲突，请重新模拟。' }, 409);
    if (!existing) await env.BOX_BINDS.put(key, body, { expirationTtl: TTL });
    return json({ code }, existing ? 200 : 201);
  } catch {
    return json({ error: '短码暂时无法保存，请重试。' }, 503);
  }
}

export async function getSnapshot({ request, params, env }) {
  if (typeof params?.code !== 'string' || !CODE_PATTERN.test(params.code)) return json({ error: '无效的竞技场短码。' }, 400);
  if (!env?.BOX_BINDS) return json({ error: '暂未配置短码存储。' }, 503);
  if (request) {
    const rl = await checkRateLimit(request, 'get', GET_LIMIT);
    if (rl.limited) {
      return json({ error: '查询过于频繁，请稍后再试。' }, 429, { 'Retry-After': String(rl.retryAfter || 60) });
    }
  }
  let body;
  try {
    body = await env.BOX_BINDS.get(prefix + params.code);
  } catch {
    return json({ error: '短码暂时无法读取，请重试。' }, 503);
  }
  if (!body) return json({ error: '未找到短码，可能已过期。' }, 404);
  let snapshot;
  try {
    snapshot = normalizeSnapshot(JSON.parse(body));
  } catch {
    return json({ error: '短码数据异常。' }, 500);
  }
  if (!snapshot) return json({ error: '短码数据异常。' }, 500);
  return json(snapshot, 200, { 'Cache-Control': 'public, max-age=3600' });
}
