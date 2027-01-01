'use strict';

const fs = require('fs');
const path = require('path');

const MAX_JPEG_BYTES = 2850000;
const SLANG_MAX_JPEG_BYTES = 6 * 1024 * 1024;
const SLANG_HARD_LIMIT_BYTES = 12 * 1024 * 1024;
const SLANG_CANVAS_WIDTH = 1856;
const SLANG_TIMEOUT_MS = 60000;
const RENDER_TIMEOUT_MS = 50000;
const ASSET_WAIT_MS = 10000;
const PAGE_CLOSE_WAIT_MS = 5000;
const MAX_SCALE = 1.5;
const MIN_SCALE = 0.5;
const MAX_OUTPUT_HEIGHT_PX = 15000;
const DATA_URL_CACHE_MAX_CHARS = 48 * 1024 * 1024;
const HIF_CANVAS_WIDTH = 1280;

let renderQueue = Promise.resolve();
let pendingRenderCount = 0;

/**
 * 串行渲染队列：前一个任务失败不影响后续任务；计数包含正在执行与排队中的任务
 */
function withRenderLock(fn) {
  pendingRenderCount += 1;
  const run = async () => {
    try {
      return await fn();
    } finally {
      pendingRenderCount -= 1;
    }
  };
  const task = renderQueue.then(run, run);
  renderQueue = task.catch(() => {});
  return task;
}

function getPendingRenderCount() {
  return pendingRenderCount;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 卡图 dataURL 缓存（按路径 + mtime + size 失效，超出总量时按最久未使用淘汰）
const dataUrlCache = new Map();
let dataUrlCacheChars = 0;

function fileToDataUrl(filePath) {
  if (!filePath) return '';
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (_) {
    return '';
  }
  if (!stat.isFile()) return '';

  const cached = dataUrlCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    dataUrlCache.delete(filePath);
    dataUrlCache.set(filePath, cached);
    return cached.dataUrl;
  }
  if (cached) {
    dataUrlCache.delete(filePath);
    dataUrlCacheChars -= cached.dataUrl.length;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.webp'
      ? 'image/webp'
      : ext === '.png'
        ? 'image/png'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : 'application/octet-stream';
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch (_) {
    return '';
  }
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;

  dataUrlCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, dataUrl });
  dataUrlCacheChars += dataUrl.length;
  while (dataUrlCacheChars > DATA_URL_CACHE_MAX_CHARS && dataUrlCache.size > 1) {
    const oldestKey = dataUrlCache.keys().next().value;
    const oldest = dataUrlCache.get(oldestKey);
    dataUrlCache.delete(oldestKey);
    dataUrlCacheChars -= oldest.dataUrl.length;
  }
  return dataUrl;
}

function clearDataUrlCache() {
  dataUrlCache.clear();
  dataUrlCacheChars = 0;
}

function getDataUrlCacheSize() {
  return dataUrlCache.size;
}

function resolveSupportImageDataUrl(dataDir, card) {
  if (!dataDir || !card) return '';
  const p = path.join(dataDir, 'assets', 'cards', `s_card-${card.rarity}-${card.number}.webp`);
  return fileToDataUrl(p);
}

function resolvePouchImageDataUrl(dataDir, pouchKind, idolPlan) {
  const kind = pouchKind === 'furball' ? 'furball' : 'robot';
  const planKey =
    idolPlan === 'Sense' || idolPlan === 'Logic' || idolPlan === 'Anomaly' ? idolPlan : 'Sense';
  const fileName = `pouch_${kind}_${planKey}.webp`;
  if (dataDir) {
    const extUrl = fileToDataUrl(path.join(dataDir, 'assets', 'pouches', fileName));
    if (extUrl) return extUrl;
  }
  const pluginUrl = fileToDataUrl(path.join(__dirname, 'assets', 'pouches', fileName));
  if (pluginUrl) return pluginUrl;
  return fileToDataUrl(path.join(__dirname, '..', 'web', 'public', 'assets', 'pouches', fileName));
}

const SCHEDULE_ICON_FILES = Object.assign(Object.create(null), {
  vo_white: 'vo_white.webp',
  da_white: 'da_white.webp',
  vi_white: 'vi_white.webp',
  sp_badge: 'sp_badge.webp',
  biz_vo: 'biz_vo.webp',
  biz_da: 'biz_da.webp',
  biz_vi: 'biz_vi.webp',
  aud_hif_white: 'aud_hif_white.webp',
  present_orange: 'present_orange.webp',
  consult_mint: 'consult_mint.webp',
  outing_teal: 'outing_teal.webp',
  custom_purple: 'custom_purple.webp',
  refresh_sky: 'refresh_sky.webp',
});

function resolveScheduleIconDataUrl(dataDir, iconKey) {
  const key = String(iconKey || '');
  const fileName = SCHEDULE_ICON_FILES[key];
  if (typeof fileName !== 'string' || !fileName) return '';
  if (dataDir) {
    const extUrl = fileToDataUrl(path.join(dataDir, 'assets', 'schedule', fileName));
    if (extUrl) return extUrl;
  }
  const pluginUrl = fileToDataUrl(path.join(__dirname, 'assets', 'schedule', fileName));
  if (pluginUrl) return pluginUrl;
  return fileToDataUrl(path.join(__dirname, '..', 'web', 'public', 'assets', 'schedule', fileName));
}

function resolveCidolImageDataUrl(dataDir, skin) {
  if (!dataDir || !skin) return '';
  const dir = path.join(dataDir, 'assets', 'cidol');
  for (const variant of ['1', '0']) {
    const url = fileToDataUrl(path.join(dir, `cidol-${skin.key}_${variant}.webp`));
    if (url) return url;
  }
  return '';
}

function buildRenderHtml({
  mode,
  ownerLabel,
  summary,
  supportItems,
  cidolItems,
  characters,
  dataDir,
  characterFilterName,
}) {
  const totalShown = supportItems.length + cidolItems.length;
  const compact = totalShown > 160;
  const sCols = compact ? 5 : 4;
  const cCols = compact ? 7 : 6;
  const nowStr = new Date().toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const modeTitle =
    mode === 'support'
      ? '支援卡 BOX 总览'
      : mode === 'cidol'
        ? characterFilterName
          ? `${characterFilterName} · 角色卡汇总`
          : '角色与皮肤 BOX 总览'
        : '学园偶像大师 全图鉴 BOX';

  const attrBadge = (attr) => {
    const map = Object.assign(Object.create(null), {
      vo: ['VO', '#ef4444', '#ffffff'],
      da: ['DA', '#3b82f6', '#ffffff'],
      vi: ['VI', '#eab308', '#1c1917'],
      as: ['AS', '#10b981', '#052e16'],
    });
    const [text, bg, fg] = map[attr] || ['?', '#64748b', '#fff'];
    return `<span class="badge-attr" style="background:${bg};color:${fg}">${text}</span>`;
  };

  const rarityBadge = (rarity) => {
    if (rarity === '3') return '<span class="badge-rarity r-3">SSR</span>';
    if (rarity === '2') return '<span class="badge-rarity r-2">SR</span>';
    return '<span class="badge-rarity r-1">R</span>';
  };

  const renderSupportCardsHtml = () => {
    if (!supportItems.length) return '';
    const cardsHtml = supportItems
      .map(({ card, breakLevel }) => {
        const baseLv = card.rarity === '3' ? 40 : 30;
        const lvText = `LV.${baseLv + breakLevel * 5}`;
        const isMax = breakLevel === 4;
        const imgUrl = resolveSupportImageDataUrl(dataDir, card);
        const media = imgUrl
          ? `<img class="card-img" src="${imgUrl}" alt="">`
          : `<div class="fallback-art plan-${escapeHtml(card.plan)}">
               <div class="fallback-title">${escapeHtml(card.name)}</div>
               <div class="fallback-sub">${escapeHtml(card.plan)} · #${escapeHtml(card.number)}</div>
             </div>`;
        return `
          <div class="s-card ${isMax ? 'is-max' : ''}">
            ${media}
            <div class="top-badges">
              ${rarityBadge(card.rarity)}
              ${attrBadge(card.attr)}
            </div>
            <div class="s-bottom">
              <span class="s-lv ${isMax ? 'max' : ''}">${lvText}</span>
              <span class="s-name">${escapeHtml(card.name)}</span>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="section">
        <div class="section-head">
          <span class="section-dot dot-cyan"></span>
          <span>支援卡 S卡（展示 ${supportItems.length} 张 · 满破 ${summary.support.maxBreakTotal} 张）</span>
        </div>
        <div class="s-grid" style="grid-template-columns:repeat(${sCols},minmax(0,1fr))">
          ${cardsHtml}
        </div>
      </section>
    `;
  };

  const renderCidolCardsHtml = () => {
    if (!cidolItems.length) return '';
    const cardsHtml = cidolItems
      .map((skin) => {
        const charName =
          (characters && Object.prototype.hasOwnProperty.call(characters, skin.character) && characters[skin.character]) ||
          String(skin.character || '').toUpperCase();
        const imgUrl = resolveCidolImageDataUrl(dataDir, skin);
        const media = imgUrl
          ? `<img class="card-img" src="${imgUrl}" alt="">`
          : `<div class="fallback-art plan-${escapeHtml(skin.plan)}">
               <div class="fallback-title">${escapeHtml(skin.name)}</div>
               <div class="fallback-sub">${escapeHtml(skin.plan)}</div>
             </div>`;
        return `
          <div class="c-card">
            <div class="c-media">
              ${media}
              <div class="top-badges">${rarityBadge(skin.rarity)}</div>
            </div>
            <div class="c-footer">
              <div class="c-row">
                <span class="c-char">${escapeHtml(charName)}</span>
                <span class="c-plan p-${escapeHtml(skin.plan)}">${escapeHtml(skin.plan)}</span>
              </div>
              <div class="c-name">${escapeHtml(skin.name)}</div>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="section">
        <div class="section-head">
          <span class="section-dot dot-purple"></span>
          <span>角色与皮肤 P卡（展示 ${cidolItems.length} 项）</span>
        </div>
        <div class="c-grid" style="grid-template-columns:repeat(${cCols},minmax(0,1fr))">
          ${cardsHtml}
        </div>
      </section>
    `;
  };

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1400px;
    background: #070b14;
    color: #f8fafc;
    font-family: "Noto Sans CJK SC", "Noto Sans CJK JP", "WenQuanYi Micro Hei", sans-serif;
  }
  #canvas-root {
    width: 1400px;
    padding: 26px 28px 20px;
    background: radial-gradient(circle at 10% 0%, rgba(56, 189, 248, 0.14), transparent 38%),
      radial-gradient(circle at 90% 5%, rgba(192, 132, 252, 0.14), transparent 40%),
      #070b14;
  }
  .header-card {
    background: linear-gradient(135deg, #111c3a 0%, #191438 100%);
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 18px;
    padding: 20px 24px;
    margin-bottom: 20px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 20px;
  }
  .h-badge {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.14em;
    color: #38bdf8;
    margin-bottom: 6px;
  }
  .h-title {
    font-size: 28px;
    font-weight: 900;
    color: #ffffff;
    line-height: 1.2;
  }
  .h-owner {
    margin-top: 6px;
    font-size: 14px;
    color: #cbd5e1;
  }
  .h-stats {
    display: flex;
    gap: 12px;
    flex-shrink: 0;
  }
  .stat-box {
    background: rgba(2, 6, 23, 0.65);
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 12px;
    padding: 10px 14px;
    min-width: 155px;
  }
  .stat-k { font-size: 11px; color: #94a3b8; font-weight: 700; }
  .stat-v { font-size: 22px; font-weight: 900; color: #38bdf8; margin-top: 2px; }
  .stat-s { font-size: 11px; color: #cbd5e1; margin-top: 2px; }

  .section { margin-bottom: 22px; }
  .section-head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 16px;
    font-weight: 900;
    color: #e2e8f0;
    margin-bottom: 12px;
  }
  .section-dot { width: 8px; height: 18px; border-radius: 99px; display: inline-block; }
  .dot-cyan { background: linear-gradient(180deg, #22d3ee, #3b82f6); }
  .dot-purple { background: linear-gradient(180deg, #e879f9, #6366f1); }

  .s-grid, .c-grid { display: grid; gap: ${compact ? '10px' : '12px'}; }

  .s-card {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 12px;
    overflow: hidden;
    border: 2px solid rgba(56, 189, 248, 0.55);
    background: #0f172a;
  }
  .s-card.is-max {
    border-color: #fbbf24;
    box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.45);
  }
  .card-img { width: 100%; height: 100%; object-fit: cover; display: block; }

  .fallback-art {
    width: 100%;
    height: 100%;
    padding: 14px 12px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    text-align: center;
  }
  .plan-Sense { background: linear-gradient(135deg, #2f1223 0%, #14172c 100%); }
  .plan-Logic { background: linear-gradient(135deg, #0d2842 0%, #111b33 100%); }
  .plan-Anomaly { background: linear-gradient(135deg, #291342 0%, #171433 100%); }
  .plan-Common { background: linear-gradient(135deg, #0c2e28 0%, #121c31 100%); }

  .fallback-title {
    font-size: ${compact ? '13px' : '15px'};
    font-weight: 800;
    color: #f8fafc;
    line-height: 1.3;
    word-break: break-word;
  }
  .fallback-sub {
    margin-top: 4px;
    font-size: 11px;
    color: #94a3b8;
    font-weight: 700;
  }

  .top-badges {
    position: absolute;
    top: 7px;
    left: 8px;
    right: 8px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .badge-rarity {
    font-size: 10px;
    font-weight: 900;
    padding: 2px 7px;
    border-radius: 6px;
  }
  .r-3 { background: linear-gradient(135deg, #22d3ee, #6366f1, #ec4899); color: #fff; }
  .r-2 { background: #eab308; color: #271502; }
  .r-1 { background: #cbd5e1; color: #0f172a; }
  .badge-attr {
    font-size: 10px;
    font-weight: 900;
    padding: 2px 7px;
    border-radius: 6px;
  }

  .s-bottom {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 18px 10px 7px;
    background: linear-gradient(to top, rgba(2, 6, 23, 0.94), transparent);
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 6px;
  }
  .s-lv {
    font-size: ${compact ? '16px' : '20px'};
    font-weight: 900;
    font-style: italic;
    color: #ffffff;
    line-height: 1;
  }
  .s-lv.max { color: #fde047; }
  .s-name {
    font-size: 11px;
    color: #cbd5e1;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 64%;
  }

  .c-card {
    border-radius: 12px;
    overflow: hidden;
    border: 2px solid rgba(34, 211, 238, 0.6);
    background: #0b1120;
  }
  .c-media {
    position: relative;
    aspect-ratio: 3 / 4;
    background: #0f172a;
  }
  .c-footer { padding: 7px 9px; background: #090e1c; }
  .c-row { display: flex; justify-content: space-between; align-items: center; gap: 4px; }
  .c-char { font-size: 11px; font-weight: 800; color: #e2e8f0; }
  .c-plan { font-size: 9px; font-weight: 800; padding: 1px 5px; border-radius: 4px; }
  .p-Sense { background: rgba(251, 113, 133, 0.22); color: #fda4af; }
  .p-Logic { background: rgba(56, 189, 248, 0.22); color: #7dd3fc; }
  .p-Anomaly { background: rgba(192, 132, 252, 0.22); color: #d8b4fe; }
  .p-Common { background: rgba(52, 211, 153, 0.22); color: #6ee7b7; }
  .c-name {
    margin-top: 2px;
    font-size: 11px;
    font-weight: 800;
    color: #a5b4fc;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .footer {
    text-align: center;
    font-size: 11px;
    color: #64748b;
    padding-top: 8px;
    border-top: 1px solid rgba(148, 163, 184, 0.14);
  }
</style>
</head>
<body>
  <div id="canvas-root">
    <header class="header-card">
      <div>
        <div class="h-badge">GAKUEN IDOLMASTER · BOX CARD SUMMARY</div>
        <div class="h-title">${escapeHtml(modeTitle)}</div>
        <div class="h-owner">制作人：<strong>${escapeHtml(ownerLabel)}</strong> · 生成时间：${escapeHtml(nowStr)}</div>
      </div>
      <div class="h-stats">
        <div class="stat-box">
          <div class="stat-k">支援卡持有</div>
          <div class="stat-v">${summary.support.owned}/${summary.support.total}</div>
          <div class="stat-s">SSR ${summary.support.ssrOwned} · 满破 ${summary.support.maxBreakTotal}</div>
        </div>
        <div class="stat-box">
          <div class="stat-k">角色与皮肤</div>
          <div class="stat-v">${summary.cidol.owned}/${summary.cidol.total}</div>
          <div class="stat-s">SSR ${summary.cidol.ssrOwned} · 收集率 ${summary.cidol.percent}%</div>
        </div>
      </div>
    </header>

    ${mode === 'cidol' ? '' : renderSupportCardsHtml()}
    ${mode === 'support' ? '' : renderCidolCardsHtml()}

    <footer class="footer">
      数据同步自 vertesan/gakumasu-diff · 非官方同好交流工具 · © Bandai Namco Entertainment Inc.
    </footer>
  </div>
</body>
</html>`;
}

function formatShortRatio(slotAttrs, slotCounts) {
  const attrShort = Object.assign(Object.create(null), { 1: '红', 2: '蓝', 3: '黄' });
  const parts = [];
  for (let i = 0; i < 3; i += 1) {
    if (slotCounts[i] > 0) parts.push(`${slotCounts[i]}${attrShort[slotAttrs[i]] || ''}`);
  }
  return parts.join(' + ');
}

function getHifCardDisplayNames(card) {
  let alias = String((card && card.alias) || '').trim();
  let jp = String((card && card.jpName) || '').trim();
  const rawName = String((card && card.rawName) || '').trim();
  if (!alias && rawName) {
    const m = /[（(]([^（）()]+)[）)]\s*$/.exec(rawName);
    if (m) {
      alias = m[1].trim();
      if (!jp) jp = rawName.slice(0, m.index).trim();
    }
  }
  const supKey = String((card && card.supportKey) || '').trim();
  if (!alias) alias = jp || rawName || supKey;
  if (!jp || jp === alias) jp = supKey ? `#${supKey}` : '';
  return { primary: alias, secondary: jp };
}

function getHifCardDrinkBonus(card, res) {
  if (!card) return 0;
  if (typeof card.drinkBonus === 'number' && Number.isFinite(card.drinkBonus) && card.drinkBonus > 0) {
    return card.drinkBonus;
  }
  if (!res) return 0;
  if (Array.isArray(res.drinkBreakdown) && card.supportKey) {
    const hit = res.drinkBreakdown.find((d) => d && d.supportKey === card.supportKey && d.drinks > 0);
    if (hit) return hit.drinks;
  }
  if (card.isMiniDrink && res.miniDrinkActive && res.miniDrinks > 0) return res.miniDrinks;
  if (card.isTrifoldDrink && res.trifoldDrinkActive && res.trifoldDrinks > 0) return res.trifoldDrinks;
  if (card.isBigDrink && res.bigDrinkActive && res.bigDrinks > 0) return res.bigDrinks;
  return 0;
}

function renderHifBoltSvg(size = 10, color = '#FFFFFF') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="${color}" style="display:block;flex-shrink:0"><path d="M9.6 1L3 9.2h4.4L6.4 15 13 6.8H8.6L9.6 1z"/></svg>`;
}

function renderHifDiamondsSvg(lb, { filledColor = '#F59E0B', emptyColor = '#334155', size = 12, borrow = false } = {}) {
  const fill = borrow ? '#F472B6' : filledColor;
  const safeLb = Math.max(0, Math.min(4, Number(lb) || 0));
  let out = '';
  for (let i = 0; i < 4; i += 1) {
    const active = i < safeLb;
    out += `<svg width="${size}" height="${size}" viewBox="0 0 16 16" style="display:block;flex-shrink:0"><path d="M8 1 L10.3 5.7 L15 8 L10.3 10.3 L8 15 L5.7 10.3 L1 8 L5.7 5.7 Z" fill="${active ? fill : 'none'}" stroke="${active ? fill : emptyColor}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  }
  return `<span class="s-diamonds">${out}</span>`;
}

function buildHifTimeline26(result) {
  const sa = Array.isArray(result.slotAttrs) && result.slotAttrs.length === 3 ? result.slotAttrs : [1, 2, 3];
  const sp = Array.isArray(result.spSeq) && result.spSeq.length === 8 ? result.spSeq : [1, 1, 1, 1, 1, 1, 1, 1];
  const defaultSecMap = [2, 1, 2];
  const spSub =
    Array.isArray(result.spSubSeq) && result.spSubSeq.length === 8
      ? result.spSubSeq
      : sp.map((p) => defaultSecMap[(p || 1) - 1] || 2);
  const ex = Array.isArray(result.examTargets) && result.examTargets.length === 3 ? result.examTargets : [0, 0, 0];
  const bz = Array.isArray(result.bizChoices) && result.bizChoices.length === 6 ? result.bizChoices : [0, 0, 0, 0, 0, 0];

  const freeByDay = {
    '1日': '支给',
    '5日': result.actCounts && result.actCounts.outing > 0 ? '外出' : '相谈',
    '8日': '支给',
    '12日': '相谈',
    '14日': '支给',
    '16日': '支给',
    '19日': '相谈',
    '本3': '支给',
    '本6': '相谈',
  };
  const pathExample = String((result.actCounts && result.actCounts.pathExample) || '').trim();
  if (pathExample) {
    for (const seg of pathExample.split('/')) {
      const m = /^(本战\d+日|\d+日)(支给|外出|相谈|特别指导|特指|休息)$/.exec(seg.trim());
      if (!m) continue;
      const key = m[1].startsWith('本战') ? `本${m[1].slice(2, -1)}` : m[1];
      if (Object.prototype.hasOwnProperty.call(freeByDay, key)) {
        freeByDay[key] = m[2] === '特别指导' ? '特指' : m[2];
      }
    }
  }

  return [
    { day: '1日', kind: 'free', label: freeByDay['1日'] },
    { day: '2日', kind: 'sp', attr: sa[sp[0] - 1] || sa[0], subAttr: sa[spSub[0] - 1] || sa[1] },
    { day: '3日', kind: 'biz', attr: sa[bz[0]] || sa[0] },
    { day: '4日', kind: 'sp', attr: sa[sp[1] - 1] || sa[0], subAttr: sa[spSub[1] - 1] || sa[1] },
    { day: '5日', kind: 'free', label: freeByDay['5日'] },
    { day: '6日', kind: 'biz', attr: sa[bz[1]] || sa[0] },
    { day: '一测', kind: 'exam', attr: sa[ex[0]] || sa[0] },
    { day: '8日', kind: 'free', label: freeByDay['8日'] },
    { day: '9日', kind: 'sp', attr: sa[sp[2] - 1] || sa[0], subAttr: sa[spSub[2] - 1] || sa[1] },
    { day: '10日', kind: 'biz', attr: sa[bz[2]] || sa[0] },
    { day: '11日', kind: 'sp', attr: sa[sp[3] - 1] || sa[0], subAttr: sa[spSub[3] - 1] || sa[1] },
    { day: '12日', kind: 'free', label: freeByDay['12日'] },
    { day: '二测', kind: 'exam', attr: sa[ex[1]] || sa[0] },

    { day: '14日', kind: 'free', label: freeByDay['14日'] },
    { day: '15日', kind: 'sp', attr: sa[sp[4] - 1] || sa[0], subAttr: sa[spSub[4] - 1] || sa[1] },
    { day: '16日', kind: 'free', label: freeByDay['16日'] },
    { day: '17日', kind: 'biz', attr: sa[bz[3]] || sa[0] },
    { day: '18日', kind: 'sp', attr: sa[sp[5] - 1] || sa[0], subAttr: sa[spSub[5] - 1] || sa[1] },
    { day: '19日', kind: 'free', label: freeByDay['19日'] },
    { day: '三测', kind: 'exam', attr: sa[ex[2]] || sa[0] },
    { day: '本1', kind: 'biz', attr: sa[bz[4]] || sa[0] },
    { day: '本2', kind: 'sp', attr: sa[sp[6] - 1] || sa[0], subAttr: sa[spSub[6] - 1] || sa[1] },
    { day: '本3', kind: 'free', label: freeByDay['本3'] },
    { day: '本4', kind: 'biz', attr: sa[bz[5]] || sa[0] },
    { day: '本5', kind: 'sp', attr: sa[sp[7] - 1] || sa[0], subAttr: sa[spSub[7] - 1] || sa[1] },
    { day: '本6', kind: 'free', label: freeByDay['本6'] },
  ];
}

function buildHifDeckHtml({ ownerLabel, idol, characters, result, dataDir }) {
  const nowStr = new Date().toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const charName =
    (characters && Object.prototype.hasOwnProperty.call(characters, idol.character) && characters[idol.character]) ||
    String(idol.character || '').toUpperCase();
  const planZhMap = Object.assign(Object.create(null), { Sense: '感性', Logic: '理性', Anomaly: '非凡' });
  const planZh = planZhMap[idol.plan] || idol.plan || '';
  const idolImgUrl = resolveCidolImageDataUrl(dataDir, idol);
  const idolMediaHtml = idolImgUrl
    ? `<img src="${idolImgUrl}" alt="">`
    : `<div class="sb-pic-fallback plan-${escapeHtml(idol.plan || 'Common')}">${escapeHtml(charName)}</div>`;

  const attrDark = Object.assign(Object.create(null), {
    1: { code: 'Vo', cn: '红', name: '红 · Vo', main: '#FB7185', solid: '#F43F5E', soft: 'rgba(244,63,94,0.17)', ink: '#FFE4E6', badgeBg: '#E11D48', badgeFg: '#FFFFFF' },
    2: { code: 'Da', cn: '蓝', name: '蓝 · Da', main: '#60A5FA', solid: '#3B82F6', soft: 'rgba(59,130,246,0.17)', ink: '#DBEAFE', badgeBg: '#2563EB', badgeFg: '#FFFFFF' },
    3: { code: 'Vi', cn: '黄', name: '黄 · Vi', main: '#FBBF24', solid: '#EAB308', soft: 'rgba(234,179,8,0.17)', ink: '#FEF3C7', badgeBg: '#FACC15', badgeFg: '#0F172A' },
  });
  const slotLabels = ['一属', '二属', '三属'];

  const orderedCards = [
    ...result.cards.filter((item) => !item || !item.borrowed),
    ...result.cards.filter((item) => item && item.borrowed),
  ];
  const borrowedCard = orderedCards.find((item) => item && item.borrowed);
  const borrowedNameText = borrowedCard ? getHifCardDisplayNames(borrowedCard).primary : '无（全自持）';
  const spCountTotal = orderedCards.filter((item) => item && item.isSp).length;

  const cardsHtml = orderedCards
    .map((item, idx) => {
      const keyParts = String(item.supportKey || '').split('-');
      const fallbackCard = {
        rarity: keyParts[0] || '3',
        number: keyParts[1] || '0000',
        name: item.rawName,
        plan: idol.plan,
      };
      const supCard = item.supportCard || fallbackCard;
      const rarity = String(supCard.rarity || fallbackCard.rarity || '3');
      const baseLv = rarity === '3' ? 40 : 30;
      const am = attrDark[item.attr] || attrDark[1];
      const names = getHifCardDisplayNames(item);
      const isBor = Boolean(item.borrowed);
      const isSp = Boolean(item.isSp);
      const drinkPlus = getHifCardDrinkBonus(item, result);
      const imgUrl = resolveSupportImageDataUrl(dataDir, supCard);
      const mediaHtml = imgUrl
        ? `<img src="${imgUrl}" alt="">`
        : `<div class="fallback-art plan-${escapeHtml(supCard.plan || 'Common')}">
             <div class="fallback-title">${escapeHtml(names.primary)}</div>
             <div class="fallback-sub">${escapeHtml(names.secondary || `#${supCard.number}`)}</div>
           </div>`;
      const lvLabel = isBor ? '借·4破' : `${item.lb}破 Lv.${baseLv + item.lb * 5}`;
      const gainStr = item.pct > 0 ? `+${item.flat} / +${item.pct}%` : `+${item.flat}`;

      return `
        <article class="s-card ${isBor ? 'is-friend' : ''}">
          <div class="s-head">
            <span class="s-idx">${isBor ? 'FRIEND 借卡' : `自持 #${idx + 1}`}</span>
            <span class="s-tags">
              ${drinkPlus > 0 ? `<span class="s-drink">饮料+${drinkPlus}</span>` : ''}
              ${isSp ? `<span class="s-sp">${renderHifBoltSvg(10, '#FFFFFF')}SP</span>` : ''}
              <strong style="color:${am.main}">${am.name}</strong>
            </span>
          </div>
          <div class="s-art">${mediaHtml}</div>
          <div class="s-info">
            <div class="s-row1">
              <span class="s-name">${escapeHtml(names.primary)}</span>
              <span class="s-lv">${escapeHtml(lvLabel)}</span>
            </div>
            <div class="s-jp">${escapeHtml(names.secondary)}</div>
            <div class="s-row2">
              ${renderHifDiamondsSvg(item.lb, { filledColor: am.main, emptyColor: '#334155', size: 12, borrow: isBor })}
              <span class="s-gain">${escapeHtml(gainStr)}</span>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  const tendency = result.tendency === 'balanced' ? 'balanced' : 'mono';
  const tendencyZh = tendency === 'balanced' ? '均衡' : '单极';
  const examLines =
    Array.isArray(result.examLines) && result.examLines.length === 3
      ? result.examLines
      : tendency === 'balanced'
        ? [1871, 1392, 1088]
        : [1960, 1307, 1089];
  const examLinesText = examLines.join('/');

  const memPctArr = Array.isArray(result.memPct) && result.memPct.length === 3 ? result.memPct : [11.2, 11.2, 0];
  const memFlatArr = Array.isArray(result.memFlat) && result.memFlat.length === 3 ? result.memFlat : [0, 0, 80];
  const attrShort = Object.assign(Object.create(null), { 1: '红', 2: '蓝', 3: '黄' });
  const formatSlotMemory = (idx) => {
    const rawMp = Number(memPctArr[idx]);
    const rawMf = Number(memFlatArr[idx]);
    const mp = Number.isFinite(rawMp) ? Math.round(rawMp * 100) / 100 : 0;
    const mf = Number.isFinite(rawMf) ? Math.round(rawMf * 100) / 100 : 0;
    const parts = [];
    if (mp !== 0) parts.push(`${mp > 0 ? '+' : ''}${mp}%`);
    if (mf !== 0) parts.push(`${mf > 0 ? '+' : ''}${mf}固`);
    return parts.length ? parts.join('/') : '0%';
  };
  const memorySummaryShort = result.slotAttrs
    .map((attr, idx) => `${attrShort[attr] || ''}${formatSlotMemory(idx)}`)
    .join(' / ');
  const memoryLabelPrefix = result.autoMemory ? '自动回忆' : '指定回忆';
  const memorySummaryRichHtml = result.slotAttrs
    .map((attr, idx) => {
      const am = attrDark[attr] || attrDark[1];
      return `<span class="mem-seg"><i class="mem-dot" style="background:${am.solid}"></i><strong style="color:${am.main}">${am.cn}</strong> ${escapeHtml(formatSlotMemory(idx))}</span>`;
    })
    .join('<span class="mem-sep">·</span>');

  const statsHtml = result.slotAttrs
    .map((attr, idx) => {
      const am = attrDark[attr] || attrDark[1];
      const capVal = result.cappedStats[idx];
      const rawVal = result.rawStats[idx];
      const pct = result.totalPct[idx];
      const supPct = round2FloorStr(result.supPctSum[idx]);
      const memSlotText = formatSlotMemory(idx);
      const line = examLines[idx];
      const diff = capVal - line;
      const overflow = rawVal > 3200 ? rawVal - 3200 : 0;
      const fillW = Math.min(100, Math.max(0, (capVal / 3200) * 100)).toFixed(2);
      const linePos = Math.min(86, Math.max(14, (line / 3200) * 100)).toFixed(2);
      const statusHtml =
        diff < 0
          ? `<span class="ts-diff bad">低于${tendencyZh}线 ${line} (-${Math.abs(diff)})</span>`
          : overflow > 0
            ? `<span class="ts-diff warn">过线 +${diff} · 溢${overflow}</span>`
            : `<span class="ts-diff ok">过线 +${diff}</span>`;
      return `
        <div class="ts-item">
          <div class="ts-head">
            <span class="ts-lbl"><i class="ts-dot" style="background:${am.solid}"></i>${slotLabels[idx]} · ${am.name}</span>
            ${statusHtml}
          </div>
          <div class="ts-nums">
            <span class="ts-val">${capVal}</span>
            <span class="ts-pct">总${pct}% · 卡+${supPct}% · <b>忆${escapeHtml(memSlotText)}</b></span>
          </div>
          <div class="ts-track">
            <div class="ts-fill" style="width:${fillW}%;background:${am.solid}"></div>
            <div class="ts-pin" style="left:${linePos}%"></div>
          </div>
          <div class="ts-scale">
            <span>0</span>
            <span class="ts-pin-lbl" style="left:${linePos}%">线 ${line}</span>
            <span>3200</span>
          </div>
        </div>
      `;
    })
    .join('');

  const flowDrinks =
    typeof result.baseDrinks === 'number' && Number.isFinite(result.baseDrinks) && result.baseDrinks >= 0
      ? result.baseDrinks
      : 34;
  const sCardDrinks = Number(result.itemDrinksTotal) || 0;
  const totalDrinks = flowDrinks + sCardDrinks;
  const isDefaultFlowDrinks =
    typeof result.isDefaultFlowDrinks === 'boolean' ? result.isDefaultFlowDrinks : flowDrinks === 34;
  const flowDrinkDetail = isDefaultFlowDrinks
    ? String(result.flowDrinkDetail || (flowDrinks === 34 ? '商店16+支给5+外出1+机器人娃包10瓶+本战2' : '')).trim()
    : '';
  const sCardDrinkSub = orderedCards
    .map((card) => ({
      name: getHifCardDisplayNames(card).primary,
      plus: getHifCardDrinkBonus(card, result),
    }))
    .filter((x) => x.plus > 0)
    .sort((a, b) => b.plus - a.plus)
    .map((x) => `${x.name}+${x.plus}`)
    .join(' · ');

  const act = result.actCounts || { consult: 3, supply: 5, outing: 1, special: 0 };
  const actParts = [];
  if (act.consult) actParts.push(`${act.consult}相谈`);
  if (act.supply) actParts.push(`${act.supply}支给`);
  if (act.outing) actParts.push(`${act.outing}外出`);
  if (act.special) actParts.push(`${act.special}特指`);
  const actSummaryText = actParts.join(' · ') || '3相谈 · 5支给 · 1外出';

  const isFurballPouch = Boolean(result.redStairsRouteActive);
  const pouchKind = isFurballPouch ? 'furball' : 'robot';
  const pouchLabel = isFurballPouch ? '鲜花毛球娃包' : '鲜花机器人娃包';
  const pouchPlan = idol && idol.plan ? idol.plan : 'Sense';
  const pouchDataUrl = resolvePouchImageDataUrl(dataDir, pouchKind, pouchPlan);
  const pouchMediaHtml = pouchDataUrl
    ? `<img src="${pouchDataUrl}" alt="${escapeHtml(pouchLabel)}" />`
    : `<div class="pouch-fallback">${escapeHtml(isFurballPouch ? '毛球' : 'ロボ')}</div>`;

  const scheduleAttrTheme = Object.assign(Object.create(null), {
    1: {
      cn: '红',
      spIcon: resolveScheduleIconDataUrl(dataDir, 'vo_white'),
      bizIcon: resolveScheduleIconDataUrl(dataDir, 'biz_vo'),
      spGrad: 'linear-gradient(155deg, #F43F5E 0%, #BE123C 100%)',
      spBorder: 'rgba(255, 228, 230, 0.36)',
      examGrad: 'linear-gradient(160deg, #9F1239 0%, #5A0B24 100%)',
      examBorder: '#FB7185',
      bizBg: 'rgba(244, 63, 94, 0.13)',
      bizBorder: 'rgba(251, 113, 133, 0.62)',
      bizText: '#FDA4AF',
      subBg: '#E11D48',
      subFg: '#FFFFFF',
    },
    2: {
      cn: '蓝',
      spIcon: resolveScheduleIconDataUrl(dataDir, 'da_white'),
      bizIcon: resolveScheduleIconDataUrl(dataDir, 'biz_da'),
      spGrad: 'linear-gradient(155deg, #38BDF8 0%, #1D4ED8 100%)',
      spBorder: 'rgba(219, 234, 254, 0.36)',
      examGrad: 'linear-gradient(160deg, #1E40AF 0%, #172554 100%)',
      examBorder: '#60A5FA',
      bizBg: 'rgba(59, 130, 246, 0.14)',
      bizBorder: 'rgba(96, 165, 250, 0.62)',
      bizText: '#93C5FD',
      subBg: '#2563EB',
      subFg: '#FFFFFF',
    },
    3: {
      cn: '黄',
      spIcon: resolveScheduleIconDataUrl(dataDir, 'vi_white'),
      bizIcon: resolveScheduleIconDataUrl(dataDir, 'biz_vi'),
      spGrad: 'linear-gradient(155deg, #F59E0B 0%, #B45309 100%)',
      spBorder: 'rgba(254, 243, 199, 0.44)',
      examGrad: 'linear-gradient(160deg, #92400E 0%, #451A03 100%)',
      examBorder: '#FBBF24',
      bizBg: 'rgba(234, 179, 8, 0.13)',
      bizBorder: 'rgba(251, 191, 36, 0.62)',
      bizText: '#FDE047',
      subBg: '#FACC15',
      subFg: '#0F172A',
    },
  });
  const normalizeScheduleAttr = (val, fallback = 1) => {
    const num = Number(val);
    return num === 1 || num === 2 || num === 3 ? num : fallback;
  };
  const spBadgeIcon = resolveScheduleIconDataUrl(dataDir, 'sp_badge');
  const audHifIcon = resolveScheduleIconDataUrl(dataDir, 'aud_hif_white');
  const freeScheduleTheme = Object.assign(Object.create(null), {
    支给: { cls: 'is-present', icon: resolveScheduleIconDataUrl(dataDir, 'present_orange'), fallback: '礼' },
    相谈: { cls: 'is-consult', icon: resolveScheduleIconDataUrl(dataDir, 'consult_mint'), fallback: '谈' },
    外出: { cls: 'is-outing is-out', icon: resolveScheduleIconDataUrl(dataDir, 'outing_teal'), fallback: '出' },
    特指: { cls: 'is-custom', icon: resolveScheduleIconDataUrl(dataDir, 'custom_purple'), fallback: '指' },
    休息: { cls: 'is-refresh', icon: resolveScheduleIconDataUrl(dataDir, 'refresh_sky'), fallback: '休' },
  });
  const renderLegendIcon = (src) => (src ? `<img src="${src}" alt="">` : '');
  const cal26LegendHtml = `
            <div class="c26-legend">
              <span class="c26-lg">${renderLegendIcon(spBadgeIcon)}SP训练(底标=副属)</span>
              <span class="c26-lg">${renderLegendIcon(scheduleAttrTheme[2].bizIcon)}营业</span>
              <span class="c26-lg">${renderLegendIcon(audHifIcon)}选拔控分</span>
              <span class="c26-lg">${renderLegendIcon(freeScheduleTheme['支给'].icon)}支给</span>
              <span class="c26-lg">${renderLegendIcon(freeScheduleTheme['相谈'].icon)}相谈</span>
              <span class="c26-lg">${renderLegendIcon(freeScheduleTheme['外出'].icon)}外出</span>
            </div>`;

  const timeline26 = buildHifTimeline26(result);
  const renderCalRow = (nodes) =>
    nodes
      .map((n) => {
        if (n.kind === 'free') {
          const safeLabel = String(n.label || '支给');
          const ft = freeScheduleTheme[safeLabel] || freeScheduleTheme['支给'];
          const iconHtml = ft.icon
            ? `<img class="c26-ico" src="${ft.icon}" alt="${escapeHtml(safeLabel)}">`
            : `<span class="c26-ico-fallback">${escapeHtml(ft.fallback)}</span>`;
          return `<div class="c26-cell is-free ${ft.cls}" data-day="${escapeHtml(n.day)}" data-kind="free" data-label="${escapeHtml(safeLabel)}"><div class="c26-day">${escapeHtml(n.day)}</div><div class="c26-ico-wrap">${iconHtml}</div><div class="c26-lbl">${escapeHtml(safeLabel)}</div></div>`;
        }
        const safeAttr = normalizeScheduleAttr(n.attr, 1);
        const stTheme = scheduleAttrTheme[safeAttr];
        if (n.kind === 'sp') {
          const fallbackSub = safeAttr === 2 ? 1 : 2;
          let safeSubAttr = normalizeScheduleAttr(n.subAttr, fallbackSub);
          if (safeSubAttr === safeAttr) safeSubAttr = fallbackSub;
          const subTheme = scheduleAttrTheme[safeSubAttr];
          const spMainCls = spBadgeIcon ? 'c26-ico sp-main has-star' : 'c26-ico sp-main';
          const mainIcoHtml = stTheme.spIcon
            ? `<img class="${spMainCls}" src="${stTheme.spIcon}" alt="SP${stTheme.cn}">`
            : `<span class="c26-ico-fallback">SP${stTheme.cn}</span>`;
          const starHtml = spBadgeIcon ? `<img class="c26-sp-star" src="${spBadgeIcon}" alt="SP">` : '';
          return `<div class="c26-cell kind-sp is-sp" data-day="${escapeHtml(n.day)}" data-kind="sp" data-sp-attr="${safeAttr}" data-sp-sub-attr="${safeSubAttr}" style="background:${stTheme.spGrad};border-color:${stTheme.spBorder}"><div class="c26-day">${escapeHtml(n.day)}</div><div class="c26-ico-wrap has-sp">${mainIcoHtml}${starHtml}</div><em class="c26-sp-sub" style="background:${subTheme.subBg};color:${subTheme.subFg}">副+${subTheme.cn}</em></div>`;
        }
        if (n.kind === 'biz') {
          const bizIcoHtml = stTheme.bizIcon
            ? `<img class="c26-ico" src="${stTheme.bizIcon}" alt="营${stTheme.cn}">`
            : `<span class="c26-ico-fallback" style="color:${stTheme.bizText}">营</span>`;
          return `<div class="c26-cell kind-biz is-biz" data-day="${escapeHtml(n.day)}" data-kind="biz" data-attr="${safeAttr}" data-label="营${stTheme.cn}" style="background:${stTheme.bizBg};border-color:${stTheme.bizBorder}"><div class="c26-day" style="color:${stTheme.bizText}">${escapeHtml(n.day)}</div><div class="c26-ico-wrap">${bizIcoHtml}</div><div class="c26-lbl" style="color:${stTheme.bizText}">营${stTheme.cn}</div></div>`;
        }
        const examIcoHtml = audHifIcon
          ? `<img class="c26-ico exam-ico" src="${audHifIcon}" alt="控${stTheme.cn}">`
          : `<span class="c26-ico-fallback">选</span>`;
        return `<div class="c26-cell kind-exam is-exam" data-day="${escapeHtml(n.day)}" data-kind="exam" data-attr="${safeAttr}" data-label="控${stTheme.cn}" style="background:${stTheme.examGrad};border-color:${stTheme.examBorder}"><div class="c26-exam-bar"></div><div class="c26-day is-exam-day">${escapeHtml(n.day)}</div><div class="c26-ico-wrap">${examIcoHtml}</div><div class="c26-lbl is-exam-lbl">控${stTheme.cn}</div></div>`;
      })
      .join('');
  const cal26Html = `<div class="c26-row">${renderCalRow(timeline26.slice(0, 13))}</div><div class="c26-row">${renderCalRow(timeline26.slice(13))}</div>`;

  const ratioShort = formatShortRatio(result.slotAttrs, result.slotCounts);
  const rawCustomSummary = String(result.customSummary || '').trim();
  const isDefaultOneSpOnly = rawCustomSummary === '主练属性≥1SP';
  const customChars = Array.from(rawCustomSummary);
  const clippedSummary = customChars.length > 90 ? `${customChars.slice(0, 90).join('')}…` : rawCustomSummary;
  const summaryAlreadyHasMemory = /回忆(?:%|固值|模式)=/.test(clippedSummary);
  const footerMemSegment = summaryAlreadyHasMemory ? '' : ` · ${memoryLabelPrefix} ${memorySummaryShort}`;
  const footerText =
    clippedSummary && !isDefaultOneSpOnly
      ? `自定义参数：${clippedSummary}${footerMemSegment} · ${tendencyZh}审查线 ${examLinesText} · HIF全局 +10%/+100 · 本战 140w/240w · 星耀 1335`
      : `默认口径：${isDefaultOneSpOnly ? '主练属性≥1SP · ' : ''}${memoryLabelPrefix} ${memorySummaryShort} · ${tendencyZh}审查线 ${examLinesText} · HIF全局 +10%/+100 · 本战 140w/240w · 星耀 1335`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${HIF_CANVAS_WIDTH}px;
    background: #0B0E14;
    color: #F1F5F9;
    font-family: "Noto Sans CJK SC", "Noto Sans CJK JP", "Microsoft YaHei UI", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif;
    font-variant-numeric: tabular-nums;
  }
  #canvas-root {
    width: ${HIF_CANVAS_WIDTH}px;
    padding: 22px 24px 18px;
    background: #0B0E14;
  }
  .layout {
    display: grid;
    grid-template-columns: 358px 1fr;
    gap: 20px;
    align-items: stretch;
  }
  .sidebar {
    background: #121722;
    border: 1px solid #1E293B;
    border-radius: 14px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 11px;
    min-width: 0;
  }
  .sb-idol {
    display: flex;
    gap: 13px;
    align-items: center;
    padding-bottom: 12px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    min-width: 0;
  }
  .sb-idol-meta { min-width: 0; flex: 1; }
  .sb-pic {
    width: 62px;
    height: 80px;
    border-radius: 9px;
    overflow: hidden;
    border: 1.5px solid #334155;
    background: #090C12;
    flex-shrink: 0;
  }
  .sb-pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .sb-pic-fallback {
    width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
    font-size: 12px; font-weight: 800; color: #E2E8F0; text-align: center; padding: 4px;
  }
  .sb-name { font-size: 19px; font-weight: 900; color: #F8FAFC; line-height: 1.22; word-break: break-word; }
  .sb-sub { margin-top: 4px; font-size: 12px; color: #CBD5E1; font-weight: 700; }
  .sb-p3-tag { color: #FBBF24; font-weight: 900; }
  .sb-owner { margin-top: 3px; font-size: 11px; color: #64748B; overflow-wrap: anywhere; line-height: 1.35; }

  .sb-score { padding: 11px 0; border-bottom: 1px solid rgba(148, 163, 184, 0.14); }
  .sb-k { font-size: 11px; font-weight: 700; color: #94A3B8; }
  .sb-big-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 2px; }
  .sb-rating { font-size: 42px; font-weight: 900; color: #FBBF24; line-height: 1; letter-spacing: -0.03em; }
  .sb-eff { font-size: 13px; font-weight: 800; color: #CBD5E1; flex-shrink: 0; }
  .sb-sub-line { margin-top: 6px; display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12px; }
  .sb-bor-txt {
    font-weight: 800; color: #F9A8D4; min-width: 0;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .sb-bor-txt.is-none { color: #94A3B8; }
  .sb-sp-txt { font-weight: 800; color: #38BDF8; flex-shrink: 0; }

  .sb-stats {
    padding: 11px 0;
    display: flex;
    flex-direction: column;
    gap: 11px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .ts-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 2px; }
  .ts-lbl { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 800; color: #E2E8F0; flex-shrink: 0; }
  .ts-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .ts-diff { font-size: 12px; font-weight: 800; text-align: right; }
  .ts-diff.ok { color: #34D399; }
  .ts-diff.warn { color: #FBBF24; }
  .ts-diff.bad { color: #FB7185; }
  .ts-nums { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 5px; }
  .ts-val { font-size: 20px; font-weight: 900; color: #FFFFFF; line-height: 1; flex-shrink: 0; }
  .ts-pct { font-size: 11px; color: #94A3B8; font-weight: 600; text-align: right; }
  .ts-pct b { color: #F8FAFC; font-weight: 800; }
  .ts-track { position: relative; height: 7px; border-radius: 99px; background: #1E293B; }
  .ts-fill { height: 100%; border-radius: 99px; }
  .ts-pin { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #F8FAFC; transform: translateX(-50%); }
  .ts-scale { position: relative; margin-top: 4px; display: flex; justify-content: space-between; font-size: 11px; color: #64748B; font-weight: 600; }
  .ts-pin-lbl { position: absolute; top: 0; transform: translateX(-50%); color: #CBD5E1; font-weight: 700; white-space: nowrap; }

  .sb-cards-wrap { display: flex; flex-direction: column; gap: 7px; }
  .sb-mini-box {
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.14);
    border-radius: 9px;
    padding: 7px 11px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .smb-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 12px; }
  .smb-k { color: #94A3B8; font-weight: 700; flex-shrink: 0; }
  .smb-v {
    color: #F8FAFC; font-weight: 800; display: flex; align-items: center;
    justify-content: flex-end; flex-wrap: wrap; gap: 4px; text-align: right;
  }
  .smb-v .hi { color: #38BDF8; font-weight: 900; }
  .smb-v.pouch-name { color: #FDE68A; font-weight: 900; font-size: 13px; }
  .smb-sub { font-size: 11px; color: #94A3B8; line-height: 1.35; overflow-wrap: anywhere; }
  .sb-pouch-box {
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.14);
    border-radius: 9px;
    padding: 7px 10px;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .pouch-thumb {
    width: 52px;
    height: 52px;
    border-radius: 9px;
    padding: 3px;
    background: radial-gradient(circle at 50% 42%, rgba(250, 204, 21, 0.15), rgba(15, 23, 42, 0.92));
    border: 1px solid rgba(250, 204, 21, 0.28);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .pouch-thumb img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.45));
  }
  .pouch-fallback {
    font-size: 11px;
    font-weight: 900;
    color: #FDE68A;
    text-align: center;
  }
  .pouch-rows {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
  }
  .pouch-divider {
    height: 1px;
    background: rgba(148, 163, 184, 0.12);
  }
  .mem-seg { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 800; color: #F1F5F9; white-space: nowrap; }
  .mem-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
  .mem-sep { color: #475569; margin: 0 1px; }

  .main-pane { display: flex; flex-direction: column; justify-content: space-between; gap: 14px; min-width: 0; }
  .t-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 13px; }

  .s-card {
    background: #121722;
    border: 1px solid #1E293B;
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .s-card.is-friend { border: 1.5px dashed #F472B6; background: #1C1322; }
  .s-head {
    padding: 6px 11px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    background: #171E2E;
    border-bottom: 1px solid #1E293B;
    font-size: 11px;
    font-weight: 800;
  }
  .s-card.is-friend .s-head { background: rgba(236, 72, 153, 0.16); border-bottom-color: rgba(244, 114, 182, 0.3); }
  .s-idx { color: #94A3B8; white-space: nowrap; }
  .s-card.is-friend .s-idx { color: #F9A8D4; font-weight: 900; }
  .s-tags { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
  .s-sp {
    background: #0284C7;
    color: #FFFFFF;
    font-size: 10px;
    font-weight: 900;
    padding: 1px 6px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .s-drink {
    background: rgba(56, 189, 248, 0.14);
    color: #7DD3FC;
    font-size: 10px;
    font-weight: 800;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid rgba(56, 189, 248, 0.35);
  }
  .s-art { aspect-ratio: 16 / 9; background: #090C12; overflow: hidden; }
  .s-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .fallback-art {
    width: 100%; height: 100%; padding: 12px;
    display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center;
  }
  .plan-Sense { background: linear-gradient(135deg, #2f1223 0%, #14172c 100%); }
  .plan-Logic { background: linear-gradient(135deg, #0d2842 0%, #111b33 100%); }
  .plan-Anomaly { background: linear-gradient(135deg, #291342 0%, #171433 100%); }
  .plan-Common { background: linear-gradient(135deg, #0c2e28 0%, #121c31 100%); }
  .fallback-title { font-size: 14px; font-weight: 800; color: #F8FAFC; line-height: 1.3; word-break: break-word; }
  .fallback-sub { margin-top: 4px; font-size: 11px; color: #94A3B8; font-weight: 700; }

  .s-info { padding: 8px 11px 9px; }
  .s-row1 { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
  .s-name {
    font-size: 15px; font-weight: 900; color: #F8FAFC;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .s-lv { font-size: 11px; font-weight: 700; color: #94A3B8; flex-shrink: 0; }
  .s-card.is-friend .s-lv { color: #F9A8D4; font-weight: 800; }
  .s-jp {
    margin-top: 1px; font-size: 11px; color: #64748B; min-height: 15px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .s-row2 { margin-top: 6px; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .s-diamonds { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
  .s-gain { font-size: 12px; font-weight: 800; color: #E2E8F0; white-space: nowrap; }

  .cal26-box {
    background: #121722;
    border: 1px solid #1E293B;
    border-radius: 12px;
    padding: 12px 14px 13px;
  }
  .c26-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 9px; flex-wrap: nowrap; }
  .c26-title { font-size: 13px; font-weight: 900; color: #F8FAFC; white-space: nowrap; }
  .c26-legend {
    display: flex;
    align-items: center;
    gap: 9px;
    font-size: 10.5px;
    color: #94A3B8;
    font-weight: 700;
    flex-shrink: 0;
  }
  .c26-lg {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
  }
  .c26-lg img {
    width: 14px;
    height: 14px;
    object-fit: contain;
    display: block;
  }
  .c26-row { display: grid; grid-template-columns: repeat(13, minmax(0, 1fr)); gap: 5px; }
  .c26-row + .c26-row { margin-top: 6px; }
  .c26-cell {
    border-radius: 8px;
    padding: 4px 2px 5px;
    border: 1.5px solid transparent;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
    min-height: 67px;
    position: relative;
    overflow: hidden;
  }
  .c26-day {
    font-size: 9.5px;
    font-weight: 800;
    line-height: 1.1;
    color: rgba(255, 255, 255, 0.94);
    letter-spacing: -0.01em;
    position: relative;
    z-index: 1;
  }
  .c26-ico-wrap {
    position: relative;
    width: 30px;
    height: 25px;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1;
  }
  .c26-ico {
    width: 23px;
    height: 23px;
    object-fit: contain;
    display: block;
  }
  .c26-ico-fallback {
    font-size: 11px;
    font-weight: 900;
    color: #F8FAFC;
    line-height: 1;
  }
  .c26-cell.is-sp {
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 2px 4px rgba(0, 0, 0, 0.28);
  }
  .c26-cell.is-sp .c26-day {
    text-shadow: 0 1px 2px rgba(15, 23, 42, 0.45);
  }
  .c26-ico-wrap.has-sp {
    width: 46px;
    height: 25px;
  }
  .c26-ico.sp-main {
    width: 22px;
    height: 22px;
    filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.48));
  }
  .c26-ico.sp-main.has-star {
    transform: translateX(-7px) translateY(1px);
  }
  .c26-sp-star {
    position: absolute;
    right: 2px;
    top: -1px;
    width: 17px;
    height: 17px;
    object-fit: contain;
    display: block;
    filter: drop-shadow(0 0 2px rgba(15, 23, 42, 0.9)) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.65));
  }
  .c26-sp-sub {
    font-style: normal;
    min-width: 36px;
    text-align: center;
    font-size: 9.5px;
    font-weight: 900;
    line-height: 1.15;
    padding: 1px 5px;
    border-radius: 99px;
    border: 1px solid rgba(255, 255, 255, 0.9);
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.36);
    white-space: nowrap;
    letter-spacing: -0.01em;
    position: relative;
    z-index: 1;
  }
  .c26-cell.is-biz {
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
  .c26-cell.is-biz .c26-day { opacity: 0.88; }
  .c26-cell.is-exam {
    border-radius: 9px;
    padding-top: 5px;
    box-shadow: 0 0 0 1px rgba(253, 224, 71, 0.32), 0 2px 6px rgba(0, 0, 0, 0.35);
  }
  .c26-exam-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2.5px;
    background: linear-gradient(90deg, #FDE047 0%, #FEF9C3 50%, #F59E0B 100%);
  }
  .c26-day.is-exam-day {
    color: #FEF08A;
    font-weight: 900;
    text-shadow: 0 1px 2px rgba(15, 23, 42, 0.55);
  }
  .c26-ico.exam-ico {
    width: 23px;
    height: 23px;
    filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.52));
  }
  .c26-lbl {
    font-size: 10px;
    font-weight: 900;
    line-height: 1.1;
    white-space: nowrap;
    position: relative;
    z-index: 1;
  }
  .c26-lbl.is-exam-lbl {
    color: #FFFFFF;
    text-shadow: 0 1px 2px rgba(15, 23, 42, 0.48);
  }
  .c26-cell.is-free { background: #171F2E; border-color: #26334A; }
  .c26-cell.is-free .c26-day { color: #94A3B8; }
  .c26-cell.is-present { background: rgba(251, 146, 60, 0.075); border-color: rgba(251, 146, 60, 0.3); }
  .c26-cell.is-present .c26-lbl { color: #FDBA74; }
  .c26-cell.is-consult { background: rgba(74, 222, 128, 0.075); border-color: rgba(74, 222, 128, 0.3); }
  .c26-cell.is-consult .c26-lbl { color: #86EFAC; }
  .c26-cell.is-outing {
    background: rgba(45, 212, 191, 0.15);
    border-color: rgba(45, 212, 191, 0.62);
    box-shadow: inset 0 1px 0 rgba(94, 234, 212, 0.22);
  }
  .c26-cell.is-outing .c26-day { color: #99F6E4; }
  .c26-cell.is-outing .c26-lbl { color: #5EEAD4; }
  .c26-cell.is-custom { background: rgba(196, 181, 253, 0.08); border-color: rgba(196, 181, 253, 0.34); }
  .c26-cell.is-custom .c26-lbl { color: #C4B5FD; }
  .c26-cell.is-refresh { background: rgba(147, 197, 253, 0.08); border-color: rgba(147, 197, 253, 0.32); }
  .c26-cell.is-refresh .c26-lbl { color: #93C5FD; }

  .footer {
    margin-top: 12px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    font-size: 12px;
    line-height: 1.45;
    color: #64748B;
    overflow-wrap: break-word;
  }
  .footer-brand { flex-shrink: 0; color: #475569; }
</style>
</head>
<body>
  <div id="canvas-root">
    <div class="layout">
      <aside class="sidebar">
        <div>
          <div class="sb-idol">
            <div class="sb-pic">${idolMediaHtml}</div>
            <div class="sb-idol-meta">
              <h1 class="sb-name">${escapeHtml(charName)}<br>${escapeHtml(idol.name)}</h1>
              <div class="sb-sub">${escapeHtml(planZh)} · ${escapeHtml(tendencyZh)}${result.idolPotential3 ? ' · <span class="sb-p3-tag">3花</span>' : ''} · 配比 ${escapeHtml(ratioShort)}</div>
              <div class="sb-owner">制作人 ${escapeHtml(ownerLabel)} · ${escapeHtml(nowStr)}</div>
            </div>
          </div>

          <div class="sb-score">
            <div class="sb-k">预计 HIF 总评</div>
            <div class="sb-big-row">
              <span class="sb-rating">${result.rating.finalRating}</span>
              <span class="sb-eff">有效三维 ${result.effectiveTotal}</span>
            </div>
            <div class="sb-sub-line">
              <span class="sb-bor-txt ${borrowedCard ? '' : 'is-none'}">借卡：${escapeHtml(borrowedNameText)}</span>
              <span class="sb-sp-txt">含 ${spCountTotal} 张 SP · 溢 ${result.overflowLoss}</span>
            </div>
          </div>

          <div class="sb-stats">${statsHtml}</div>
        </div>

        <div class="sb-cards-wrap">
          <div class="sb-mini-box">
            <div class="smb-top">
              <span class="smb-k">${escapeHtml(memoryLabelPrefix)}</span>
              <span class="smb-v">${memorySummaryRichHtml}</span>
            </div>
          </div>
          <div class="sb-mini-box">
            <div class="smb-top">
              <span class="smb-k">饮料统计</span>
              <span class="smb-v">流程 ${flowDrinks} + S卡 <span class="hi">${sCardDrinks}</span> = ${totalDrinks}瓶</span>
            </div>
            ${flowDrinkDetail ? `<div class="smb-sub">流程：${escapeHtml(flowDrinkDetail)}</div>` : ''}
            ${sCardDrinkSub ? `<div class="smb-sub">S卡：${escapeHtml(sCardDrinkSub)}</div>` : ''}
          </div>
          <div class="sb-pouch-box" data-pouch-kind="${escapeHtml(pouchKind)}">
            <div class="pouch-thumb">${pouchMediaHtml}</div>
            <div class="pouch-rows">
              <div class="smb-top">
                <span class="smb-k">携带娃包</span>
                <span class="smb-v pouch-name">${escapeHtml(pouchLabel)}</span>
              </div>
              <div class="pouch-divider"></div>
              <div class="smb-top">
                <span class="smb-k">自由日路线</span>
                <span class="smb-v">${escapeHtml(actSummaryText)}</span>
              </div>
            </div>
          </div>
        </div>
      </aside>

      <main class="main-pane">
        <section class="t-grid">${cardsHtml}</section>
        <section class="cal26-box">
          <div class="c26-head">
            <span class="c26-title">完整 26 日培育行动日历（1日 → 本战6日 逐日照抄）</span>
            ${cal26LegendHtml}
          </div>
          ${cal26Html}
        </section>
      </main>
    </div>

    <footer class="footer">
      <span>${escapeHtml(footerText)}</span>
      <span class="footer-brand">gkms-box · 仅作配卡参考</span>
    </footer>
  </div>
</body>
</html>`;
}

function buildSlangSheetHtml({ cards, supportCatalog, dataDir }) {
  const supByKey = {};
  if (Array.isArray(supportCatalog)) {
    for (const s of supportCatalog) {
      if (s && s.key) supByKey[s.key] = s;
    }
  } else if (supportCatalog && typeof supportCatalog === 'object') {
    for (const [k, v] of Object.entries(supportCatalog)) {
      supByKey[k] = v;
    }
  }

  const validCards = (Array.isArray(cards) ? cards : []).filter(
    (c) => c && typeof c.alias === 'string' && c.alias.trim().length > 0
  );

  const releaseSortKey = (card) => {
    const key = String(card.supportKey || '');
    const sup = Object.prototype.hasOwnProperty.call(supByKey, key) ? supByKey[key] : null;
    const order = sup && sup.order !== undefined && sup.order !== null ? Number(sup.order) : 9999999999;
    const batch = Math.floor((order % 1000000000) / 10000);
    const rarity = Number(card.rarity) || 0;
    const num = Number(key.split('-')[1]) || 0;
    return { batch, rarity, num };
  };

  const rankedCards = validCards.slice().sort((a, b) => {
    const ka = releaseSortKey(a);
    const kb = releaseSortKey(b);
    return kb.rarity - ka.rarity || ka.batch - kb.batch || kb.num - ka.num;
  });

  const cols = 6;
  const totalCards = rankedCards.length;
  const ssrCards = rankedCards.filter((c) => Number(c.rarity) === 3);
  const srCards = rankedCards.filter((c) => Number(c.rarity) !== 3);
  const sections = [
    { code: 'ssr', cls: 'is-ssr', title: 'SSR 支援卡', cards: ssrCards },
    { code: 'sr', cls: 'is-sr', title: 'SR 支援卡', cards: srCards },
  ].filter((sec) => sec.cards.length > 0);

  const attrMeta = Object.assign(Object.create(null), {
    1: { code: 'Vo', accent: '#e11d48', bg: '#fff1f2', bd: '#fda4af', fg: '#be123c' },
    2: { code: 'Da', accent: '#0284c7', bg: '#f0f9ff', bd: '#7dd3fc', fg: '#0369a1' },
    3: { code: 'Vi', accent: '#d97706', bg: '#fffbeb', bd: '#fcd34d', fg: '#b45309' },
  });
  const planMeta = Object.assign(Object.create(null), {
    0: { name: '通用', cls: 'Common', bg: '#f1f5f9', bd: '#cbd5e1', fg: '#475569' },
    1: { name: '感性', cls: 'Sense', bg: '#fff1f2', bd: '#fda4af', fg: '#be123c' },
    2: { name: '理性', cls: 'Logic', bg: '#eff6ff', bd: '#93c5fd', fg: '#1d4ed8' },
    3: { name: '非凡', cls: 'Anomaly', bg: '#faf5ff', bd: '#d8b4fe', fg: '#7e22ce' },
  });

  const renderCardCell = (card) => {
    const supportKey = String(card.supportKey || '');
    const keyParts = supportKey.split('-');
    const supMeta = Object.prototype.hasOwnProperty.call(supByKey, supportKey) ? supByKey[supportKey] : null;
    const rarityStr = String(card.rarity || (supMeta && supMeta.rarity) || keyParts[0] || '2');
    const numberStr = String((supMeta && supMeta.number) || keyParts[1] || '0000').padStart(4, '0');
    const am = attrMeta[card.attr] || attrMeta[1];
    const pm = planMeta[card.plan] || planMeta[0];
    const isSsr = rarityStr === '3';
    const rarityLabel = isSsr ? 'SSR' : 'SR';
    const rarityCls = isSsr ? 'r-ssr' : 'r-sr';

    const imgCard = supMeta || { rarity: rarityStr, number: numberStr };
    const imgUrl = resolveSupportImageDataUrl(dataDir, imgCard);
    const aliasText = String(card.alias || '').trim();
    const jpText = String(card.jpName || card.rawName || (supMeta && supMeta.name) || '').trim();

    const mediaHtml = imgUrl
      ? `<img class="slang-img" src="${imgUrl}" alt="">`
      : `<div class="slang-fallback plan-${escapeHtml(pm.cls)}">
           <div class="slang-fb-title">${escapeHtml(aliasText || jpText)}</div>
           <div class="slang-fb-sub">${escapeHtml(pm.name)} · #${escapeHtml(numberStr)}</div>
         </div>`;

    return `
      <div class="slang-cell" style="--accent:${am.accent}">
        <div class="slang-media">
          ${mediaHtml}
        </div>
        <div class="slang-meta">
          <div class="slang-badges">
            <span class="slang-badge ${rarityCls}">${rarityLabel}</span>
            <span class="slang-badge" style="background:${am.bg};border-color:${am.bd};color:${am.fg}">${am.code}</span>
            <span class="slang-badge" style="background:${pm.bg};border-color:${pm.bd};color:${pm.fg}">${escapeHtml(pm.name)}</span>
            ${card.isSp === 1 ? '<span class="slang-badge is-sp">SP</span>' : ''}
          </div>
          <span class="slang-key">${escapeHtml(supportKey)}</span>
        </div>
        <div class="slang-alias">${escapeHtml(aliasText)}</div>
        <div class="slang-jp">${escapeHtml(jpText)}</div>
      </div>
    `;
  };

  const sectionsHtml = sections.map((sec) => {
    const secCount = sec.cards.length;
    const secSlots = Math.max(cols, Math.ceil(secCount / cols) * cols);
    const sectionCellsHtml = [];
    for (let i = 0; i < secSlots; i += 1) {
      if (i >= secCount) {
        sectionCellsHtml.push('<div class="slang-cell is-empty"></div>');
      } else {
        sectionCellsHtml.push(renderCardCell(sec.cards[i]));
      }
    }
    return `
      <section class="slang-section" data-rarity="${sec.code}">
        <div class="slang-section-head ${sec.cls}">
          <span class="slang-section-title">${escapeHtml(sec.title)}</span>
          <span class="slang-section-sub">共 ${secCount} 张 · 最新实装在前</span>
        </div>
        <div class="slang-grid">
          ${sectionCellsHtml.join('')}
        </div>
      </section>
    `;
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${SLANG_CANVAS_WIDTH}px;
    background: #ffffff;
    color: #0f172a;
    font-family: "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans CJK JP", "WenQuanYi Micro Hei", sans-serif;
  }
  #canvas-root {
    width: ${SLANG_CANVAS_WIDTH}px;
    padding: 18px 28px 24px;
    background: #ffffff;
  }
  .slang-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;
  }
  .slang-title-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .slang-title-bar {
    width: 6px;
    height: 36px;
    background: #ea580c;
  }
  .slang-title {
    font-size: 30px;
    font-weight: 800;
    color: #0f172a;
    line-height: 1.2;
  }
  .slang-count {
    font-size: 15px;
    color: #64748b;
    font-weight: 500;
  }
  .slang-notice {
    background: #f8fafc;
    border: 1px solid #d4dbe4;
    border-left: 4px solid #ea580c;
    padding: 11px 14px;
    margin-bottom: 12px;
    font-size: 13px;
    line-height: 1.75;
    color: #334155;
  }
  .slang-notice-row b { color: #0f172a; }
  .slang-notice-row.warn b { color: #b45309; }
  .slang-notice-row.warn span { color: #475569; }
  .slang-section + .slang-section {
    margin-top: 18px;
  }
  .slang-section-head {
    width: 1800px;
    height: 42px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 14px;
    background: #f8fafc;
    border: 1px solid #d4dbe4;
    border-bottom: none;
    border-left: 5px solid #f59e0b;
  }
  .slang-section-head.is-sr {
    border-left-color: #64748b;
  }
  .slang-section-title {
    font-size: 18px;
    font-weight: 800;
    color: #0f172a;
  }
  .slang-section-sub {
    font-size: 14px;
    color: #64748b;
    font-weight: 500;
  }
  .slang-grid {
    display: grid;
    grid-template-columns: repeat(6, 300px);
    border-top: 1px solid #d4dbe4;
    border-left: 1px solid #d4dbe4;
    width: 1800px;
  }
  .slang-cell {
    width: 300px;
    min-height: 268px;
    padding: 9px 8px 8px;
    background: #ffffff;
    border-right: 1px solid #d4dbe4;
    border-bottom: 1px solid #d4dbe4;
    border-top: 2px solid var(--accent, #d4dbe4);
    display: flex;
    flex-direction: column;
  }
  .slang-cell.is-empty {
    background: #fafbfd;
    border-top: none;
  }
  .slang-media {
    width: 284px;
    height: 159px;
    border: 1px solid #e2e8f0;
    overflow: hidden;
    background: #0f172a;
    flex-shrink: 0;
  }
  .slang-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .slang-fallback {
    width: 100%;
    height: 100%;
    padding: 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
  }
  .plan-Sense { background: linear-gradient(135deg, #2f1223 0%, #14172c 100%); }
  .plan-Logic { background: linear-gradient(135deg, #0d2842 0%, #111b33 100%); }
  .plan-Anomaly { background: linear-gradient(135deg, #291342 0%, #171433 100%); }
  .plan-Common { background: linear-gradient(135deg, #0c2e28 0%, #121c31 100%); }
  .slang-fb-title { font-size: 14px; font-weight: 800; color: #f8fafc; line-height: 1.3; word-break: break-word; }
  .slang-fb-sub { margin-top: 4px; font-size: 11px; color: #94a3b8; font-weight: 700; }
  .slang-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 6px;
    min-height: 20px;
  }
  .slang-badges {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: nowrap;
  }
  .slang-badge {
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    padding: 3px 5px;
    border: 1px solid transparent;
  }
  .r-ssr { background: #fef3c7; border-color: #f59e0b; color: #b45309; }
  .r-sr { background: #f1f5f9; border-color: #cbd5e1; color: #475569; }
  .slang-badge.is-sp { background: #ea580c; border-color: #ea580c; color: #ffffff; }
  .slang-key {
    font-size: 12px;
    color: #788496;
    font-weight: 500;
  }
  .slang-alias {
    margin-top: 6px;
    font-size: 17px;
    font-weight: 800;
    color: #0f172a;
    line-height: 1.25;
    word-break: break-word;
  }
  .slang-jp {
    margin-top: 4px;
    font-size: 13px;
    color: #64748b;
    line-height: 1.3;
    word-break: break-word;
  }
</style>
</head>
<body>
  <div id="canvas-root">
    <header class="slang-header">
      <div class="slang-title-wrap">
        <span class="slang-title-bar"></span>
        <h1 class="slang-title">学园偶像大师 · S 卡黑话对照表</h1>
      </div>
      <div class="slang-count">共收录 ${totalCards} 张 S 卡（SSR ${ssrCards.length} / SR ${srCards.length} · 最新实装在前）</div>
    </header>
    <section class="slang-notice">
      <div class="slang-notice-row"><b>黑话来源：</b><span>support.json / 飞书支援卡数据表（原《学园偶像大师》支援卡算分表）及后续新实装卡补充</span></div>
      <div class="slang-notice-row"><b>卡面版权：</b><span>卡池目录与卡面同步自 vertesan/gakumasu-diff；游戏及素材版权归 © Bandai Namco Entertainment Inc. / QualiArts, Inc. 所有</span></div>
      <div class="slang-notice-row warn"><b>免责声明：</b><span>由同好工具 gkms-box 整理排版，仅供非营利交流速查，俗称随社区习惯可能存在差异，与官方无关，如有侵权请联系删除</span></div>
    </section>
    <main class="slang-sections">
      ${sectionsHtml.join('')}
    </main>
  </div>
</body>
</html>`;
}

function round2FloorStr(n) {
  return String(Math.round(Number(n || 0) * 100) / 100);
}

function floor2(n) {
  return Math.floor(n * 100) / 100;
}

/**
 * 关闭页面：重复关闭/关闭异常一律吞掉，且最多等待 PAGE_CLOSE_WAIT_MS，避免卡死渲染队列
 */
async function safeClosePage(page) {
  if (!page || typeof page.close !== 'function') return;
  let timer = null;
  try {
    await Promise.race([
      Promise.resolve()
        .then(() => page.close())
        .catch(() => {}),
      new Promise((resolve) => {
        timer = setTimeout(resolve, PAGE_CLOSE_WAIT_MS);
      }),
    ]);
  } catch (_) {
    // ignore
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 只放行 data: 与 about: 请求，其余外部资源一律拦截（必须在 setContent 之前注册）
 */
async function lockDownRequests(page) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    try {
      if (typeof req.isInterceptResolutionHandled === 'function' && req.isInterceptResolutionHandled()) {
        return;
      }
      const url = String((typeof req.url === 'function' ? req.url() : req.url) || '');
      const result = /^(?:data|about):/i.test(url) ? req.continue() : req.abort();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {
      // ignore
    }
  });
}

async function measureCanvasRoot(page) {
  const rootEl = await page.$('#canvas-root');
  const box = rootEl ? await rootEl.boundingBox() : null;
  if (!box || !(box.width > 0) || !(box.height > 0)) {
    throw new Error('拼图画布边界测量失败');
  }
  return {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.ceil(box.width),
    height: Math.ceil(box.height),
  };
}

async function shootWithQualities(page, clip, scale, qualities, maxJpegBytes = MAX_JPEG_BYTES) {
  let lastBuf = null;
  for (const q of qualities) {
    const buf = await page.screenshot({ clip, type: 'jpeg', quality: q });
    lastBuf = buf;
    if (buf.length < maxJpegBytes) {
      return { buffer: buf, quality: q, scale, width: clip.width, height: clip.height, oversized: false };
    }
  }
  return {
    buffer: lastBuf,
    quality: qualities[qualities.length - 1],
    scale,
    width: clip.width,
    height: clip.height,
    oversized: true,
  };
}

/**
 * 在已获取的页面上完成：请求拦截 → 1x 测量 → 按高度自适应缩放 → 逐级降质量截图
 */
async function captureOnPage(
  page,
  html,
  {
    assetWaitMs = ASSET_WAIT_MS,
    contentTimeoutMs = RENDER_TIMEOUT_MS,
    viewportWidth = 1400,
    maxScale = MAX_SCALE,
    maxOutputHeightPx = MAX_OUTPUT_HEIGHT_PX,
    maxJpegBytes = MAX_JPEG_BYTES,
    qualities = [86, 76, 66, 56],
  } = {}
) {
  await lockDownRequests(page);
  await page.setViewport({ width: viewportWidth, height: 900, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load', timeout: contentTimeoutMs });
  await page.evaluate(async (waitMs) => {
    const ready = (async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      const imgs = Array.from(document.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((res) => {
                img.onload = res;
                img.onerror = res;
              })
        )
      );
    })();
    await Promise.race([ready, new Promise((res) => setTimeout(res, waitMs))]);
  }, assetWaitMs);

  const baseClip = await measureCanvasRoot(page);
  const scale = floor2(Math.min(maxScale, maxOutputHeightPx / baseClip.height));
  if (!(scale >= MIN_SCALE)) {
    throw new Error('拼图过长');
  }

  await page.setViewport({ width: viewportWidth, height: 900, deviceScaleFactor: scale });
  const clip = await measureCanvasRoot(page);
  const firstPass = await shootWithQualities(page, clip, scale, qualities, maxJpegBytes);
  if (!firstPass.oversized) return firstPass;

  // 体积仍超限：降低缩放倍率再按更低质量重试
  const fallbackScale = Math.max(MIN_SCALE, floor2(Math.min(1, scale * 0.7)));
  if (fallbackScale >= scale) return firstPass;
  await page.setViewport({ width: viewportWidth, height: 900, deviceScaleFactor: fallbackScale });
  const clip2 = await measureCanvasRoot(page);
  return shootWithQualities(page, clip2, fallbackScale, [74, 62, 52], maxJpegBytes);
}

async function renderHtmlWithLock({
  getPage,
  html,
  viewportWidth = 1400,
  timeoutMs = RENDER_TIMEOUT_MS,
  label = 'BOX 拼图',
  maxScale = MAX_SCALE,
  maxOutputHeightPx = MAX_OUTPUT_HEIGHT_PX,
  maxJpegBytes = MAX_JPEG_BYTES,
  qualities = [86, 76, 66, 56],
}) {
  return withRenderLock(async () => {
    let page = null;
    let closePromise = null;
    let timedOut = false;
    let timer = null;

    const closePageOnce = () => {
      if (!page) return Promise.resolve();
      if (!closePromise) {
        closePromise = safeClosePage(page);
      }
      return closePromise;
    };

    const work = (async () => {
      const acquired = await getPage();
      page = acquired;
      if (timedOut) {
        await closePageOnce();
        throw new Error(`${label}渲染超时（页面获取过慢）`);
      }
      return captureOnPage(acquired, html, {
        contentTimeoutMs: timeoutMs,
        viewportWidth,
        maxScale,
        maxOutputHeightPx,
        maxJpegBytes,
        qualities,
      });
    })();
    work.catch(() => {});

    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        closePageOnce();
        reject(new Error(`${label}渲染超时（${Math.round(timeoutMs / 1000)}s）`));
      }, timeoutMs);
    });

    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
      await closePageOnce();
    }
  });
}

async function renderBoxImage({ getPage, dataDir, htmlPayload, timeoutMs = RENDER_TIMEOUT_MS }) {
  const html = buildRenderHtml({ ...htmlPayload, dataDir });
  return renderHtmlWithLock({ getPage, html, viewportWidth: 1400, timeoutMs, label: 'BOX 拼图' });
}

async function renderHifDeckImage({ getPage, dataDir, htmlPayload, timeoutMs = RENDER_TIMEOUT_MS }) {
  const html = buildHifDeckHtml({ ...htmlPayload, dataDir });
  return renderHtmlWithLock({ getPage, html, viewportWidth: HIF_CANVAS_WIDTH, timeoutMs, label: 'HIF 配卡拼图' });
}

async function renderSlangSheetImage({ getPage, dataDir, cards, supportCatalog, timeoutMs = SLANG_TIMEOUT_MS }) {
  const html = buildSlangSheetHtml({ cards, supportCatalog, dataDir });
  const rendered = await renderHtmlWithLock({
    getPage,
    html,
    viewportWidth: SLANG_CANVAS_WIDTH,
    timeoutMs,
    label: '黑话表长图',
    maxScale: 1,
    maxOutputHeightPx: 16000,
    maxJpegBytes: SLANG_MAX_JPEG_BYTES,
  });
  if (rendered && rendered.buffer) {
    if (rendered.buffer.length > SLANG_HARD_LIMIT_BYTES) {
      return { ...rendered, oversized: true };
    }
    if (rendered.oversized) {
      return { ...rendered, oversized: false };
    }
  }
  return rendered;
}

function renderArenaImage({ getPage, html }) {
  return renderHtmlWithLock({ getPage, html, viewportWidth: 960, label: '竞技场出图' });
}

module.exports = {
  MAX_JPEG_BYTES,
  RENDER_TIMEOUT_MS,
  escapeHtml,
  buildRenderHtml,
  buildHifDeckHtml,
  buildSlangSheetHtml,
  renderBoxImage,
  renderArenaImage,
  renderHifDeckImage,
  renderSlangSheetImage,
  getPendingRenderCount,
  fileToDataUrl,
  clearDataUrlCache,
  getDataUrlCacheSize,
};
