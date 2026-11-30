import { CODE_PATTERN, MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './arena-snapshot.mjs';

const TTL = 180 * 24 * 3600;
const prefix = 'arena:snapshot:';
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function readRequest(request) {
  if (!request.body || Number(request.headers.get('Content-Length')) > MAX_SNAPSHOT_BYTES) throw new Error('结果过长或为空。');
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
        await reader.cancel();
        throw new Error('结果过长。');
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(text + decoder.decode());
}

async function rateLimited(request) {
  const cache = globalThis.caches?.default;
  const ip = request.headers.get('cf-connecting-ip');
  if (!cache || !ip) return false;
  try {
    const minute = Math.floor(Date.now() / 60000);
    const key = new Request('https://rate-limit.internal/arena/' + encodeURIComponent(ip) + '/' + minute);
    const match = await cache.match(key);
    const count = match ? (Number(await match.text()) || 0) : 0;
    if (count >= 8) return true;
    await cache.put(key, new Response(String(count + 1), { headers: { 'Cache-Control': 'public, max-age=65' } }));
    return false;
  } catch {
    return false;
  }
}

export async function postSnapshot({ request, env }) {
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin) return json({ error: '请从竞技场网页生成短码。' }, 403);
  if (!env.BOX_BINDS) return json({ error: '暂未配置短码存储。' }, 503);
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: '需要 JSON 数据。' }, 415);
  let snapshot;
  try {
    snapshot = normalizeSnapshot(await readRequest(request));
  } catch {
    return json({ error: '结果格式错误或过长。' }, 400);
  }
  if (!snapshot) return json({ error: '无效的模拟结果。' }, 400);
  try {
    if (await rateLimited(request)) return json({ error: '生成太频繁，请稍后再试。' }, 429);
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

export async function getSnapshot({ params, env }) {
  if (typeof params.code !== 'string' || !CODE_PATTERN.test(params.code)) return json({ error: '无效的竞技场短码。' }, 400);
  if (!env.BOX_BINDS) return json({ error: '暂未配置短码存储。' }, 503);
  try {
    const body = await env.BOX_BINDS.get(prefix + params.code);
    if (!body) return json({ error: '未找到短码，可能已过期。' }, 404);
    const snapshot = normalizeSnapshot(JSON.parse(body));
    if (!snapshot) return json({ error: '短码数据异常。' }, 500);
    return json(snapshot);
  } catch {
    return json({ error: '短码暂时无法读取，请重试。' }, 503);
  }
}
