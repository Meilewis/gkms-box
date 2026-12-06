import { el, escapeHtml, fetchJsonSafe, state } from './core.js?v=20261206-v13';
import { bindGlobalEvents } from './events.js?v=20261206-v13';
import { renderAll } from './panels.js?v=20261206-v13';
import { loadLocalState } from './storage.js?v=20261206-v13';

async function init() {
  bindGlobalEvents();
  try {
    const [meta, characters, support, cidol, manifest] = await Promise.all([
      fetchJsonSafe('./data/meta.json', null),
      fetchJsonSafe('./data/characters.json'),
      fetchJsonSafe('./data/support.json'),
      fetchJsonSafe('./data/cidol.json'),
      fetchJsonSafe('./data/asset-manifest.json', { cards: [], cidol: {} }),
    ]);

    state.meta = meta;
    state.characters = characters || {};
    state.supportCatalog = support || [];
    state.cidolCatalog = cidol || [];
    state.manifest = manifest || { cards: [], cidol: {} };
    state.manifestCardSet = new Set(state.manifest.cards || []);

    state.supportByKey = {};
    state.supportCatalog.forEach((c) => {
      state.supportByKey[c.key] = c;
    });
    state.cidolByKey = {};
    state.cidolCatalog.forEach((s) => {
      state.cidolByKey[s.key] = s;
    });

    if (meta && meta.counts) {
      const genDate = meta.generatedAt ? meta.generatedAt.slice(0, 10) : '';
      el('metaSummary').textContent = `收录 S卡 ${meta.counts.support} / P卡 ${meta.counts.cidol}（更新于 ${genDate}）`;
    }

    loadLocalState();
    state.catalogReady = true;
    renderAll();
  } catch (err) {
    el('metaSummary').textContent = '目录加载失败';
    el('cardGrid').innerHTML = `<div class="empty-state">加载卡池数据失败：${escapeHtml(
      err && err.message ? err.message : String(err)
    )}<br>请勿用 file:// 直接双击打开，请通过 HTTP 服务器访问（如 python -m http.server 或 Cloudflare Pages）。</div>`;
  }
}

init();
