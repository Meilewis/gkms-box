'use strict';

const fs = require('fs');
const path = require('path');
const { Schema, h } = require('koishi');
const Codec = require('./codec');
const renderer = require('./renderer');
const HifPlanner = require('./hif-planner');
const HifParamsCodec = require('./hif-params-codec');
const HifXlsxImporter = require('./hif-xlsx-importer');
const { installArena, parseArenaCommand } = require('./arena');

const name = 'gkms-box';
const inject = {
  required: ['database', 'puppeteer'],
  optional: ['adminAuth'],
};

const SKIP_CONTAINER_TAGS = new Set(['quote', 'forward']);
const SKIP_TEXT_TAGS = new Set(['at', 'quote', 'forward']);

const MAX_RENDER_PENDING = 4;
const COOLDOWN_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const MAX_ACTIVE_RENDER_LOCK_MS = 180000;
const MAX_SHORT_RECORD_CHARS = 262144;
const MAX_BIND_TOKENS = 2;
const MAX_BIND_TOKEN_LENGTH = 65536;
const SHORT_BIND_TOKEN_RE = /^g\d{8}$/i;
const B64_BIND_TOKEN_RE = /^(?=.{8,})[A-Za-z0-9+/]+={0,2}$/;

const CHAR_ALIASES = {
  amao: ['amao', '有村麻央', '有村', '麻央', 'まお'],
  atbm: ['atbm', '雨夜燕', '雨夜', '燕', 'つばめ'],
  fktn: ['fktn', '藤田琴音', '藤田ことね', '藤田', '琴音', 'ことね'],
  hkne: ['hkne', '冰渡香名江', '氷渡香名江', '冰渡', '氷渡', '香名江', 'かなえ'],
  hmsz: ['hmsz', '秦谷美铃', '秦谷美鈴', '秦谷', '美铃', '美鈴', 'みすず'],
  hrnm: ['hrnm', '姬崎莉波', '姫崎莉波', '姬崎', '姫崎', '莉波', 'りなみ'],
  hski: ['hski', '花海咲季', '咲季', '大佑芽', 'さき'],
  hume: ['hume', '花海佑芽', '佑芽', 'うめ'],
  jsna: ['jsna', '十王星南', '十王', '星南', '会长', '會長', 'せな'],
  kcna: ['kcna', '仓本千奈', '倉本千奈', '仓本', '倉本', '千奈', 'ちな'],
  kllj: ['kllj', '葛城莉莉娅', '葛城莉莉亚', '葛城莉莉婭', '葛城リーリヤ', '葛城', '莉莉娅', '莉莉亚', '莉莉婭', 'リーリヤ'],
  shro: ['shro', '筱泽广', '篠澤広', '篠泽广', '筱澤広', '篠澤廣', '篠泽', '筱泽', '篠澤', '广', '広', '廣', 'ひろ', 'hiro'],
  ssmk: ['ssmk', '紫云清夏', '紫雲清夏', '紫云', '紫雲', '清夏', 'すみか'],
  ttmr: ['ttmr', '月村手毬', '月村手球', '月村', '手毬', '手球', 'てまり'],
};

const ROLE_CHAR_VARIANTS = {
  篠: '筱',
  澤: '泽',
  広: '广',
  廣: '广',
  姫: '姬',
  倉: '仓',
  雲: '云',
  鈴: '铃',
  亞: '娅',
  婭: '娅',
  亚: '娅',
  會: '会',
  長: '长',
  氷: '冰',
  毬: '毬',
};

function normFilterText(s) {
  return String(s || '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim()
    .toLowerCase()
    .replace(/[篠澤広廣姫倉雲鈴亞婭亚會長氷毬]/g, (ch) => ROLE_CHAR_VARIANTS[ch] || ch);
}

const Config = Schema.intersect([
  Schema.object({
    webUrl: Schema.string()
      .role('link')
      .default('')
      .description('前端 BOX 录入网页地址（部署到 Cloudflare Pages 并绑定自定义域名后填入，例如 https://box.example.com）'),
    apiBaseUrl: Schema.string()
      .role('link')
      .default('')
      .description('短码后端接口根地址（留空时自动复用 webUrl）'),
    dataDir: Schema.string()
      .default('gkms-box')
      .description('卡池 JSON 与本地卡面图片目录（相对 Koishi 工作目录或绝对路径）'),
    botDisplayName: Schema.string()
      .default('Bot')
      .description('提示文案中显示的机器人名称'),
  }).description('网页端与数据目录'),
  Schema.object({
    requireAt: Schema.boolean()
      .default(true)
      .description('群聊中是否需要 @机器人 才响应 BOX 指令'),
    allowDirectWithoutAt: Schema.boolean()
      .default(true)
      .description('私聊/单聊是否允许不 @ 直接触发'),
    cooldownSeconds: Schema.natural()
      .default(20)
      .description('每人连续查box/晒box拼图冷却秒数（防刷图拖慢响应）'),
    slangCooldownSeconds: Schema.natural()
      .default(120)
      .description('黑话表长图冷却秒数（群聊按群共享，私聊按人独立，默认 120 秒）'),
    codeQueryCooldownSeconds: Schema.natural()
      .default(10)
      .description('每人连续查代码冷却秒数（默认 10 秒，防频繁触发短码接口）'),
  }).description('触发与冷却设置'),
  Schema.object({
    bindSuccessRecallSeconds: Schema.natural()
      .max(120)
      .step(5)
      .role('slider')
      .default(30)
      .description('BOX 绑定成功提示发出后自动撤回的秒数（0 表示不自动撤回；QQ 官方限制须在 120 秒内）'),
    boxQueryRecallSeconds: Schema.natural()
      .max(120)
      .step(5)
      .role('slider')
      .default(30)
      .description('查box/晒box 拼图发出后自动撤回的秒数（0 表示不自动撤回；QQ 官方限制须在 120 秒内）'),
    codeQueryRecallSeconds: Schema.natural()
      .max(120)
      .step(5)
      .role('slider')
      .default(60)
      .description('群聊中查代码结果发出后自动撤回的秒数（0 表示不自动撤回；私聊不撤回，QQ 官方限制须在 120 秒内）'),
  }).description('消息自动撤回设置'),
  Schema.object({
    supportXlsxPath: Schema.string()
      .default('support_cards.xlsx')
      .description('服务器本地映射的飞书支援卡表格路径（如云主机或 NAS 数据目录，默认位于 <dataDir>/support_cards.xlsx，亦可填绝对路径或相对于 baseDir 的路径）'),
    syncUpstreamCatalog: Schema.boolean()
      .default(true)
      .description('触发更新时是否顺带在线拉取上游最新 support.json / cidol.json 目录（失败自动降级使用本地目录）'),
    upstreamProxyUrl: Schema.string()
      .role('secret')
      .default('')
      .description('拉取上游 GitHub Raw 目录的可选 HTTP 代理地址（留空直连）'),
    regenerateSlangOnUpdate: Schema.boolean()
      .default(true)
      .description('导入新表格后是否同时使用 Puppeteer 重绘并热更新 S 卡黑话对照表'),
  }).description('自动热更新与表格导入'),
]);

const usage = `
## 《学园偶像大师》BOX 绑定与配卡助手

### 常用指令（群聊默认需 @机器人）
- \`绑定\` / \`box帮助\`：查看网页录入地址与使用说明
- \`绑定 <短码或Base64>\`：绑定或更新个人角色/支援卡 BOX（可从 \`webUrl\` 网页导出，如 \`绑定 g12345678\`）
- \`查代码\` / \`我的代码\`：查询自己当前的 9 位绑定短码（若原短码缺失或已过期将自动续签），方便粘贴回网页修改（群聊默认 60 秒自动撤回，私聊不撤回）
- \`查box\` / \`晒box\`：生成个人持卡统计与离线拼图（仅支持查自己，支持 \`支援卡\` / \`P卡\` / 角色名筛选，如 \`查box 筱泽广\`）
- \`解绑box\`：清除已绑定的 BOX 存档
- \`hif配卡 <P卡名/角色+流派> [0sp|1sp|2sp|3sp] [3花] [hp1_参数码]\`：基于已绑定 BOX 计算最优 HIF 6 卡推荐并出图（默认 \`1sp\` 主练属性≥1张SP卡、自动择优三组回忆、理性默认不带小饮料；可加 \`0sp\` 不限 SP、加 \`3花\`/\`4花\`/\`满花\` 或 \`2sp3花\` 启用 P 卡三花加成，如 \`hif配卡 香名江 3花\`、\`hif配卡 莉波 感性 2sp3花\`）
- \`黑话\` / \`黑话表\`：查看《学园偶像大师》S 卡昵称与黑话对照长图（群聊按群共享冷却）
- \`竞技场推荐 [赛季号]\` / \`竞技场出图 <短码>\`：查看本群竞技场推荐编成，或根据网页模拟短码（如 \`a0123456789\`）渲染竞技场模拟结果图；Bot 管理员可使用 \`竞技场推荐 添加/移除 <短码>\` 维护本群推荐列表
- **管理员热更新指令**：\`@机器人 更新支援卡表\`（默认读取 \`<dataDir>/support_cards.xlsx\`，自动同步上游卡池目录、内存验算并免重启热重载 HIF 公式引擎，按需使用 Puppeteer 重绘黑话对照表；非管理员触发严格静默忽略）

### 服务依赖与机制说明
- **依赖服务**：必需 \`database\` + \`puppeteer\`；可选 \`adminAuth\`（管理员可绕过 \`查box\` / \`hif配卡\` / \`竞技场出图\` 与 \`黑话\` 冷却，并解锁 \`更新支援卡表\` 与 \`竞技场推荐\` 管理）。
- **黑话表热刷新**：优先加载 \`<dataDir>/data/s_card_slang_sheet.jpg\`，其次回退插件内置图；更新文件或执行热更新后下次触发自动生效。
`.trim();

/**
 * 统一的纯文本回复：一律包装为 text 元素，内容中的 < > & 等字符不会被解析为消息元素
 * （用户输入、QQ 昵称、错误信息、配置项等动态内容都经此输出）
 */
function textReply(content) {
  return h.text(String(content ?? ''));
}

function truncateText(str, maxChars) {
  const chars = Array.from(String(str ?? ''));
  if (chars.length <= maxChars) return chars.join('');
  return `${chars.slice(0, maxChars).join('')}…`;
}

function formatSafeWebHost(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const pathPart = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    return `${u.host.replace(/\./g, '·')}${pathPart}`;
  } catch (_) {
    return raw.replace(/^https?:\/\//i, '').replace(/\./g, '·');
  }
}

function sanitizePlainLabel(str) {
  return String(str ?? '')
    .replace(/\bhttps?:\/\/\S+/gi, '[链接]')
    .replace(/\b(?:[a-z0-9-]+\.)+(?:com|cn|net|org|xyz|io|me|tv|gg|jp|app|dev|moe|top|cc|co)\b(?:\/\S*)?/gi, '[域名]');
}

function resolveDataDir(baseDir, configured) {
  if (!configured) return path.join(baseDir, 'gkms-box');
  return path.isAbsolute(configured) ? configured : path.join(baseDir, configured);
}

function loadCatalog(dataDir) {
  const readJson = (rel, fallback) => {
    const p = path.join(dataDir, 'data', rel);
    if (!fs.existsSync(p)) {
      if (fallback !== undefined) return fallback;
      throw new Error(`缺少卡池目录文件: ${p}`);
    }
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  };

  const characters = readJson('characters.json', {});
  const support = readJson('support.json', []);
  const cidol = readJson('cidol.json', []);
  const meta = readJson('meta.json', null);

  const supportByKey = {};
  for (const c of support) supportByKey[c.key] = c;

  const cidolByKey = {};
  for (const s of cidol) cidolByKey[s.key] = s;

  return { characters, support, supportByKey, cidol, cidolByKey, meta };
}

function isAdminSession(ctx, session) {
  if (!session || typeof session !== 'object') return false;
  if (session._isAdmin === true || session._adminBypass === true) return true;
  try {
    if (ctx && ctx.adminAuth && typeof ctx.adminAuth.isAdmin === 'function') {
      return Boolean(ctx.adminAuth.isAdmin(session));
    }
  } catch (_) {
    return false;
  }
  return false;
}

function hasMentionTargetInElements(nodes, targetId) {
  if (!Array.isArray(nodes) || !targetId) return false;
  for (const el of nodes) {
    if (!el || typeof el !== 'object') continue;
    if (SKIP_CONTAINER_TAGS.has(el.type)) continue;
    if (el.type === 'at' && el.attrs && el.attrs.id !== undefined && String(el.attrs.id) === targetId) {
      return true;
    }
    if (Array.isArray(el.children) && hasMentionTargetInElements(el.children, targetId)) {
      return true;
    }
  }
  return false;
}

function isMentioningBot(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.stripped && session.stripped.appel) return true;
  const selfId = session.selfId ? String(session.selfId) : '';
  if (!selfId) return false;
  if (Array.isArray(session.elements) && session.elements.length > 0) {
    return hasMentionTargetInElements(session.elements, selfId);
  }
  if (typeof session.content === 'string' && session.content.includes('<at')) {
    try {
      return hasMentionTargetInElements(h.parse(session.content), selfId);
    } catch (_) {
      return false;
    }
  }
  return false;
}

function canTriggerInSession(config, session) {
  if (!config.requireAt) return true;
  if (session.isDirect && config.allowDirectWithoutAt) return true;
  return isMentioningBot(session);
}

function collectPlainTextFromElements(nodes, parts) {
  if (!Array.isArray(nodes)) return;
  for (const el of nodes) {
    if (!el || typeof el !== 'object') continue;
    if (SKIP_TEXT_TAGS.has(el.type)) continue;
    if (el.type === 'text' && el.attrs && typeof el.attrs.content === 'string') {
      parts.push(el.attrs.content);
    }
    if (Array.isArray(el.children) && el.children.length > 0) {
      collectPlainTextFromElements(el.children, parts);
    }
  }
}

function extractPlainText(session) {
  if (!session || typeof session !== 'object') return '';
  if (Array.isArray(session.elements) && session.elements.length > 0) {
    const parts = [];
    collectPlainTextFromElements(session.elements, parts);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  const fallback =
    session.stripped && typeof session.stripped.content === 'string'
      ? session.stripped.content
      : session.content || '';
  return String(fallback)
    .replace(/<quote\b[^>]*>[\s\S]*?<\/quote>/gi, ' ')
    .replace(/<forward\b[^>]*>[\s\S]*?<\/forward>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectOtherAtElements(nodes, selfId, out) {
  if (!Array.isArray(nodes)) return;
  for (const el of nodes) {
    if (!el || typeof el !== 'object') continue;
    if (SKIP_CONTAINER_TAGS.has(el.type)) continue;
    if (
      el.type === 'at' &&
      el.attrs &&
      el.attrs.id !== undefined &&
      el.attrs.id !== '' &&
      (!selfId || String(el.attrs.id) !== selfId)
    ) {
      out.push({
        id: String(el.attrs.id),
        name: el.attrs.name ? String(el.attrs.name) : '',
      });
    }
    if (Array.isArray(el.children) && el.children.length > 0) {
      collectOtherAtElements(el.children, selfId, out);
    }
  }
}

function findOtherAtElement(nodes, selfId, userId = '') {
  const ats = [];
  collectOtherAtElements(nodes, selfId ? String(selfId) : '', ats);
  if (!ats.length) return null;
  if (userId) {
    const other = ats.find((a) => a.id !== String(userId));
    if (other) return other;
  }
  return ats[0];
}

function extractTargetMention(session) {
  if (!session || typeof session !== 'object') return null;
  const userId = session.userId ? String(session.userId) : '';
  if (Array.isArray(session.elements) && session.elements.length > 0) {
    return findOtherAtElement(session.elements, session.selfId, userId);
  }
  if (typeof session.content === 'string' && session.content.includes('<at')) {
    try {
      return findOtherAtElement(h.parse(session.content), session.selfId, userId);
    } catch (_) {
      return null;
    }
  }
  return null;
}

function resolveCharacterFilter(argText, characters) {
  const rawNorm = normFilterText(argText);
  if (!rawNorm) return null;
  const candidates = [rawNorm];
  const stripped = rawNorm.replace(/(?:p卡|角色皮肤|角色|皮肤|p偶像)$/i, '').trim();
  if (stripped && stripped !== rawNorm) candidates.push(stripped);

  for (const clean of candidates) {
    for (const [code, fullName] of Object.entries(characters || {})) {
      if (clean === code.toLowerCase() || clean === normFilterText(fullName)) {
        return { code, name: fullName };
      }
    }
    for (const [code, aliases] of Object.entries(CHAR_ALIASES)) {
      if (!characters || !Object.prototype.hasOwnProperty.call(characters, code)) continue;
      const hit = aliases.some((a) => clean === normFilterText(a));
      if (hit) {
        return { code, name: characters[code] };
      }
    }
  }
  return null;
}

function parseQueryArgs(rawArgs, characters) {
  const tokens = String(rawArgs || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let mode = 'all';
  let character = null;
  const unknownTokens = [];

  for (const tk of tokens) {
    const low = normFilterText(tk);
    if (['支援卡', 's卡', 's', 'support'].includes(low)) {
      mode = 'support';
      continue;
    }
    if (['角色', '皮肤', 'p卡', 'p', 'cidol', '角色皮肤', 'p偶像'].includes(low)) {
      mode = 'cidol';
      continue;
    }
    const matchedChar = resolveCharacterFilter(tk, characters);
    if (matchedChar) {
      character = matchedChar;
      mode = 'cidol';
      continue;
    }
    unknownTokens.push(tk);
  }

  return { mode, character, unknownTokens };
}

function isLikelyBoxBindToken(tk, explicitBox) {
  if (SHORT_BIND_TOKEN_RE.test(tk)) return true;
  if (!B64_BIND_TOKEN_RE.test(tk) || tk.length % 4 !== 0) return false;
  if (explicitBox) return true;
  // 未显式写 "box" 前缀时，排除纯数字 UID（如 12345678）与非 ASCII 乱码，避免抢占其他插件的「绑定」指令
  if (/^\d+$/.test(tk)) return false;
  if (tk.length > MAX_BIND_TOKEN_LENGTH) return true;
  try {
    const buf = Buffer.from(tk, 'base64');
    if (buf.toString('base64').replace(/=+$/, '') !== tk.replace(/=+$/, '')) return false;
    const text = buf.toString('utf8');
    return /^[\x20-\x7e]+$/.test(text);
  } catch (_) {
    return false;
  }
}

/**
 * 解析「绑定」指令：返回 null 表示不是绑定指令（交给后续中间件，不误拦普通句子）；
 * 返回 { tokens } 表示明确触发的绑定指令（tokens 可能为空数组，表示缺少代码；若代码格式非法将在后续步骤明确提示）。
 * 兼容：绑定My0wLTQ= / 绑定+g12345678 / 绑定 box g12345678 / 绑定box g12345678 / box绑定 g12345678
 */
function parseBindCommand(plainText) {
  const text = String(plainText || '').trim();
  const explicitMatch = /^(?:绑定(?:\s*box)?|box\s*绑定)(?:[\s+]+([\s\S]*)|())$/i.exec(text);
  if (explicitMatch) {
    const rest = String(explicitMatch[1] || '').replace(/^[\s+]+/, '').trim();
    if (!rest) return { tokens: [] };
    return { tokens: rest.split(/\s+/).filter(Boolean) };
  }

  // 无空格紧凑写法（如 绑定My0wLTQ=）：仅当紧跟合法代码形态时命中，防止误拦「绑定身份证后无法解绑怎么办」等普通句子
  const compactMatch = /^绑定([^\s+][\s\S]*)$/i.exec(text);
  if (compactMatch) {
    const candidate = compactMatch[1].trim();
    if (!/\s/.test(candidate) && isLikelyBoxBindToken(candidate, false)) {
      return { tokens: [candidate] };
    }
  }
  return null;
}

function parseCodeQueryCommand(plainText) {
  const m =
    /^(?:查(?:看)?(?:绑定)?(?:短)?(?:代码|短码)|我的(?:绑定)?(?:短)?(?:代码|短码)|绑定(?:短)?(?:代码|短码))(?:\s+([\s\S]*)|[？?!！。.~～]*)$/i.exec(
      String(plainText || '').trim()
    );
  if (!m) return null;
  return { rawArg: String(m[1] || '').trim() };
}

function parseHifDeckCommand(plainText) {
  const m = /^hif\s*配卡(?:\s*([\s\S]*))?$/i.exec(String(plainText || '').trim());
  if (!m) return null;
  return { rawArg: String(m[1] || '').trim() };
}

const DEFAULT_HIF_PRIMARY_MIN_SP = 1;

/**
 * 从 hif配卡 参数中提取可选的 P 卡三花加成标记（3花 / 三花 / 3凸 / 三凸 / 4花 / 四花 / 满花，支持与 sp 连写如 2sp3花）
 * 仅按独立词或紧贴 <数字>sp 的连写形式识别，不误伤「花海咲季」「花海佑芽」等角色名。
 */
function extractHifPotentialOption(rawQuery) {
  const text = String(rawQuery || '').trim();
  if (!text) return { ok: true, idolPotential3: false, remainQuery: '' };

  const tokens = text.split(/\s+/).filter(Boolean);
  const remainTokens = [];
  let idolPotential3 = false;

  for (const tok of tokens) {
    const normalized = tok.replace(/[\uFF01-\uFF5E]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
    );
    if (/^(?:3|三|4|四|满|滿)[花凸]$/i.test(normalized)) {
      idolPotential3 = true;
      continue;
    }
    const spThenPot = /^(\d+sp)(?:3|三|4|四|满|滿)[花凸]$/i.exec(normalized);
    if (spThenPot) {
      idolPotential3 = true;
      remainTokens.push(spThenPot[1]);
      continue;
    }
    const potThenSp = /^(?:3|三|4|四|满|滿)[花凸](\d+sp)$/i.exec(normalized);
    if (potThenSp) {
      idolPotential3 = true;
      remainTokens.push(potThenSp[1]);
      continue;
    }
    remainTokens.push(tok);
  }

  return {
    ok: true,
    idolPotential3,
    remainQuery: remainTokens.join(' '),
  };
}

/**
 * 从 hif配卡 参数中提取可选的 SP 卡下限（0sp / 1sp / 2sp / 3sp，大小写不敏感）
 * 未显式指定时默认 1sp（主练属性至少 1 张 SP 卡）；传入 0sp 可取消限制。
 */
function extractHifSpOption(rawQuery) {
  const text = String(rawQuery || '').trim();
  if (!text) return { ok: true, primaryMinSp: DEFAULT_HIF_PRIMARY_MIN_SP, explicitSp: false, remainQuery: '' };

  const tokens = text.split(/\s+/).filter(Boolean);
  const remainTokens = [];
  let specifiedSp = null;

  for (const tok of tokens) {
    const normalized = tok.replace(/[\uFF01-\uFF5E]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
    );
    const m = /^(\d+)sp$/i.exec(normalized);
    if (!m) {
      remainTokens.push(tok);
      continue;
    }
    const n = Number(m[1]);
    if (n < 0 || n > 3) {
      return {
        ok: false,
        error: `SP 卡下限仅支持 0sp / 1sp / 2sp / 3sp（默认 1sp，你输入了 ${truncateText(tok, 16)}）。`,
      };
    }
    if (specifiedSp !== null && specifiedSp !== n) {
      return {
        ok: false,
        error: `请勿同时指定多个不同的 SP 卡下限（${specifiedSp}sp 与 ${n}sp）。`,
      };
    }
    specifiedSp = n;
  }

  return {
    ok: true,
    primaryMinSp: specifiedSp !== null ? specifiedSp : DEFAULT_HIF_PRIMARY_MIN_SP,
    explicitSp: specifiedSp !== null,
    remainQuery: remainTokens.join(' '),
  };
}

function parseSlangCommand(plainText) {
  return /^(?:黑话|黑话表)$/i.test(String(plainText || '').trim());
}

function parseUpdateCardsCommand(plainText) {
  const clean = String(plainText || '')
    .trim()
    .replace(/[？?!！。.~～]+$/g, '')
    .trim();
  return /^(?:更新支援卡表|更新支援卡|更新卡池|更新hif卡表)$/i.test(clean);
}

function isInsideRoot(targetPath, rootPath) {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveRealpathOrSelf(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch (_) {
    return path.resolve(targetPath);
  }
}

function assertRealpathInsideRoot(targetPath, rootPath, errorMsg) {
  if (!fs.existsSync(targetPath)) return targetPath;
  const realTarget = fs.realpathSync(targetPath);
  const realRoot = resolveRealpathOrSelf(rootPath);
  if (!isInsideRoot(realTarget, realRoot)) {
    throw new Error(errorMsg);
  }
  return realTarget;
}

function resolveSafeXlsxPath(baseDir, dataDir, configuredPath) {
  const raw = String(configuredPath ?? '').trim();
  if (!raw || raw.includes('\0')) {
    throw new Error('支援卡表格路径配置无效');
  }
  const safeDataDir = path.resolve(dataDir);
  const safeBaseDir = path.resolve(baseDir || safeDataDir);

  if (path.isAbsolute(raw)) {
    const resolved = path.resolve(raw);
    const inData = isInsideRoot(resolved, safeDataDir);
    const inBase = isInsideRoot(resolved, safeBaseDir);
    if (!inData && !inBase) {
      throw new Error('拒绝访问越界路径：表格路径必须位于 dataDir 或 baseDir 目录之内');
    }
    if (fs.existsSync(resolved)) {
      const realTarget = fs.realpathSync(resolved);
      const allowedReal =
        (inData && isInsideRoot(realTarget, resolveRealpathOrSelf(safeDataDir))) ||
        (inBase && isInsideRoot(realTarget, resolveRealpathOrSelf(safeBaseDir)));
      if (!allowedReal) {
        throw new Error('拒绝访问越界路径：表格真实路径（含符号链接）不得跳出允许目录');
      }
      return realTarget;
    }
    return resolved;
  }

  const dataCandidate = path.resolve(safeDataDir, raw);
  if (!isInsideRoot(dataCandidate, safeDataDir)) {
    throw new Error('拒绝访问越界路径：相对表格路径不得跳出 dataDir');
  }
  if (fs.existsSync(dataCandidate)) {
    return assertRealpathInsideRoot(
      dataCandidate,
      safeDataDir,
      '拒绝访问越界路径：表格真实路径（含符号链接）不得跳出 dataDir'
    );
  }
  const baseCandidate = path.resolve(safeBaseDir, raw);
  if (isInsideRoot(baseCandidate, safeBaseDir) && fs.existsSync(baseCandidate)) {
    return assertRealpathInsideRoot(
      baseCandidate,
      safeBaseDir,
      '拒绝访问越界路径：表格真实路径（含符号链接）不得跳出 baseDir'
    );
  }
  return dataCandidate;
}

async function writeFileAtomicWithBackup(filePath, content) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  try {
    const stat = await fs.promises.stat(filePath);
    if (stat.isFile()) {
      await fs.promises.copyFile(filePath, `${filePath}.bak-prev`);
    }
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  try {
    await fs.promises.writeFile(tmpPath, content);
    await fs.promises.chmod(tmpPath, 0o644);
    await fs.promises.rename(tmpPath, filePath);
  } catch (err) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function writeJsonBatchWithRollback(updates) {
  const written = [];
  try {
    for (const [target, data] of updates) {
      const existed = fs.existsSync(target);
      await writeFileAtomicWithBackup(target, JSON.stringify(data, null, 2));
      written.push({ target, existed });
    }
  } catch (error) {
    const failures = [];
    for (const { target, existed } of written.reverse()) {
      try {
        if (existed) await fs.promises.rename(`${target}.bak-prev`, target);
        else await fs.promises.unlink(target);
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
    }
    if (failures.length) throw new AggregateError([error, ...failures], '卡表更新失败，部分文件回滚失败');
    throw error;
  }
}

function resolveSlangCooldownKey(session) {
  const platform = (session && session.platform) || 'unknown';
  if (session && session.guildId) {
    return `${platform}:guild:${session.guildId}`;
  }
  if (session && session.channelId && !session.isDirect) {
    return `${platform}:channel:${session.channelId}`;
  }
  const uid = (session && (session.userId || session.channelId)) || 'anonymous';
  return `${platform}:user:${uid}`;
}

function loadSlangSheetBuffer(dataDir, cached = null) {
  const candidates = [
    path.join(dataDir, 'data', 's_card_slang_sheet.jpg'),
    path.join(__dirname, 'data', 's_card_slang_sheet.jpg'),
  ];
  for (const filePath of candidates) {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (_) {
      continue;
    }
    if (!stat.isFile()) continue;
    if (
      cached &&
      cached.filePath === filePath &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size &&
      Buffer.isBuffer(cached.buffer)
    ) {
      return cached;
    }
    return {
      filePath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      buffer: fs.readFileSync(filePath),
    };
  }
  return null;
}

function buildFullSupportBoxLbs(supportCatalog, supportMap) {
  const boxLbs = {};
  for (const c of supportCatalog || []) {
    boxLbs[c.key] = -1;
  }
  for (const [k, lb] of Object.entries(supportMap || {})) {
    boxLbs[k] = lb;
  }
  return boxLbs;
}

function formatHifResolveError(resolved, botName) {
  if (!resolved || resolved.reason === 'empty') {
    return `请附上 P 卡名称或「角色名 + 流派」，例如：@${botName} hif配卡 姬崎莉波 ガラクタロード（默认 1sp、自动择优回忆、理性默认不带小饮料；可加 0sp~3sp、3花/满花 或 hp1_参数码）`;
  }
  if (resolved.reason === 'need_plan_or_card') {
    const example = resolved.sampleCardName || '感性';
    return `请补充【${resolved.characterName}】的流派（感性/理性/非凡）或具体 P 卡名，例如：@${botName} hif配卡 ${resolved.characterName} ${example}`;
  }
  if (resolved.reason === 'ambiguous_name') {
    return `【${truncateText(resolved.query, 24)}】对应多张不同角色或流派的 P 卡，请加上角色名，例如：${resolved.examples.join(' / ')}`;
  }
  return `未找到匹配「${truncateText(resolved.query, 24)}」的 P 卡，请检查卡名或发送「角色名 + 卡名/流派」。`;
}

function buildHelpMessage(config, catalog) {
  const bot = config.botDisplayName || 'Bot';
  const safeHost = formatSafeWebHost(config.webUrl);
  const queryRecallSec =
    config.boxQueryRecallSeconds === undefined ? 30 : Math.max(0, Number(config.boxQueryRecallSeconds) || 0);
  const queryRecallHint = queryRecallSec > 0 ? `（${queryRecallSec} 秒后自动撤回）` : '';
  const slangCdSec =
    config.slangCooldownSeconds === undefined ? 120 : Math.max(0, Number(config.slangCooldownSeconds) || 0);
  const slangCdHint =
    slangCdSec <= 0
      ? ''
      : slangCdSec % 60 === 0
        ? `（群共享 ${slangCdSec / 60} 分钟冷却）`
        : `（群共享 ${slangCdSec} 秒冷却）`;
  const codeRecallSec =
    config.codeQueryRecallSeconds === undefined ? 60 : Math.max(0, Number(config.codeQueryRecallSeconds) || 0);
  const codeRecallHint = codeRecallSec > 0 ? `（群聊 ${codeRecallSec} 秒后自动撤回）` : '';
  const lines = [
    `【${bot} · 学园偶像大师 BOX 助手】`,
    safeHost
      ? `网页点卡工具（防风控脱敏域名）：${safeHost}（请将 · 换回 . 并在浏览器打开，或查看群公告入口）`
      : '网页工具：尚未配置自定义域名（当前已可直接发送 Base64 代码进行绑定与拼图）',
    '',
    '可用指令：',
    `1. @${bot} 绑定 — 获取网页入口与使用说明`,
    `2. @${bot} 绑定+代码 — 绑定/更新你的 BOX（例如：@${bot} 绑定 g12345678）`,
    `3. @${bot} 查代码 — 获取自己的 9 位绑定短码，方便回网页导入修改${codeRecallHint}`,
    `4. @${bot} 查box / 晒box — 生成自己的持卡统计与离线拼图${queryRecallHint}`,
    `5. @${bot} 查box 支援卡 / P卡 / 筱泽广 — 按分类或偶像查看自己的 BOX（仅支持查自己）`,
    `6. @${bot} 解绑box — 清除已绑定的数据`,
    `7. @${bot} hif配卡 <P卡名/角色+流派> [0sp|1sp|2sp|3sp] [3花] [hp1_参数码] — 根据已绑定 BOX 生成 5+1 零遮挡 6 配卡与 26 日行动日历图（默认 1sp、自动择优回忆、理性默认不带小饮料；加 3花/4花/满花 或 2sp3花 启用 P 卡三花加成，网页可勾选理性带小饮料/三花等自定义参数）`,
    `8. @${bot} 黑话 / 黑话表 — 获取 S 卡社区黑话对照长图${slangCdHint}`,
    `9. @${bot} 竞技场推荐 [赛季号] / 竞技场出图 <短码> — 查看本群竞技场推荐或渲染网页模拟结果图`,
    '',
    `当前收录：支援卡 ${catalog.support.length} 张 · P卡与皮肤 ${catalog.cidol.length} 项`,
  ];
  return lines.join('\n');
}

function formatSummaryText(ownerLabel, summary, mode, characterFilter) {
  const s = summary.support;
  const c = summary.cidol;
  if (mode === 'support') {
    return (
      `${ownerLabel} 的支援卡 BOX\n` +
      `总计 ${s.owned}/${s.total}（${s.percent}%）| SSR ${s.ssrOwned}/${s.ssrTotal}（满破 ${s.maxBreakSsr}）| SR ${s.srOwned}/${s.srTotal}（满破 ${s.maxBreakSr}）\n` +
      `Vo ${s.byAttr.vo.owned}/${s.byAttr.vo.total} · Da ${s.byAttr.da.owned}/${s.byAttr.da.total} · Vi ${s.byAttr.vi.owned}/${s.byAttr.vi.total} · As ${s.byAttr.as.owned}/${s.byAttr.as.total}`
    );
  }
  if (mode === 'cidol' && characterFilter) {
    const item = c.byCharacter.find((x) => x.code === characterFilter.code);
    const owned = item ? item.owned : 0;
    const total = item ? item.total : 0;
    const pct = item ? item.percent : 0;
    return `${ownerLabel} 的【${characterFilter.name}】P卡收集：${owned}/${total}（${pct}%）`;
  }
  if (mode === 'cidol') {
    return (
      `${ownerLabel} 的角色与皮肤 BOX\n` +
      `总计 ${c.owned}/${c.total}（${c.percent}%）| SSR ${c.ssrOwned}/${c.ssrTotal} · SR ${c.srOwned}/${c.srTotal} · R ${c.rOwned}/${c.rTotal}`
    );
  }
  return (
    `${ownerLabel} 的学马仕 BOX 统计\n` +
    `• 支援卡：${s.owned}/${s.total}（${s.percent}%），SSR ${s.ssrOwned} 张 / 满破 ${s.maxBreakTotal} 张\n` +
    `• 角色与皮肤：${c.owned}/${c.total}（${c.percent}%），SSR ${c.ssrOwned}/${c.ssrTotal}`
  );
}

function validateShortBindPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('短码记录格式无效');
  }
  for (const field of ['box', 'cidol']) {
    const val = body[field];
    if (val !== undefined && val !== null && typeof val !== 'string') {
      throw new Error(`短码记录字段 ${field} 格式无效`);
    }
  }
  return body;
}

async function readBoundedResponseText(res, maxBytes) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('短码服务返回的数据体积异常');
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('短码服务返回的数据体积异常');
      }
      chunks.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

async function fetchShortBindRecord(apiBase, code) {
  const rawBase = String(apiBase || '').trim();
  let parsedBase;
  try {
    parsedBase = new URL(rawBase);
  } catch (_) {
    throw new Error('短码服务地址配置无效');
  }
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    throw new Error('短码服务地址仅支持 http 或 https 协议');
  }
  const url = `${rawBase.replace(/\/$/, '')}/api/binds/${encodeURIComponent(code)}`;
  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let res;
    try {
      res = await fetch(url, {
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) continue;
      const reason = (err && err.cause && err.cause.code) || (err && err.code) || (err && err.message) || String(err);
      throw new Error(`连接短码服务超时或网络异常（${HifXlsxImporter.sanitizeErrorText(reason)}）`);
    }

    const lenHeader = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : null;
    if (lenHeader !== null && lenHeader !== undefined && lenHeader !== '' && Number(lenHeader) > MAX_SHORT_RECORD_CHARS) {
      await res.body?.cancel().catch(() => {});
      throw new Error('短码服务返回的数据体积异常');
    }

    let text = '';
    try {
      text = await readBoundedResponseText(res, MAX_SHORT_RECORD_CHARS);
    } catch (err) {
      if (err && err.message === '短码服务返回的数据体积异常') throw err;
      if (res.ok) {
        lastErr = err;
        if (attempt < maxAttempts) continue;
        throw new Error('读取短码服务响应失败');
      }
      text = '';
    }

    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (_) {
      body = null;
    }

    if (!res.ok) {
      const serverMsg = body && typeof body === 'object' && typeof body.message === 'string'
        ? HifXlsxImporter.sanitizeErrorText(body.message)
        : '';
      const errMsg = serverMsg || `读取短码 ${code} 失败（HTTP ${res.status}）`;
      if (res.status >= 500 && attempt < maxAttempts) {
        lastErr = new Error(errMsg);
        continue;
      }
      const err = new Error(errMsg);
      err.status = res.status;
      throw err;
    }
    return validateShortBindPayload(body);
  }

  throw lastErr || new Error(`读取短码 ${code} 失败`);
}

async function publishShortBindRecord(apiBase, box, cidol) {
  const rawBase = String(apiBase || '').trim();
  let parsedBase;
  try {
    parsedBase = new URL(rawBase);
  } catch (_) {
    throw new Error('短码服务地址配置无效');
  }
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    throw new Error('短码服务地址仅支持 http 或 https 协议');
  }
  const url = `${rawBase.replace(/\/$/, '')}/api/binds`;
  const payloadJson = JSON.stringify({
    box: String(box || ''),
    cidol: String(cidol || ''),
  });
  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: payloadJson,
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) continue;
      const reason = (err && err.cause && err.cause.code) || (err && err.code) || (err && err.message) || String(err);
      throw new Error(`连接短码服务超时或网络异常（${HifXlsxImporter.sanitizeErrorText(reason)}）`);
    }

    const lenHeader = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : null;
    if (lenHeader !== null && lenHeader !== undefined && lenHeader !== '' && Number(lenHeader) > MAX_SHORT_RECORD_CHARS) {
      await res.body?.cancel().catch(() => {});
      throw new Error('短码服务返回的数据体积异常');
    }

    let text = '';
    try {
      text = await readBoundedResponseText(res, MAX_SHORT_RECORD_CHARS);
    } catch (err) {
      if (err && err.message === '短码服务返回的数据体积异常') throw err;
      if (res.ok) {
        lastErr = err;
        if (attempt < maxAttempts) continue;
        throw new Error('读取短码服务响应失败');
      }
      text = '';
    }

    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (_) {
      body = null;
    }

    if (!res.ok) {
      const serverMsg = body && typeof body === 'object' && typeof body.message === 'string'
        ? HifXlsxImporter.sanitizeErrorText(body.message)
        : '';
      const errMsg = serverMsg || `生成短码失败（HTTP ${res.status}）`;
      if (res.status >= 500 && attempt < maxAttempts) {
        lastErr = new Error(errMsg);
        continue;
      }
      const err = new Error(errMsg);
      err.status = res.status;
      throw err;
    }

    const code = body && typeof body === 'object' && typeof body.code === 'string'
      ? body.code.trim().toLowerCase()
      : '';
    if (!SHORT_BIND_TOKEN_RE.test(code)) {
      throw new Error('短码服务返回的短码格式异常');
    }
    return { code, reused: Boolean(body.reused) };
  }

  throw lastErr || new Error('生成短码失败');
}

/**
 * 主动发送消息并在指定秒数后自动撤回（仅在拿到 messageId 且适配器支持 deleteMessage 时调度）
 * - recallSeconds<=0 或 bot 不支持 deleteMessage：原样返回 payload，交给 Koishi 默认发送
 * - 发送异常：若提供 fallbackText 则改发纯文字（再失败只记日志）；均返回 undefined，避免重复发送原 payload
 */
async function sendAndAutoRecall(ctx, session, payload, recallSeconds, logger, label = '消息', fallbackText) {
  const delaySec = Number(recallSeconds) || 0;
  if (
    delaySec <= 0 ||
    !session ||
    typeof session.send !== 'function' ||
    !session.bot ||
    typeof session.bot.deleteMessage !== 'function'
  ) {
    return payload;
  }

  const warn = (...args) => {
    if (logger && typeof logger.warn === 'function') logger.warn(...args);
  };
  const errText = (err) => (err && err.message ? err.message : err);

  let sentIds;
  try {
    sentIds = await session.send(payload);
  } catch (err) {
    warn('发送%s异常：%s', label, errText(err));
    if (!fallbackText) return undefined;
    try {
      sentIds = await session.send(textReply(fallbackText));
    } catch (err2) {
      warn('发送%s文字兜底同样失败：%s', label, errText(err2));
      return undefined;
    }
  }

  const ids = Array.isArray(sentIds) ? sentIds.filter(Boolean) : [];
  const channelId = session.channelId || '';
  if (!ids.length || !channelId) {
    warn('%s未拿到 messageId 或 channelId，跳过自动撤回', label);
    return undefined;
  }

  const schedule = (fn, ms) =>
    ctx && typeof ctx.setTimeout === 'function' ? ctx.setTimeout(fn, ms) : setTimeout(fn, ms);

  schedule(async () => {
    for (const msgId of ids) {
      try {
        await session.bot.deleteMessage(channelId, msgId);
        if (logger && typeof logger.info === 'function') {
          logger.info('已自动撤回%s msgId=%s channel=%s (delay=%ss)', label, msgId, channelId, delaySec);
        }
      } catch (err) {
        warn('自动撤回%s失败 msgId=%s channel=%s: %s', label, msgId, channelId, errText(err));
      }
    }
  }, delaySec * 1000);

  return undefined;
}

function apply(ctx, config) {
  const logger = ctx.logger('gkms-box');
  let solver = null;
  const dataDir = resolveDataDir(ctx.baseDir, config.dataDir);
  let catalog;

  try {
    catalog = loadCatalog(dataDir);
    logger.info(
      '已加载学马仕卡池目录：角色 %d 名、支援卡 %d 张、P卡 %d 项 (目录: %s)',
      Object.keys(catalog.characters).length,
      catalog.support.length,
      catalog.cidol.length,
      dataDir
    );
  } catch (err) {
    logger.error('加载学马仕卡池目录失败：%s', err.message);
    return;
  }

  const renderCooldowns = new Map();
  const activeRenderTokens = new Map();
  const slangCooldowns = new Map();
  const codeQueryCooldowns = new Map();
  const codeQueryInFlight = new Set();
  const bindLocks = new Map();
  let isUpdatingCards = false;

  const acquireRenderCooldown = (session) => {
    const isBypass = isAdminSession(ctx, session);
    const cdMs = (config.cooldownSeconds || 0) * 1000;
    if (isBypass || cdMs <= 0 || !session || !session.userId) {
      return { ok: true, remainSeconds: 0, commit() {}, release() {} };
    }
    const key = `${session.platform || 'unknown'}:${String(session.userId)}`;
    const now = Date.now();
    const maxActiveLockMs = Math.max(cdMs, MAX_ACTIVE_RENDER_LOCK_MS);
    const activeEntry = activeRenderTokens.get(key);
    if (activeEntry && now - activeEntry.startedAt >= maxActiveLockMs) {
      activeRenderTokens.delete(key);
    }
    const lastTs = renderCooldowns.get(key) || 0;
    const diff = now - lastTs;
    if (activeRenderTokens.has(key)) {
      const remain = diff < cdMs ? Math.ceil((cdMs - diff) / 1000) : 1;
      return { ok: false, remainSeconds: Math.max(1, remain), commit() {}, release() {} };
    }
    if (diff < cdMs) {
      return { ok: false, remainSeconds: Math.ceil((cdMs - diff) / 1000), commit() {}, release() {} };
    }
    const token = Symbol('render-cooldown');
    activeRenderTokens.set(key, { token, startedAt: now });
    renderCooldowns.set(key, now);
    return {
      ok: true,
      remainSeconds: 0,
      commit() {
        const cur = activeRenderTokens.get(key);
        if (cur && cur.token === token) {
          activeRenderTokens.delete(key);
          renderCooldowns.set(key, Date.now());
        }
      },
      release() {
        const cur = activeRenderTokens.get(key);
        if (cur && cur.token === token) {
          activeRenderTokens.delete(key);
          renderCooldowns.delete(key);
        }
      },
    };
  };

  let handleArena = null;
  const getTotalPendingCount = () =>
    (solver ? solver.pending.size : 0) +
    renderer.getPendingRenderCount() +
    (handleArena && typeof handleArena.getInFlightCount === 'function' ? handleArena.getInFlightCount() : 0);

  handleArena = installArena(ctx, config, {
    canTriggerInSession, isAdminSession, textReply, renderer, logger,
    getPendingCount: getTotalPendingCount,
    acquireRenderCooldown,
    imageReply: (buffer, code) => [
      h.image(buffer, 'image/jpeg', { title: 'gkms_arena.jpg' }),
      h.text('\n竞技场短码：' + code + '（可在网页竞技场模拟页输入短码还原）'),
    ],
  });

  const runWithBindLock = (userKey, task) => {
    const prev = bindLocks.get(userKey) || Promise.resolve();
    const next = prev.then(task, task);
    const cleanup = next.finally(() => {
      if (bindLocks.get(userKey) === cleanup) {
        bindLocks.delete(userKey);
      }
    });
    bindLocks.set(userKey, cleanup);
    return next;
  };

  const { HifWorker } = require('./hif-worker');
  solver = new HifWorker();
  ctx.on?.('dispose', () => solver.close());
  let hifEngine = null;
  try {
    hifEngine = HifPlanner.loadHifEngine(dataDir);
    logger.info(
      '已加载 HIF 配卡算分引擎：%d 张支援卡公式 (%d/%d 线性校验通过)',
      hifEngine.cardCount,
      hifEngine.verifiedCount,
      hifEngine.totalChecks
    );
  } catch (err) {
    logger.warn('加载 HIF 配卡算分引擎失败（hif配卡功能暂不可用）：%s', err.message);
  }

  let slangSheet = null;
  try {
    slangSheet = loadSlangSheetBuffer(dataDir);
    if (slangSheet) {
      logger.info('已加载 S 卡黑话对照表：%s (%d bytes)', slangSheet.filePath, slangSheet.buffer.length);
    } else {
      logger.warn('未找到 S 卡黑话对照表 s_card_slang_sheet.jpg（黑话表指令暂不可用）');
    }
  } catch (err) {
    logger.warn('加载 S 卡黑话对照表失败：%s', err.message);
  }

  ctx.model.extend(
    'gkms_box_binding',
    {
      userKey: 'string',
      shortCode: 'string',
      supportCode: 'text',
      cidolCode: 'text',
      supportCount: 'unsigned',
      cidolCount: 'unsigned',
      updatedAt: 'timestamp',
    },
    { primary: 'userKey' }
  );

  const sweepExpiredCooldowns = () => {
    const cdMs = (config.cooldownSeconds || 0) * 1000;
    const maxActiveLockMs = Math.max(cdMs, MAX_ACTIVE_RENDER_LOCK_MS);
    const slangCdSec = config.slangCooldownSeconds === undefined ? 120 : Number(config.slangCooldownSeconds) || 0;
    const slangCdMs = slangCdSec * 1000;
    const codeCdSec = config.codeQueryCooldownSeconds === undefined ? 10 : Number(config.codeQueryCooldownSeconds) || 0;
    const codeCdMs = codeCdSec * 1000;
    const now = Date.now();
    for (const [key, entry] of activeRenderTokens) {
      if (!entry || now - entry.startedAt >= maxActiveLockMs) {
        activeRenderTokens.delete(key);
      }
    }
    for (const [key, ts] of renderCooldowns) {
      if (!activeRenderTokens.has(key) && now - ts >= cdMs) {
        renderCooldowns.delete(key);
      }
    }
    for (const [key, ts] of slangCooldowns) {
      if (now - ts >= slangCdMs) slangCooldowns.delete(key);
    }
    for (const [key, ts] of codeQueryCooldowns) {
      if (now - ts >= codeCdMs) codeQueryCooldowns.delete(key);
    }
  };

  if (typeof ctx.setInterval === 'function') {
    ctx.setInterval(sweepExpiredCooldowns, COOLDOWN_SWEEP_INTERVAL_MS);
  }

  ctx.middleware(async (session, next) => {
    const plainText = extractPlainText(session);
    if (!plainText) return next();
    const arenaCommand = parseArenaCommand(plainText);
    if (arenaCommand) return handleArena(session, next, arenaCommand);

    const isUpdateCards = parseUpdateCardsCommand(plainText);
    const isHelp = isUpdateCards ? false : /^(?:绑定|box帮助|boxhelp)$/i.test(plainText);
    const codeQueryCmd = isUpdateCards || isHelp ? null : parseCodeQueryCommand(plainText);
    const bindCmd = isUpdateCards || isHelp || codeQueryCmd ? null : parseBindCommand(plainText);
    const queryMatch = isUpdateCards || isHelp || codeQueryCmd || bindCmd ? null : /^(?:查|晒)\s*box([\s\S]*)$/i.exec(plainText);
    const unbindMatch = isUpdateCards ? false : /^解绑\s*box$/i.test(plainText);
    const hifCmd = isUpdateCards || isHelp || codeQueryCmd || bindCmd || queryMatch || unbindMatch ? null : parseHifDeckCommand(plainText);
    const isSlang =
      isUpdateCards || isHelp || codeQueryCmd || bindCmd || queryMatch || unbindMatch || hifCmd ? false : parseSlangCommand(plainText);

    if (!isUpdateCards && !isHelp && !codeQueryCmd && !bindCmd && !queryMatch && !unbindMatch && !hifCmd && !isSlang) {
      return next();
    }

    if (isUpdateCards) {
      if (!(Boolean(session && session.isDirect) || isMentioningBot(session))) {
        return next();
      }
      if (!isAdminSession(ctx, session)) {
        logger.info('[admin-update] 非管理员触发更新支援卡表已静默忽略 user=%s', (session && session.userId) || 'unknown');
        return undefined;
      }
      if (isUpdatingCards) {
        return textReply('正在更新支援卡表，请稍后再试。');
      }

      isUpdatingCards = true;
      const tStart = Date.now();
      try {
        let xlsxPath;
        try {
          xlsxPath = resolveSafeXlsxPath(
            ctx.baseDir || process.cwd(),
            dataDir,
            config.supportXlsxPath === undefined ? 'support_cards.xlsx' : config.supportXlsxPath
          );
        } catch (err) {
          return textReply(`更新支援卡表失败：${HifXlsxImporter.sanitizeErrorText(err && err.message ? err.message : err)}`);
        }

        const displayXlsxPath = (() => {
          const relToData = path.relative(path.resolve(dataDir), path.resolve(xlsxPath));
          if (relToData && !relToData.startsWith('..') && !path.isAbsolute(relToData)) {
            return relToData.replace(/\\/g, '/');
          }
          return path.basename(xlsxPath) || 'support_cards.xlsx';
        })();

        let statXlsx;
        try {
          statXlsx = fs.statSync(xlsxPath);
        } catch (_) {
          return textReply(`未找到支援卡表格文件：${displayXlsxPath}\n请将飞书导出的 .xlsx 放入对应目录后重试。`);
        }
        if (!statXlsx.isFile()) {
          return textReply(`支援卡表格路径不是普通文件：${displayXlsxPath}`);
        }
        if (statXlsx.size > 80 * 1024 * 1024) {
          return textReply(`支援卡表格文件过大（${statXlsx.size} bytes），超过 80 MB 上限。`);
        }

        // 流程 A：可选同步上游卡池目录（失败自动降级使用本地目录）
        let nextCatalog = catalog;
        let catalogStatusText = '沿用本地目录（未开启在线同步）';
        if (config.syncUpstreamCatalog !== false) {
          try {
            const up = await HifXlsxImporter.fetchUpstreamCatalog({
              proxyUrl: config.upstreamProxyUrl || '',
            });
            if (
              !up ||
              !Array.isArray(up.support) ||
              up.support.length < 100 ||
              !Array.isArray(up.cidol) ||
              up.cidol.length < 100
            ) {
              throw new Error('上游返回卡池数量异常');
            }
            const nextSupportByKey = {};
            for (const c of up.support) nextSupportByKey[c.key] = c;
            const potentialSynced = up.potentialSynced !== false;
            const oldCidolByKey = catalog && catalog.cidolByKey ? catalog.cidolByKey : {};
            const mergedCidol = up.cidol.map((entry) => {
              if (!entry || !entry.key) return entry;
              const oldEntry = Object.prototype.hasOwnProperty.call(oldCidolByKey, entry.key)
                ? oldCidolByKey[entry.key]
                : null;
              if (oldEntry && oldEntry.potential3 && (!potentialSynced || !entry.potential3)) {
                return { ...entry, potential3: { ...oldEntry.potential3 } };
              }
              return entry;
            });
            const nextCidolByKey = {};
            for (const s of mergedCidol) nextCidolByKey[s.key] = s;
            nextCatalog = {
              characters: up.characters || catalog.characters,
              support: up.support,
              supportByKey: nextSupportByKey,
              cidol: mergedCidol,
              cidolByKey: nextCidolByKey,
              meta: up.meta || catalog.meta,
            };
            catalogStatusText = `已在线同步上游目录（S卡 ${up.support.length} 张 / P卡 ${mergedCidol.length} 项）`;
            if (!potentialSynced) {
              catalogStatusText += '；IdolCardPotential.yaml 拉取失败，已保留本地三花数据';
            }
          } catch (err) {
            const safeMsg = HifXlsxImporter.sanitizeErrorText(err && err.message ? err.message : err);
            logger.warn('[admin-update] 上游目录拉取失败，已降级沿用本地目录：%s', safeMsg);
            catalogStatusText = `上游目录拉取失败，已降级沿用本地目录（${truncateText(safeMsg, 80)}）`;
          }
        }

        // 流程 B：解析 Excel + 严格安全闸门 + 保留手工补录卡 + 内存验算 + 原子热重载 HIF
        let extracted;
        let extractedPayload;
        let nextEngine;
        let preservedCards = [];
        const hifTargetPath = path.join(dataDir, 'data', 'hif_cards.json');
        try {
          extracted = HifXlsxImporter.extractHifCardsFromXlsx(xlsxPath, nextCatalog.support);

          if (Array.isArray(extracted.unmatchedNames) && extracted.unmatchedNames.length > 0) {
            const unmatchedPreview =
              extracted.unmatchedNames.slice(0, 10).join('、') +
              (extracted.unmatchedNames.length > 10 ? ` 等 ${extracted.unmatchedNames.length} 张` : '');
            throw new Error(
              `存在 ${extracted.unmatchedNames.length} 张未匹配卡池图鉴的支援卡（${unmatchedPreview}），请先更新图鉴或补充别名映射后再导入`
            );
          }

          const unexpectedFailures = Array.isArray(extracted.unexpectedSelfCheckFailures)
            ? extracted.unexpectedSelfCheckFailures
            : null;
          const knownTypos = Number(extracted.knownSelfCheckTypos) || 0;
          const rawFailCount = Math.max(0, (Number(extracted.selfCheckTotal) || 0) - (Number(extracted.selfCheckPassed) || 0));
          const effectiveFailCount = unexpectedFailures ? unexpectedFailures.length : Math.max(0, rawFailCount - knownTypos);
          if ((Number(extracted.selfCheckTotal) || 0) > 0 && effectiveFailCount > 0) {
            const detailPreview =
              unexpectedFailures && unexpectedFailures.length > 0
                ? unexpectedFailures
                    .slice(0, 4)
                    .map((f) => `${f.supportKey || f.jpName}[槽${f.slot}:D=${f.valD}/J=${f.valJ}]`)
                    .join('、') + (unexpectedFailures.length > 4 ? ` 等 ${unexpectedFailures.length} 项` : '')
                : `${extracted.selfCheckPassed}/${extracted.selfCheckTotal}`;
            throw new Error(`满破公式自检未通过（不一致项：${detailPreview}），已拒绝覆盖线上公式`);
          }

          // 自动保留当前 hif_cards.json / hifEngine.cards 中已存在但本次表格尚未收录的合法补录卡
          const extractedKeys = new Set(extracted.cards.map((c) => c.supportKey).filter(Boolean));
          const oldCardSources = [];
          if (fs.existsSync(hifTargetPath)) {
            try {
              const diskData = JSON.parse(fs.readFileSync(hifTargetPath, 'utf8'));
              if (diskData && Array.isArray(diskData.cards)) oldCardSources.push(...diskData.cards);
            } catch (_) {
              // 忽略损坏旧文件，回退内存 hifEngine
            }
          }
          if (hifEngine && Array.isArray(hifEngine.cards)) {
            oldCardSources.push(...hifEngine.cards);
          }

          let maxId = extracted.cards.reduce((mx, c) => Math.max(mx, Number(c.id) || 0), 0);
          const preservedSeen = new Set();
          for (const oldCard of oldCardSources) {
            const sk = oldCard && typeof oldCard.supportKey === 'string' ? oldCard.supportKey.trim() : '';
            if (!sk || extractedKeys.has(sk) || preservedSeen.has(sk)) continue;
            if (!nextCatalog.supportByKey || !Object.prototype.hasOwnProperty.call(nextCatalog.supportByKey, sk)) {
              continue;
            }
            preservedSeen.add(sk);
            const cloned = JSON.parse(JSON.stringify(oldCard));
            maxId += 1;
            cloned.id = maxId;
            preservedCards.push(cloned);
          }

          const mergedCards = preservedCards.length > 0 ? [...extracted.cards, ...preservedCards] : extracted.cards;
          const mergedSource =
            preservedCards.length > 0
              ? `${extracted.source} + 保留补录(${preservedCards.map((c) => c.supportKey).join(',')})`
              : extracted.source;

          extractedPayload = {
            source: mergedSource,
            cardCount: mergedCards.length,
            supportMatchCount: extracted.supportMatchCount + preservedCards.length,
            selfCheckPassed: extracted.selfCheckPassed,
            selfCheckTotal: extracted.selfCheckTotal,
            cards: mergedCards,
          };
          nextEngine = HifPlanner.buildHifEngineFromData(extractedPayload, hifTargetPath);
        } catch (err) {
          const safeMsg = HifXlsxImporter.sanitizeErrorText(err && err.message ? err.message : err);
          logger.error('[admin-update] 表格解析或内存验算失败，未覆盖线上 HIF 公式与黑话图：%s', safeMsg);
          return textReply(`更新支援卡表失败（原有 HIF 公式与黑话图未被修改）：${truncateText(safeMsg, 180)}`);
        }

        const prevKeys = new Set(
          (hifEngine && Array.isArray(hifEngine.cards) ? hifEngine.cards : [])
            .map((c) => c.supportKey)
            .filter(Boolean)
        );
        const addedCards = extractedPayload.cards.filter((c) => c.supportKey && !prevKeys.has(c.supportKey));

        const updates = [];
        if (nextCatalog !== catalog) {
          for (const key of ['characters', 'support', 'cidol', 'meta']) {
            if (nextCatalog[key] !== catalog[key]) {
              updates.push([path.join(dataDir, 'data', `${key}.json`), nextCatalog[key]]);
            }
          }
        }
        updates.push([hifTargetPath, extractedPayload]);
        await writeJsonBatchWithRollback(updates);
        catalog = nextCatalog;
        hifEngine = nextEngine;
        HifPlanner.clearHifEngineCache();

        // 流程 C：可选使用 Puppeteer 重绘黑话长图并热更新缓存
        let slangStatusText = '未开启黑话表重绘';
        if (config.regenerateSlangOnUpdate !== false) {
          if (ctx.puppeteer && typeof ctx.puppeteer.page === 'function') {
            try {
              const renderedSlang = await renderer.renderSlangSheetImage({
                getPage: () => ctx.puppeteer.page(),
                dataDir,
                cards: extractedPayload.cards,
                supportCatalog: catalog.support,
              });
              if (!renderedSlang || !Buffer.isBuffer(renderedSlang.buffer) || renderedSlang.buffer.length === 0 || renderedSlang.oversized) {
                throw new Error('黑话图渲染结果为空或体积超限');
              }
              const slangOutPath = path.join(dataDir, 'data', 's_card_slang_sheet.jpg');
              await writeFileAtomicWithBackup(slangOutPath, renderedSlang.buffer);
              const statSlang = fs.statSync(slangOutPath);
              slangSheet = {
                filePath: slangOutPath,
                mtimeMs: statSlang.mtimeMs,
                size: statSlang.size,
                buffer: renderedSlang.buffer,
              };
              slangStatusText = `已重绘并热刷新（${renderedSlang.buffer.length} bytes）`;
            } catch (err) {
              const safeMsg = HifXlsxImporter.sanitizeErrorText(err && err.message ? err.message : err);
              logger.warn('[admin-update] 黑话表重绘失败（HIF 引擎已热重载）：%s', safeMsg);
              slangStatusText = `重绘失败（已保留现有黑话图）：${truncateText(safeMsg, 80)}`;
            }
          } else {
            slangStatusText = '跳过黑话表重绘（puppeteer 不可用）';
          }
        }

        const newAliasText = addedCards.length
          ? addedCards
              .slice(0, 12)
              .map((c) => `${c.supportKey}${c.alias ? `(${c.alias})` : ''}`)
              .join('、') + (addedCards.length > 12 ? ` 等 ${addedCards.length} 张` : '')
          : '无新增卡号（已全量重载现有公式）';

        const preservedText = preservedCards.length
          ? `已自动保留 ${preservedCards.length} 张表格尚未收录的补录支援卡（如 ${preservedCards
              .slice(0, 8)
              .map((c) => c.supportKey)
              .join('、')}${preservedCards.length > 8 ? ' 等' : ''}）`
          : '';

        const elapsedMs = Date.now() - tStart;
        logger.info(
          '[admin-update] 热更新完成 cards=%d verified=%d/%d added=%d preserved=%d elapsed=%dms',
          nextEngine.cardCount,
          nextEngine.verifiedCount,
          nextEngine.totalChecks,
          addedCards.length,
          preservedCards.length,
          elapsedMs
        );

        const replyLines = [
          `支援卡表热更新完成（${elapsedMs}ms，已免重启即时生效）：`,
          `• 卡池目录：${catalogStatusText}`,
          `• 当前收录：支援卡 ${catalog.support.length} 张 · P卡与皮肤 ${catalog.cidol.length} 项`,
          `• HIF 公式：共 ${nextEngine.cardCount} 张（线性校验 ${nextEngine.verifiedCount}/${nextEngine.totalChecks}，匹配 ${extractedPayload.supportMatchCount}/${extractedPayload.cardCount}）`,
          `• 本次新增：${newAliasText}`,
        ];
        if (preservedText) {
          replyLines.push(`• 补录保留：${preservedText}`);
        }
        replyLines.push(`• 黑话长图：${slangStatusText}`);
        return textReply(replyLines.join('\n'));
      } finally {
        isUpdatingCards = false;
      }
    }

    if (!canTriggerInSession(config, session)) {
      return next();
    }

    const botName = config.botDisplayName || 'Bot';

    if (isHelp) {
      return textReply(buildHelpMessage(config, catalog));
    }

    if (isSlang) {
      try {
        slangSheet = loadSlangSheetBuffer(dataDir, slangSheet);
      } catch (err) {
        logger.warn('刷新 S 卡黑话对照表失败：%s', err && err.message ? err.message : err);
        slangSheet = null;
      }
      if (!slangSheet || !slangSheet.buffer) {
        return textReply('S 卡黑话对照表尚未准备就绪，请联系管理员检查 s_card_slang_sheet.jpg 文件。');
      }

      const isBypass = isAdminSession(ctx, session);
      const slangCdSec =
        config.slangCooldownSeconds === undefined ? 120 : Number(config.slangCooldownSeconds) || 0;
      const slangCdMs = slangCdSec * 1000;
      const slangKey = resolveSlangCooldownKey(session);
      if (!isBypass && slangCdMs > 0) {
        const lastTs = slangCooldowns.get(slangKey) || 0;
        const diff = Date.now() - lastTs;
        if (diff < slangCdMs) {
          const remain = Math.ceil((slangCdMs - diff) / 1000);
          return textReply(`黑话表正在冷却中，请 ${remain} 秒后再试。`);
        }
        slangCooldowns.set(slangKey, Date.now());
      }

      return h.image(slangSheet.buffer, 'image/jpeg', { title: 'gkms_s_card_slang_sheet.jpg' });
    }

    if (!session.userId) {
      return textReply('无法识别你的账号，暂不支持该会话。');
    }

    const platform = session.platform || 'unknown';
    const userId = String(session.userId);
    const userKey = `${platform}:${userId}`;

    if (unbindMatch) {
      return await runWithBindLock(userKey, async () => {
        const existing = await ctx.database.get('gkms_box_binding', { userKey });
        if (!existing.length) {
          return textReply('你还没有绑定过 BOX 记录哦。');
        }
        await ctx.database.remove('gkms_box_binding', { userKey });
        return textReply('已清除你绑定的学马仕 BOX 数据。');
      });
    }

    if (codeQueryCmd) {
      const targetAt = extractTargetMention(session);
      if ((targetAt && String(targetAt.id) !== userId) || /[@＠]\S+/.test(codeQueryCmd.rawArg)) {
        return textReply('为了保护隐私，仅支持查询自己的绑定代码，不支持 @群友 查看对方的代码哦。');
      }
      if (codeQueryCmd.rawArg) {
        return textReply(`直接发送「@${botName} 查代码」即可查询自己的 9 位绑定短码，无需附加其他参数。`);
      }

      const isBypass = isAdminSession(ctx, session);
      const codeCdSec =
        config.codeQueryCooldownSeconds === undefined ? 10 : Math.max(0, Number(config.codeQueryCooldownSeconds) || 0);
      const codeCdMs = codeCdSec * 1000;
      if (!isBypass && codeCdMs > 0) {
        const lastTs = codeQueryCooldowns.get(userKey) || 0;
        const diff = Date.now() - lastTs;
        if (diff < codeCdMs) {
          const remain = Math.ceil((codeCdMs - diff) / 1000);
          return textReply(`查代码正在冷却中，请 ${remain} 秒后再试。`);
        }
      }

      if (codeQueryInFlight.has(userKey)) {
        return textReply('正在查询你的绑定代码，请稍候。');
      }
      codeQueryInFlight.add(userKey);

      try {
        const rows = await ctx.database.get('gkms_box_binding', { userKey });
        if (!rows.length || (!rows[0].supportCode && !rows[0].cidolCode)) {
          return textReply(
            `你还没有绑定 BOX 哦，请先发送「@${botName} 绑定」查看教程或「@${botName} 绑定 <代码>」完成绑定。`
          );
        }

        const binding = rows[0];
        const origSupportCode = String(binding.supportCode || '');
        const origCidolCode = String(binding.cidolCode || '');
        const decSup = Codec.decodeSupportBox(origSupportCode, catalog.supportByKey);
        const decCid = Codec.decodeCidolBox(origCidolCode, catalog.cidolByKey);
        if ((origSupportCode && !decSup.ok) || (origCidolCode && !decCid.ok)) {
          logger.warn(
            '[%s] 查代码 解码已绑定数据失败 supOk=%s(%s) cidOk=%s(%s)',
            userKey,
            decSup.ok,
            decSup.error || '',
            decCid.ok,
            decCid.error || ''
          );
          return textReply(
            `你绑定的 BOX 数据已无效或与当前卡池目录不匹配，请重新发送「@${botName} 绑定 <代码>」更新 BOX。`
          );
        }

        const canonicalSup = decSup.b64 || '';
        const canonicalCid = decCid.b64 || '';
        const supCount = decSup.items.length;
        const cidCount = decCid.items.length;
        if (!canonicalSup && !canonicalCid) {
          return textReply('你绑定的 BOX 目前为空，请先在网页勾选卡片并重新绑定。');
        }

        const formatDirectLongCodeFallback = (reasonLine) => {
          const parts = [
            `${reasonLine}`,
            `当前存档：支援卡 ${supCount} 张 · P卡与皮肤 ${cidCount} 项`,
          ];
          if (canonicalSup) {
            parts.push('', '支援卡 Base64 代码：', canonicalSup);
          }
          if (canonicalCid) {
            parts.push('', 'P卡 Base64 代码：', canonicalCid);
          }
          parts.push('', '打开网页工具点「导入代码 / 短码」分别粘贴上方代码即可还原修改。');
          return parts.join('\n');
        };

        const apiBase = (config.apiBaseUrl || config.webUrl || '').trim();
        if (!apiBase) {
          if (!isBypass && codeCdMs > 0) codeQueryCooldowns.set(userKey, Date.now());
          if (session.isDirect) {
            return textReply(formatDirectLongCodeFallback('当前尚未配置云端短码服务，已为你返回当前 Base64 长码：'));
          }
          return textReply(
            `当前尚未配置云端短码服务，为防群聊刷屏请私聊我发送「查代码」获取你的 Base64 代码。`
          );
        }

        const savedShort = String(binding.shortCode || '').trim().toLowerCase();
        let resolvedCode = '';
        let reissued = false;

        if (SHORT_BIND_TOKEN_RE.test(savedShort)) {
          try {
            const remote = await fetchShortBindRecord(apiBase, savedShort);
            const remoteSup = String(remote.box || '').trim();
            const remoteCid = String(remote.cidol || '').trim();
            if (remoteSup === canonicalSup && remoteCid === canonicalCid) {
              resolvedCode = savedShort;
            } else {
              logger.info('[%s] 查代码 已有短码 %s 与当前存档不一致，准备重新签发', userKey, savedShort);
            }
          } catch (err) {
            const status = err && typeof err.status === 'number' ? err.status : 0;
            if (status === 404 || status === 400 || status === 500) {
              logger.info('[%s] 查代码 已有短码 %s 已失效(HTTP %d)，准备自动续签', userKey, savedShort, status);
            } else {
              logger.warn(
                '[%s] 查代码 验证已有短码 %s 失败：%s',
                userKey,
                savedShort,
                err && err.message ? err.message : err
              );
              if (session.isDirect) {
                return textReply(
                  formatDirectLongCodeFallback(
                    `短码服务暂时不可用（${truncateText(err && err.message ? err.message : err, 60)}），已先为你返回 Base64 长码：`
                  )
                );
              }
              return textReply(
                `读取短码服务暂时失败（${truncateText(err && err.message ? err.message : err, 60)}），请稍后重试，或私聊我发送「查代码」获取 Base64 长码。`
              );
            }
          }
        }

        if (!resolvedCode) {
          try {
            const published = await publishShortBindRecord(apiBase, canonicalSup, canonicalCid);
            resolvedCode = published.code;
            reissued = resolvedCode !== savedShort;
            await runWithBindLock(userKey, async () => {
              const latestRows = await ctx.database.get('gkms_box_binding', { userKey });
              if (!latestRows.length) return;
              const latest = latestRows[0];
              if (
                String(latest.supportCode || '') === origSupportCode &&
                String(latest.cidolCode || '') === origCidolCode
              ) {
                await ctx.database.upsert('gkms_box_binding', [
                  {
                    ...latest,
                    shortCode: resolvedCode,
                  },
                ]);
              }
            });
          } catch (err) {
            logger.warn(
              '[%s] 查代码 自动签发短码失败：%s',
              userKey,
              err && err.message ? err.message : err
            );
            if (session.isDirect) {
              return textReply(
                formatDirectLongCodeFallback(
                  `云端短码签发暂时不可用（${truncateText(err && err.message ? err.message : err, 60)}），已先为你返回 Base64 长码：`
                )
              );
            }
            return textReply(
              `云端短码服务暂时繁忙或不可用（${truncateText(err && err.message ? err.message : err, 60)}），请稍后重试，或私聊我发送「查代码」获取 Base64 长码。`
            );
          }
        }

        if (!isBypass && codeCdMs > 0) {
          codeQueryCooldowns.set(userKey, Date.now());
        }

        const recallSec = session.isDirect
          ? 0
          : config.codeQueryRecallSeconds === undefined
            ? 60
            : Math.max(0, Number(config.codeQueryRecallSeconds) || 0);
        const safeHost = formatSafeWebHost(config.webUrl);
        const hostHint = safeHost ? `（${safeHost}，将 · 换回 . 访问）` : '';
        const lines = [
          `你的 BOX 绑定短码（支援卡 ${supCount} 张 · P卡 ${cidCount} 项）：`,
          resolvedCode,
          '',
          `修改方法：打开网页工具${hostHint}，点击「导入代码 / 短码」粘贴上方短码即可还原修改；改完重新导出短码后发送「@${botName} 绑定 新短码」覆盖即可。`,
        ];
        if (reissued) {
          lines.push('（已为你自动生成/续签最新 9 位短码，原存档未变动）');
        }
        if (recallSec > 0) {
          lines.push(`（为保护隐私，本消息将在 ${recallSec} 秒后自动撤回；私聊查询不会撤回）`);
        }

        return await sendAndAutoRecall(
          ctx,
          session,
          textReply(lines.join('\n')),
          recallSec,
          logger,
          '查代码结果'
        );
      } finally {
        codeQueryInFlight.delete(userKey);
      }
    }

    if (bindCmd) {
      const tokens = bindCmd.tokens;
      if (!tokens.length) {
        const safeHost = formatSafeWebHost(config.webUrl);
        return textReply(
          (
            `请附上从网页生成的 9 位短码或 Base64 代码，例如：\n` +
            `@${botName} 绑定 g12345678\n` +
            (safeHost ? `网页工具（防风控脱敏域名）：${safeHost}（将 · 换回 . 访问）` : '')
          ).trim()
        );
      }

      const uniqueTokens = Array.from(new Set(tokens));
      if (uniqueTokens.length > MAX_BIND_TOKENS || tokens.length > 4) {
        return textReply(
          '单次绑定最多同时传入 2 段代码（例如 1 段短码，或 1 段支援卡代码 + 1 段 P 卡代码），请精简后重试。'
        );
      }
      if (uniqueTokens.some((tk) => tk.length > MAX_BIND_TOKEN_LENGTH)) {
        return textReply('绑定代码长度超出允许上限，请重新从网页或导出器复制。');
      }

      return await runWithBindLock(userKey, async () => {
        // 先完成全部 token 格式识别，拒绝短码与其他代码混传，避免多余网络请求与存档覆盖歧义
        const detectedList = uniqueTokens.map((tk) =>
          Codec.detectCodePayload(tk, catalog.supportByKey, catalog.cidolByKey)
        );
        for (const detected of detectedList) {
          if (detected.kind !== 'short' && detected.kind !== 'support' && detected.kind !== 'cidol') {
            const reason = truncateText(detected.error || '无法识别的代码格式', 80);
            return textReply(
              `绑定失败：${reason}。请输入 g 开头的 9 位绑定短码（如 g12345678）或有效的网页导出 Base64 长码。`
            );
          }
        }
        if (detectedList.length > 1 && detectedList.some((d) => d.kind === 'short')) {
          return textReply(
            '短码已包含完整存档，请勿与其他代码混传；如需分项绑定请仅传 1 段支援卡长码 + 1 段 P 卡长码'
          );
        }

        // 先完成全部短码网络拉取与解码校验，再读取数据库合并，避免并发覆盖竞态
        const parsedOps = [];
        for (const detected of detectedList) {
          if (detected.kind === 'short') {
            const apiBase = (config.apiBaseUrl || config.webUrl || '').trim();
            if (!apiBase) {
              return textReply(
                '当前尚未配置 Cloudflare 短码接口地址，请先发送 Base64 长码绑定，或等管理员绑定好自定义域名。'
              );
            }
            let payload;
            try {
              payload = await fetchShortBindRecord(apiBase, detected.code);
            } catch (err) {
              return textReply(`读取短码失败：${truncateText(err && err.message ? err.message : err, 80)}`);
            }
            let supRes = null;
            let cidRes = null;
            if (payload.box) {
              supRes = Codec.decodeSupportBox(payload.box, catalog.supportByKey);
              if (!supRes.ok) return textReply(`短码中的支援卡数据无效：${truncateText(supRes.error, 80)}`);
            }
            if (payload.cidol) {
              cidRes = Codec.decodeCidolBox(payload.cidol, catalog.cidolByKey);
              if (!cidRes.ok) return textReply(`短码中的P卡数据无效：${truncateText(cidRes.error, 80)}`);
            }
            parsedOps.push({ kind: 'short', code: detected.code, supRes, cidRes });
            continue;
          }

          if (detected.kind === 'support') {
            parsedOps.push({ kind: 'support', decoded: detected.decoded });
            continue;
          }

          if (detected.kind === 'cidol') {
            parsedOps.push({ kind: 'cidol', decoded: detected.decoded });
            continue;
          }
        }

        if (parsedOps.length > 1 && parsedOps.some((op) => op.kind === 'short')) {
          return textReply(
            '短码已包含完整存档，请勿与其他代码混传；如需分项绑定请仅传 1 段支援卡长码 + 1 段 P 卡长码'
          );
        }

        const existingRows = await ctx.database.get('gkms_box_binding', { userKey });
        const prev = existingRows[0] || {
          userKey,
          shortCode: '',
          supportCode: '',
          cidolCode: '',
          supportCount: 0,
          cidolCount: 0,
        };
        const hadPrevSupport = Boolean(prev.supportCode || prev.supportCount > 0);
        const hadPrevCidol = Boolean(prev.cidolCode || prev.cidolCount > 0);

        let nextShortCode = prev.shortCode || '';
        let nextSupportCode = prev.supportCode || '';
        let nextCidolCode = prev.cidolCode || '';
        let nextSupportCount = prev.supportCount || 0;
        let nextCidolCount = prev.cidolCount || 0;
        let convertedFromLevel = false;
        let updatedSupport = false;
        let updatedCidol = false;
        let usedShortBind = false;

        for (const op of parsedOps) {
          if (op.kind === 'short') {
            usedShortBind = true;
            nextShortCode = op.code;
            if (op.supRes) {
              if (op.supRes.format === 'level') convertedFromLevel = true;
              nextSupportCode = op.supRes.b64;
              nextSupportCount = op.supRes.items.length;
              updatedSupport = true;
            } else {
              nextSupportCode = '';
              nextSupportCount = 0;
            }
            if (op.cidRes) {
              nextCidolCode = op.cidRes.b64;
              nextCidolCount = op.cidRes.items.length;
              updatedCidol = true;
            } else {
              nextCidolCode = '';
              nextCidolCount = 0;
            }
          } else if (op.kind === 'support') {
            nextShortCode = '';
            if (op.decoded.format === 'level') convertedFromLevel = true;
            nextSupportCode = op.decoded.b64;
            nextSupportCount = op.decoded.items.length;
            updatedSupport = true;
          } else if (op.kind === 'cidol') {
            nextShortCode = '';
            nextCidolCode = op.decoded.b64;
            nextCidolCount = op.decoded.items.length;
            updatedCidol = true;
          }
        }

        if (!nextSupportCode && !nextCidolCode) {
          return textReply('没有解析到有效的持有卡片，请确认网页中至少勾选了 1 张卡片后再导出代码。');
        }

        await ctx.database.upsert('gkms_box_binding', [
          {
            userKey,
            shortCode: nextShortCode,
            supportCode: nextSupportCode,
            cidolCode: nextCidolCode,
            supportCount: nextSupportCount,
            cidolCount: nextCidolCount,
            updatedAt: new Date(),
          },
        ]);

        const updatedParts = [];
        if (updatedSupport) updatedParts.push(`支援卡 ${nextSupportCount} 张`);
        if (updatedCidol) updatedParts.push(`P卡 ${nextCidolCount} 项`);
        const clearedSections = [];
        if (usedShortBind) {
          if (hadPrevSupport && !nextSupportCode) clearedSections.push('支援卡');
          if (hadPrevCidol && !nextCidolCode) clearedSections.push('P偶像');
        }
        const clearedWarn = clearedSections.length
          ? `\n⚠️ 注意：该短码未包含 ${clearedSections.join('/')} 数据，原有对应存档已同步清空`
          : '';
        const levelNote = convertedFromLevel
          ? '\n（注：已自动从支援卡等级换算为 0~4 破，未升满级的高破卡可按需在网页端微调）'
          : '';
        const bindSuccessText =
          `BOX 绑定成功（本次更新：${updatedParts.join('、')}）！\n` +
          `当前存档：支援卡 ${nextSupportCount} 张 · P卡与皮肤 ${nextCidolCount} 项\n` +
          `发送「@${botName} 查box」即可生成你的汇总拼图。` +
          levelNote +
          clearedWarn;
        return await sendAndAutoRecall(
          ctx,
          session,
          textReply(bindSuccessText),
          config.bindSuccessRecallSeconds,
          logger,
          'BOX 绑定成功提示'
        );
      });
    }

    if (queryMatch) {
      const rawQueryArg = (queryMatch[1] || '').trim();
      const targetAt = extractTargetMention(session);
      if ((targetAt && String(targetAt.id) !== userId) || /[@＠]\S+/.test(rawQueryArg)) {
        return textReply('为了保护隐私，仅支持查询自己的 BOX，不支持 @群友 查看对方的 BOX 哦。');
      }

      const { mode, character, unknownTokens } = parseQueryArgs(rawQueryArg, catalog.characters);
      if (rawQueryArg && unknownTokens.length > 0) {
        return textReply(
          `未识别的筛选条件「${truncateText(unknownTokens.join(' '), 24)}」。\n` +
            `可用筛选用法：@${botName} 查box（全图鉴） / 查box 支援卡 / 查box P卡 / 查box 筱泽广`
        );
      }

      const ownerLabel = truncateText(
        (session.author && (session.author.nick || session.author.name)) ||
          session.username ||
          '当前制作人',
        32
      );
      const safeTextOwnerLabel = truncateText(sanitizePlainLabel(ownerLabel) || '当前制作人', 32);

      const rows = await ctx.database.get('gkms_box_binding', { userKey });
      if (!rows.length) {
        return textReply(
          `你还没有绑定 BOX 哦，请先发送「@${botName} 绑定」查看教程或「@${botName} 绑定 <代码>」完成绑定。`
        );
      }

      const binding = rows[0];
      const decSup = Codec.decodeSupportBox(binding.supportCode || '', catalog.supportByKey);
      const decCid = Codec.decodeCidolBox(binding.cidolCode || '', catalog.cidolByKey);
      if ((binding.supportCode && !decSup.ok) || (binding.cidolCode && !decCid.ok)) {
        logger.warn(
          '[%s] 查box 解码已绑定数据失败 supOk=%s(%s) cidOk=%s(%s)',
          userKey,
          decSup.ok,
          decSup.error || '',
          decCid.ok,
          decCid.error || ''
        );
        return textReply(
          `你绑定的 BOX 数据已无效或与当前卡池目录不匹配，请重新发送「@${botName} 绑定 <代码>」更新 BOX。`
        );
      }
      const supportMap = decSup.ok ? decSup.map : {};
      const cidolSet = decCid.ok ? decCid.set : {};

      const supportItems = (decSup.ok ? decSup.items : [])
        .map((it) => ({ card: catalog.supportByKey[it.key], breakLevel: it.breakLevel }))
        .filter((x) => Boolean(x.card))
        .sort(
          (a, b) =>
            Number(b.card.rarity) - Number(a.card.rarity) ||
            b.breakLevel - a.breakLevel ||
            Number(b.card.number) - Number(a.card.number)
        );

      const charKeys = Object.keys(catalog.characters);
      const cidolItems = (decCid.ok ? decCid.items : [])
        .map((it) => catalog.cidolByKey[it.key])
        .filter(Boolean)
        .filter((s) => !character || s.character === character.code)
        .sort((a, b) => {
          const ia = charKeys.indexOf(a.character);
          const ib = charKeys.indexOf(b.character);
          return (
            (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) ||
            Number(b.rarity) - Number(a.rarity) ||
            Number(b.number) - Number(a.number)
          );
        });

      if (mode === 'support' && supportItems.length === 0) {
        return textReply(`${safeTextOwnerLabel} 的档案里还没有绑定支援卡数据。`);
      }
      if (mode === 'cidol' && cidolItems.length === 0) {
        return textReply(
          character
            ? `${safeTextOwnerLabel} 还没有勾选【${character.name}】的任何角色卡或皮肤。`
            : `${safeTextOwnerLabel} 的档案里还没有绑定角色与皮肤数据。`
        );
      }
      if (supportItems.length === 0 && cidolItems.length === 0) {
        return textReply(`${safeTextOwnerLabel} 绑定的 BOX 目前为空。`);
      }

      const cooldown = acquireRenderCooldown(session);
      if (!cooldown.ok) {
        return textReply(`拼图正在冷却中，请 ${cooldown.remainSeconds} 秒后再试。`);
      }

      let cooldownSettled = false;
      const commitCooldown = () => {
        cooldownSettled = true;
        cooldown.commit();
      };
      const releaseCooldown = () => {
        cooldownSettled = true;
        cooldown.release();
      };

      try {
        if (getTotalPendingCount() >= MAX_RENDER_PENDING) {
          releaseCooldown();
          return textReply('当前查box排队较多，请稍后再试。');
        }

        const summary = Codec.summarizeBox({
          supportMap,
          cidolSet,
          supportCatalog: catalog.support,
          cidolCatalog: catalog.cidol,
          characters: catalog.characters,
        });

        const summaryText = formatSummaryText(safeTextOwnerLabel, summary, mode, character);

        let rendered;
        try {
          rendered = await renderer.renderBoxImage({
            getPage: () => ctx.puppeteer.page(),
            dataDir,
            htmlPayload: {
              mode,
              ownerLabel,
              summary,
              supportItems: mode === 'cidol' ? [] : supportItems,
              cidolItems: mode === 'support' ? [] : cidolItems,
              characters: catalog.characters,
              characterFilterName: character ? character.name : '',
            },
          });
        } catch (err) {
          const tooLong = Boolean(err && err.message === '拼图过长');
          if (!tooLong) {
            // 临时性渲染失败不扣冷却；「拼图过长」属于确定性结果，保留冷却防止反复触发渲染
            releaseCooldown();
            logger.error('BOX 拼图渲染失败：%s', err && err.stack ? err.stack : err);
          } else {
            commitCooldown();
            logger.warn('[%s] 拼图过长，改为文字统计', userKey);
          }
          return textReply(
            tooLong
              ? `${summaryText}\n\n（卡片数量过多、拼图过长，已为你返回文字统计）`
              : `${summaryText}\n\n（拼图生成暂时失败，已为你先返回文字统计）`
          );
        }

        logger.info(
          '[%s] 拼图完成 mode=%s size=%d bytes (q=%d, scale=%s%s)',
          userKey,
          mode,
          rendered && rendered.buffer ? rendered.buffer.length : 0,
          rendered ? rendered.quality : 0,
          rendered ? rendered.scale : '',
          rendered && rendered.oversized ? ', oversized' : ''
        );

        if (!rendered || !rendered.buffer || rendered.oversized) {
          if (rendered && rendered.oversized) commitCooldown();
          else releaseCooldown();
          return textReply(`${summaryText}\n\n（拼图体积过大，已改为文字统计）`);
        }

        commitCooldown();
        const queryPayload = [
          h.text(`${summaryText}\n`),
          h.image(rendered.buffer, 'image/jpeg', { title: 'gkms_box.jpg' }),
        ];
        return await sendAndAutoRecall(
          ctx,
          session,
          queryPayload,
          config.boxQueryRecallSeconds,
          logger,
          '查box 拼图',
          `${summaryText}\n（拼图发送失败，已改为文字统计）`
        );
      } finally {
        if (!cooldownSettled) cooldown.release();
      }
    }

    if (hifCmd) {
      if (!hifEngine) {
        return textReply('HIF 配卡数据尚未加载，请联系管理员检查 hif_cards.json 数据文件。');
      }
      if (!hifCmd.rawArg) {
        return textReply(formatHifResolveError({ reason: 'empty' }, botName));
      }

      const targetAt = extractTargetMention(session);
      if ((targetAt && String(targetAt.id) !== userId) || /[@＠]\S+/.test(hifCmd.rawArg)) {
        return textReply('为了保护隐私，仅支持根据自己的 BOX 生成 HIF 配卡哦。');
      }

      const extractedParams = HifParamsCodec.extractHifParamsCode(hifCmd.rawArg);
      if (!extractedParams.ok) {
        return textReply(`参数代码有误：${truncateText(extractedParams.error, 80)}`);
      }
      const extractedPot = extractHifPotentialOption(extractedParams.remainQuery);
      const extractedSp = extractHifSpOption(extractedPot.remainQuery);
      if (!extractedSp.ok) {
        return textReply(extractedSp.error);
      }
      if (!extractedSp.remainQuery) {
        return textReply(formatHifResolveError({ reason: 'empty' }, botName));
      }

      const ownerLabel = truncateText(
        (session.author && (session.author.nick || session.author.name)) ||
          session.username ||
          '当前制作人',
        32
      );

      const rows = await ctx.database.get('gkms_box_binding', { userKey });
      if (!rows.length || !rows[0].supportCode) {
        return textReply(
          `你还没有绑定支援卡 BOX 哦，请先发送「@${botName} 绑定 <代码>」完成绑定。`
        );
      }

      const binding = rows[0];
      const decSup = Codec.decodeSupportBox(binding.supportCode || '', catalog.supportByKey);
      const decCid = Codec.decodeCidolBox(binding.cidolCode || '', catalog.cidolByKey);
      if (!decSup.ok || !decSup.items.length) {
        return textReply('你绑定的支援卡数据无效或为空，请重新发送「绑定 <代码>」更新 BOX。');
      }
      const cidolSet = decCid.ok ? decCid.set : {};

      const resolved = HifPlanner.resolveIdolForHif(
        extractedSp.remainQuery,
        catalog,
        cidolSet,
        CHAR_ALIASES
      );
      if (!resolved.ok) {
        return textReply(formatHifResolveError(resolved, botName));
      }

      const cooldown = acquireRenderCooldown(session);
      if (!cooldown.ok) {
        return textReply(`拼图正在冷却中，请 ${cooldown.remainSeconds} 秒后再试。`);
      }

      let cooldownSettled = false;
      const commitCooldown = () => {
        cooldownSettled = true;
        cooldown.commit();
      };
      const releaseCooldown = () => {
        cooldownSettled = true;
        cooldown.release();
      };

      try {
        if (getTotalPendingCount() >= MAX_RENDER_PENDING) {
          releaseCooldown();
          return textReply('当前生成排队较多，请稍后再试。');
        }

        const boxLbs = buildFullSupportBoxLbs(catalog.support, decSup.map);
        const baseSolveOptions = extractedParams.hasParams ? extractedParams.decoded.solveOptions : {};
        const solveOptions = {
          ...baseSolveOptions,
          idolPotential3: Boolean(baseSolveOptions.idolPotential3 || extractedPot.idolPotential3),
          primaryMinSp: extractedSp.primaryMinSp,
          explicitZeroSp: extractedSp.explicitSp && extractedSp.primaryMinSp === 0,
        };
        let solved;
        try {
          solved = await solver.solve(resolved.idol, boxLbs, hifEngine, catalog.supportByKey, solveOptions);
        } catch (err) {
          releaseCooldown();
          logger.error('HIF 配卡求解失败：%s', err && err.stack ? err.stack : err);
          return textReply('HIF 配卡计算暂时失败，请稍后重试。');
        }
        if (!solved.ok) {
          releaseCooldown();
          return textReply(solved.error);
        }

        let rendered;
        try {
          rendered = await renderer.renderHifDeckImage({
            getPage: () => ctx.puppeteer.page(),
            dataDir,
            htmlPayload: {
              ownerLabel,
              idol: resolved.idol,
              characters: catalog.characters,
              result: solved.result,
            },
          });
        } catch (err) {
          releaseCooldown();
          logger.error('HIF 配卡拼图渲染失败：%s', err && err.stack ? err.stack : err);
          return textReply('HIF 配卡拼图生成暂时失败，请稍后重试。');
        }

        if (!rendered || !rendered.buffer || rendered.oversized) {
          if (rendered && rendered.oversized) commitCooldown();
          else releaseCooldown();
          return textReply('HIF 配卡拼图体积过大，请稍后重试。');
        }

        commitCooldown();
        logger.info(
          '[%s] HIF配卡完成 idol=%s sp=%d rating=%d size=%d bytes (q=%d, scale=%s)',
          userKey,
          resolved.idol.key,
          solved.result.primaryMinSp || 0,
          solved.result.rating.finalRating,
          rendered.buffer.length,
          rendered.quality,
          rendered.scale
        );

        // 回复严格只发一张 6 配卡拼图，且不自动撤回
        return h.image(rendered.buffer, 'image/jpeg', { title: 'gkms_hif_deck.jpg' });
      } finally {
        if (!cooldownSettled) cooldown.release();
      }
    }

    return next();
  });
}

module.exports = {
  name,
  inject,
  Config,
  usage,
  apply,
  CHAR_ALIASES,
  isAdminSession,
  isMentioningBot,
  canTriggerInSession,
  extractPlainText,
  extractTargetMention,
  resolveCharacterFilter,
  parseQueryArgs,
  parseCodeQueryCommand,
  parseBindCommand,
  parseHifDeckCommand,
  extractHifPotentialOption,
  extractHifSpOption,
  parseSlangCommand,
  parseUpdateCardsCommand,
  resolveSafeXlsxPath,
  writeFileAtomicWithBackup,
  writeJsonBatchWithRollback,
  resolveSlangCooldownKey,
  formatSummaryText,
  fetchShortBindRecord,
  publishShortBindRecord,
  sendAndAutoRecall,
  truncateText,
};
