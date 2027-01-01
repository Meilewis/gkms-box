(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.GkmsHifParamsCodec = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PREFIX = 'hp1_';
  const MAX_CODE_CHARS = 384;
  const CODE_FORMAT_RE = /^hp1_[A-Za-z0-9_-]{2,380}$/;
  const ENTRY_KV_RE = /^([A-Za-z][A-Za-z0-9]*)=(-?\d+(?:\.\d+)?)$/;

  const EXAM_COLOR_OPTIONS = [
    { value: 0, label: '自动', shortLabel: '自动', attrClass: 'auto' },
    { value: 1, label: '红 (Vo)', shortLabel: '红', attrClass: 'vo' },
    { value: 2, label: '蓝 (Da)', shortLabel: '蓝', attrClass: 'da' },
    { value: 3, label: '黄 (Vi)', shortLabel: '黄', attrClass: 'vi' },
  ];

  const MEMORY_MODE_OPTIONS = [
    { value: 0, label: '自动择优', shortLabel: '自动择优', attrClass: 'auto' },
    { value: 1, label: '手动锁定', shortLabel: '手动锁定', attrClass: 'vi' },
  ];

  const PARAM_GROUPS = [
    {
      id: 'memory',
      title: '回忆与 P 卡加成（三属性）',
      desc: '默认「自动择优」，算法自动在三组标准回忆（任意两属各 +11.2% 与余下一属 +80 固值）中择优；切换「手动锁定」或修改下方回忆数值后将严格按所填数值计算。勾选「P卡三花加成」后，将按所选 P 卡官方解包数据自动叠加对应 3 花成长率%（也可直接在机器人指令中附带 3花 / 4花 / 满花）。',
      items: [
        { key: 'mm', label: '回忆配置模式', shortLabel: '回忆模式', defaultVal: 0, min: 0, max: 1, step: 1, type: 'int', control: 'select', options: MEMORY_MODE_OPTIONS },
        { key: 'p3', label: 'P卡三花加成', shortLabel: 'P卡3花', defaultVal: 0, min: 0, max: 1, step: 1, type: 'int', control: 'checkbox', defLabel: '默认0花', uncheckedLabel: '0花（不含3花%）', checkedLabel: '3花（自动按卡加%）', checkedSummary: '开启' },
        { key: 'mp1', label: '一属回忆%', shortLabel: '一属回忆%', defaultVal: 11.2, min: 0, max: 100, step: 0.1, type: 'float', unit: '%' },
        { key: 'mp2', label: '二属回忆%', shortLabel: '二属回忆%', defaultVal: 11.2, min: 0, max: 100, step: 0.1, type: 'float', unit: '%' },
        { key: 'mp3', label: '三属回忆%', shortLabel: '三属回忆%', defaultVal: 0, min: 0, max: 100, step: 0.1, type: 'float', unit: '%' },
        { key: 'mf1', label: '一属回忆固值', shortLabel: '一属回忆固值', defaultVal: 0, min: 0, max: 1000, step: 10, type: 'int', unit: '' },
        { key: 'mf2', label: '二属回忆固值', shortLabel: '二属回忆固值', defaultVal: 0, min: 0, max: 1000, step: 10, type: 'int', unit: '' },
        { key: 'mf3', label: '三属回忆固值', shortLabel: '三属回忆固值', defaultVal: 80, min: 0, max: 1000, step: 10, type: 'int', unit: '' },
      ],
    },
    {
      id: 'examColors',
      title: '三次选拔控分颜色',
      desc: '默认「自动」由算法自由寻找最优控分颜色；若实战固定控某颜色，可分别指定一测 / 二测 / 三测的控分颜色（红 Vo / 蓝 Da / 黄 Vi）。',
      items: [
        { key: 'ex1', label: '一测控分颜色', shortLabel: '一测', defaultVal: 0, min: 0, max: 3, step: 1, type: 'int', control: 'select', options: EXAM_COLOR_OPTIONS },
        { key: 'ex2', label: '二测控分颜色', shortLabel: '二测', defaultVal: 0, min: 0, max: 3, step: 1, type: 'int', control: 'select', options: EXAM_COLOR_OPTIONS },
        { key: 'ex3', label: '三测控分颜色', shortLabel: '三测', defaultVal: 0, min: 0, max: 3, step: 1, type: 'int', control: 'select', options: EXAM_COLOR_OPTIONS },
      ],
    },
    {
      id: 'picks',
      title: '抓卡类次数',
      desc: '仅代表对应 S 卡「抓卡」词条的独立触发次数，每个词条互不影响（如修改「抓彩卡」不会联动改变「抓 A/M 卡」）。',
      items: [
        { key: 'B23', label: '抓 A 卡', shortLabel: '抓A卡', defaultVal: 6, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B23' },
        { key: 'B24', label: '抓 M 卡', shortLabel: '抓M卡', defaultVal: 12, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B24' },
        { key: 'B25', label: '抓好调卡', shortLabel: '抓好调', defaultVal: 10, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B25' },
        { key: 'B26', label: '抓温存卡', shortLabel: '抓温存', defaultVal: 10, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B26' },
        { key: 'B27', label: '抓好印象卡', shortLabel: '抓好印象', defaultVal: 12, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B27' },
        { key: 'B42', label: '抓集中卡', shortLabel: '抓集中', defaultVal: 10, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B42' },
        { key: 'B43', label: '抓元气卡', shortLabel: '抓元气', defaultVal: 12, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B43' },
        { key: 'B44', label: '抓彩卡 (SSR)', shortLabel: '抓SSR', defaultVal: 10, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B44' },
        { key: 'B45', label: '抓干劲卡', shortLabel: '抓干劲', defaultVal: 12, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B45' },
      ],
    },
    {
      id: 'cardsOps',
      title: '强化 / 删卡 / 变卡 / 买卡 / 道具',
      desc: '仅代表对应 S 卡词条的独立触发次数，每个词条互不影响（如修改「删 A/M 卡」不会联动改变「删卡总数」）。',
      items: [
        { key: 'B28', label: 'A 强化', shortLabel: 'A强化', defaultVal: 2, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B28' },
        { key: 'B29', label: 'M 强化', shortLabel: 'M强化', defaultVal: 2, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B29' },
        { key: 'B35', label: '删卡总数', shortLabel: '删卡', defaultVal: 6, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B35' },
        { key: 'B36', label: '删 M 卡', shortLabel: '删M卡', defaultVal: 3, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B36' },
        { key: 'B37', label: '删 A 卡', shortLabel: '删A卡', defaultVal: 3, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B37' },
        { key: 'B38', label: '变卡', shortLabel: '变卡', defaultVal: 3, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B38' },
        { key: 'B50', label: '买卡', shortLabel: '买卡', defaultVal: 5, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B50' },
        { key: 'B41', label: '敲卡次数（指导）', shortLabel: '敲卡', defaultVal: 0, min: 0, max: 30, step: 1, type: 'int', actionKey: 'B41' },
        { key: 'B47', label: '道具获得', shortLabel: '道具获得', defaultVal: 6, min: 0, max: 50, step: 1, type: 'int', actionKey: 'B47' },
      ],
    },
    {
      id: 'scheduleDrinks',
      title: '行程与饮料',
      desc: '仅代表对应 S 卡词条的独立触发次数，每个词条互不影响（如修改「相谈买饮料」不会自动叠加到「除开S卡道具获得的所有饮料数量」）；营业固定 6 次不可改；携带全图鉴 10 张产饮料 S 卡道具（蓝饮料/红蓝黄老师/感性大饮料/理性准备万端/三折叠/化妆谷/土豆雷/大狗叫）时，算法会按各自 SP、抓卡次数与面板门槛自动额外叠加瓶数。常规流程默认 34 瓶（商店16+支给5+外出1+机器人娃包10瓶+本战2）；非凡流派上阵红楼梯（3-0066）且未手动修改饮料参数时，会自动切换为第 5 日相谈、相谈买饮料 20 瓶与流程饮料 33 瓶（支给5+商店20+毛球娃包6+本战2）。理性流派默认不带小饮料（2-0007），勾选下方选项后才允许理性携带；感性与非凡流派不受此项影响。',
      items: [
        { key: 'B30', label: '营业次数', shortLabel: '营业', defaultVal: 6, min: 6, max: 6, step: 1, type: 'int', locked: true },
        { key: 'B32', label: '休息次数', shortLabel: '休息', defaultVal: 0, min: 0, max: 20, step: 1, type: 'int', actionKey: 'B32' },
        { key: 'B46', label: '进特别指导次数', shortLabel: '特别指导', defaultVal: 0, min: 0, max: 10, step: 1, type: 'int', actionKey: 'B46' },
        { key: 'B39', label: '相谈买饮料', shortLabel: '相谈买饮料', defaultVal: 16, min: 0, max: 30, step: 1, type: 'int', actionKey: 'B39' },
        { key: 'B40', label: '除开S卡道具获得的所有饮料数量', shortLabel: '非S卡道具饮料', defaultVal: 34, min: 0, max: 60, step: 1, type: 'int', isBaseDrinks: true },
        { key: 'lmd', label: '理性带小饮料', shortLabel: '理性带小饮料', defaultVal: 0, min: 0, max: 1, step: 1, type: 'int', control: 'checkbox', defLabel: '默认不带', uncheckedLabel: '默认不带（仅理性）', checkedLabel: '允许携带（仅理性）', checkedSummary: '开启' },
      ],
    },
  ];

  const PARAM_SPECS = {};
  const ALL_KEYS = [];
  for (const grp of PARAM_GROUPS) {
    for (const item of grp.items) {
      PARAM_SPECS[item.key] = item;
      ALL_KEYS.push(item.key);
    }
  }
  const SORTED_EDITABLE_KEYS = ALL_KEYS.filter((k) => !PARAM_SPECS[k].locked).sort();

  function hasOwn(obj, key) {
    return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function getDefaultParams() {
    const out = {};
    for (const k of ALL_KEYS) {
      out[k] = PARAM_SPECS[k].defaultVal;
    }
    return out;
  }

  function normalizeValue(spec, rawVal) {
    if (rawVal === null || rawVal === undefined) {
      return { ok: false, error: `参数「${spec.label}」数值不能为空` };
    }
    if (typeof rawVal !== 'number' && typeof rawVal !== 'string') {
      return { ok: false, error: `参数「${spec.label}」不是合法数字` };
    }
    let num;
    if (typeof rawVal === 'string') {
      const trimmed = rawVal.trim();
      if (!trimmed) {
        return { ok: false, error: `参数「${spec.label}」数值不能为空` };
      }
      if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
        return { ok: false, error: `参数「${spec.label}」不是合法数字` };
      }
      num = Number(trimmed);
    } else {
      num = rawVal;
    }
    if (!Number.isFinite(num)) {
      return { ok: false, error: `参数「${spec.label}」不是合法数字` };
    }
    if (spec.type === 'int') {
      if (!Number.isInteger(num)) {
        return { ok: false, error: `参数「${spec.label}」必须为整数` };
      }
      const cleanInt = num === 0 ? 0 : num;
      if (cleanInt < spec.min || cleanInt > spec.max) {
        return { ok: false, error: `参数「${spec.label}」须在 ${spec.min}~${spec.max} 之间` };
      }
      return { ok: true, value: cleanInt };
    }
    const val = round2(num);
    if (Math.abs(val - num) > 1e-6) {
      return { ok: false, error: `参数「${spec.label}」最多保留 2 位小数` };
    }
    const cleanVal = val === 0 ? 0 : val;
    if (cleanVal < spec.min || cleanVal > spec.max) {
      return { ok: false, error: `参数「${spec.label}」须在 ${spec.min}~${spec.max} 之间` };
    }
    return { ok: true, value: cleanVal };
  }

  function toBase64UrlAscii(str) {
    let b64;
    if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(str, 'utf8').toString('base64');
    } else {
      b64 = btoa(str);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64UrlAscii(b64url) {
    const clean = String(b64url || '').trim();
    if (!clean || clean.length % 4 === 1) {
      throw new Error('参数代码编码格式无效');
    }
    const padLen = (4 - (clean.length % 4)) % 4;
    const stdB64 = clean.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    let raw;
    if (typeof Buffer !== 'undefined') {
      raw = Buffer.from(stdB64, 'base64').toString('utf8');
    } else {
      raw = atob(stdB64);
    }
    if (toBase64UrlAscii(raw) !== clean) {
      throw new Error('参数代码校验失败（非规范编码）');
    }
    return raw;
  }

  const MEMORY_PARAM_KEYS = ['mp1', 'mp2', 'mp3', 'mf1', 'mf2', 'mf3'];

  function getChangedParams(params) {
    const overrides = {};
    const changedKeys = [];
    for (const k of ALL_KEYS) {
      const spec = PARAM_SPECS[k];
      if (spec.locked) continue;
      if (!params || !hasOwn(params, k)) continue;
      const norm = normalizeValue(spec, params[k]);
      if (!norm.ok) continue;
      if (norm.value !== spec.defaultVal) {
        overrides[k] = norm.value;
        changedKeys.push(k);
      }
    }
    return { overrides, changedKeys };
  }

  function encodeHifParams(params) {
    if (!params || typeof params !== 'object') return '';
    const pairs = [];
    for (const k of SORTED_EDITABLE_KEYS) {
      if (!hasOwn(params, k)) continue;
      const spec = PARAM_SPECS[k];
      const norm = normalizeValue(spec, params[k]);
      if (!norm.ok) {
        throw new Error(norm.error);
      }
      if (norm.value !== spec.defaultVal) {
        pairs.push(`${k}=${norm.value}`);
      }
    }
    if (pairs.length === 0) return '';
    return `${PREFIX}${toBase64UrlAscii(pairs.join(','))}`;
  }

  function formatParamsSummary(overrides) {
    if (!overrides || typeof overrides !== 'object') return '';
    const parts = [];
    for (const k of ALL_KEYS) {
      if (!hasOwn(overrides, k)) continue;
      const spec = PARAM_SPECS[k];
      if (spec.control === 'checkbox') {
        parts.push(`${spec.shortLabel}=${overrides[k] ? spec.checkedSummary || '开启' : '关闭'}`);
      } else if (Array.isArray(spec.options)) {
        const opt = spec.options.find((o) => o.value === overrides[k]);
        parts.push(`${spec.shortLabel}=${opt ? opt.shortLabel : overrides[k]}`);
      } else {
        const unit = spec.unit || '';
        parts.push(`${spec.shortLabel}=${overrides[k]}${unit}`);
      }
    }
    return parts.join(' · ');
  }

  function buildSolveOptions(fullParams, overrides, forceManualMemory = false, explicitAutoMemory = false) {
    const actionOverrides = {};
    for (const k of ALL_KEYS) {
      const spec = PARAM_SPECS[k];
      if (spec.actionKey && hasOwn(overrides, k)) {
        actionOverrides[spec.actionKey] = fullParams[k];
      }
    }
    const opts = {
      baseDrinks: fullParams.B40,
      baseDrinksExplicit: hasOwn(overrides, 'B40'),
      actionOverrides,
      customSummary: formatParamsSummary(overrides),
    };
    const lockMemory = explicitAutoMemory
      ? false
      : Boolean(forceManualMemory) ||
        fullParams.mm === 1 ||
        MEMORY_PARAM_KEYS.some((k) => hasOwn(overrides, k));
    if (lockMemory) {
      opts.memPct = [fullParams.mp1, fullParams.mp2, fullParams.mp3];
      opts.memFlat = [fullParams.mf1, fullParams.mf2, fullParams.mf3];
      opts.autoMemory = false;
    }
    if (fullParams.ex1 || fullParams.ex2 || fullParams.ex3) {
      opts.examAttrLocks = [fullParams.ex1, fullParams.ex2, fullParams.ex3];
    }
    if (fullParams.lmd === 1) {
      opts.allowLogicMiniDrink = true;
    }
    if (fullParams.p3 === 1) {
      opts.idolPotential3 = true;
    }
    return opts;
  }

  function decodeHifParams(code) {
    const clean = String(code || '').trim();
    if (!clean) {
      return { ok: false, error: '参数代码为空' };
    }
    if (clean.length > MAX_CODE_CHARS) {
      return { ok: false, error: '参数代码长度超出限制' };
    }
    if (!CODE_FORMAT_RE.test(clean)) {
      return { ok: false, error: '参数代码格式无效（应以 hp1_ 开头）' };
    }

    const payload = clean.slice(PREFIX.length);
    let raw;
    try {
      raw = fromBase64UrlAscii(payload);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '参数代码解码失败' };
    }

    const entries = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (entries.length === 0) {
      return { ok: false, error: '参数代码内容为空' };
    }

    const fullParams = getDefaultParams();
    const overrides = {};
    const changedKeys = [];
    const seen = new Set();

    for (const entry of entries) {
      const m = ENTRY_KV_RE.exec(entry);
      if (!m) {
        return { ok: false, error: '参数条目格式无效' };
      }
      const key = m[1];
      const rawNumStr = m[2];
      if (!hasOwn(PARAM_SPECS, key)) {
        return { ok: false, error: '包含未知参数项' };
      }
      if (seen.has(key)) {
        return { ok: false, error: '包含重复参数项' };
      }
      seen.add(key);

      const spec = PARAM_SPECS[key];
      if (spec.locked) {
        return { ok: false, error: `参数「${spec.label}」固定为 ${spec.defaultVal}，不支持修改` };
      }
      if (spec.type === 'int' && rawNumStr.includes('.')) {
        return { ok: false, error: `参数「${spec.label}」必须为整数` };
      }
      const norm = normalizeValue(spec, rawNumStr);
      if (!norm.ok) {
        return { ok: false, error: norm.error };
      }
      fullParams[key] = norm.value;
      if (norm.value !== spec.defaultVal) {
        overrides[key] = norm.value;
        changedKeys.push(key);
      }
    }

    // 兼容历史显式写出默认回忆组合的 hp1_ 码（如 mp1=11.2,mf3=80）：只要显式含回忆键且未显式写 mm=0，即锁定手动回忆；显式 mm=0 时优先自动择优
    const explicitAutoMemory = seen.has('mm') && fullParams.mm === 0;
    const hasSeenMemoryKey = MEMORY_PARAM_KEYS.some((k) => seen.has(k));
    const hasMemoryValueDiff = MEMORY_PARAM_KEYS.some((k) => hasOwn(overrides, k));
    const forceManualMemory = seen.has('mm') ? fullParams.mm === 1 : hasSeenMemoryKey;
    if (explicitAutoMemory) {
      for (const mk of MEMORY_PARAM_KEYS) {
        fullParams[mk] = PARAM_SPECS[mk].defaultVal;
        if (hasOwn(overrides, mk)) {
          delete overrides[mk];
          const idx = changedKeys.indexOf(mk);
          if (idx !== -1) changedKeys.splice(idx, 1);
        }
      }
    } else if (forceManualMemory && !hasMemoryValueDiff && fullParams.mm !== 1) {
      fullParams.mm = 1;
      overrides.mm = 1;
      changedKeys.push('mm');
    }

    const canonicalCode = encodeHifParams(fullParams);
    return {
      ok: true,
      code: canonicalCode,
      overrides,
      fullParams,
      changedKeys,
      summaryText: formatParamsSummary(overrides),
      solveOptions: buildSolveOptions(fullParams, overrides, forceManualMemory, explicitAutoMemory),
    };
  }

  function extractHifParamsCode(rawArg) {
    const tokens = String(rawArg || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const codeTokens = [];
    const remainTokens = [];

    for (const tk of tokens) {
      if (/^hp1_/i.test(tk)) {
        codeTokens.push(tk);
      } else {
        remainTokens.push(tk);
      }
    }

    if (codeTokens.length === 0) {
      return {
        ok: true,
        hasParams: false,
        decoded: null,
        remainQuery: remainTokens.join(' '),
      };
    }

    if (codeTokens.length > 1) {
      return { ok: false, error: '一次查询只能附带 1 串 HIF 参数代码。' };
    }

    const normalizedCode = `${PREFIX}${codeTokens[0].slice(PREFIX.length)}`;
    const decoded = decodeHifParams(normalizedCode);
    if (!decoded.ok) {
      return { ok: false, error: decoded.error };
    }

    return {
      ok: true,
      hasParams: true,
      decoded,
      remainQuery: remainTokens.join(' '),
    };
  }

  return {
    PREFIX,
    MAX_CODE_CHARS,
    PARAM_GROUPS,
    PARAM_SPECS,
    ALL_KEYS,
    getDefaultParams,
    normalizeValue,
    getChangedParams,
    encodeHifParams,
    decodeHifParams,
    extractHifParamsCode,
    formatParamsSummary,
  };
});
