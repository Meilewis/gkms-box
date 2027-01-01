(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.GkmsHifPlanner = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const fs = require('fs');
  const path = require('path');

  const ATTR_NAMES = { 1: '红(Vo)', 2: '蓝(Da)', 3: '黄(Vi)' };
  const ATTR_SHORT = { 1: '红', 2: '蓝', 3: '黄' };
  const ATTR_KEYS = { 1: 'vo', 2: 'da', 3: 'vi' };
  const ATTR_EN = { 1: 'VO', 2: 'DA', 3: 'VI' };
  const PLAN_NAMES = { 0: '通用', 1: '感性', 2: '理性', 3: '非凡' };
  const PLAN_MAP = { Sense: 1, Logic: 2, Anomaly: 3 };

  const STAT_CAP = 3200;
  // 本战 1/2 审查线（○ 及格线，来源：bilibili@優奈 & B@群星Omega 属性倾向表 & ProduceExamBattleConfig）
  const HIF_EXAM_LINES_MONO = [1960, 1307, 1089];     // 单极：一属 / 二属 / 三属
  const HIF_EXAM_LINES_BALANCED = [1871, 1392, 1088]; // 均衡：一属 / 二属 / 三属
  const HIF_EXAM_LINES = HIF_EXAM_LINES_MONO;         // 兼容旧常量导出
  const HIF_GLOBAL_PCT_BONUS = 10.0;
  const HIF_GLOBAL_FLAT_BONUS = 100;
  // 未指定回忆参数时，算法自动在三组标准回忆（任意两属 +11.2%，余下一属 +80 固值）中联合寻优
  const DEFAULT_AUTO_MEMORY_PRESETS = [
    { memPct: [11.2, 11.2, 0.0], memFlat: [0, 0, 80] }, // 一二属 +11.2%，三属 +80 固
    { memPct: [11.2, 0.0, 11.2], memFlat: [0, 80, 0] }, // 一三属 +11.2%，二属 +80 固
    { memPct: [0.0, 11.2, 11.2], memFlat: [80, 0, 0] }, // 二三属 +11.2%，一属 +80 固
  ];

  // 14 位角色固定属性倾向（单极/均衡）与官方一/二/三属顺位（1=红Vo, 2=蓝Da, 3=黄Vi）
  const CHAR_ATTR_PROFILE = {
    hski: { tendency: 'balanced', order: [3, 2, 1] }, // 花海咲季：均衡 黄>蓝>红
    ttmr: { tendency: 'mono',     order: [1, 2, 3] }, // 月村手毬：单极 红>蓝>黄
    fktn: { tendency: 'mono',     order: [2, 3, 1] }, // 藤田琴音：单极 蓝>黄>红
    atbm: { tendency: 'mono',     order: [2, 1, 3] }, // 雨夜燕：  单极 蓝>红>黄
    amao: { tendency: 'mono',     order: [1, 3, 2] }, // 有村麻央：单极 红>黄>蓝
    kllj: { tendency: 'balanced', order: [3, 2, 1] }, // 葛城莉莉娅：均衡 黄>蓝>红
    kcna: { tendency: 'mono',     order: [2, 3, 1] }, // 仓本千奈：单极 蓝>黄>红
    ssmk: { tendency: 'mono',     order: [2, 3, 1] }, // 紫云清夏：单极 蓝>黄>红
    shro: { tendency: 'balanced', order: [1, 2, 3] }, // 篠泽广：  均衡 红>蓝>黄
    jsna: { tendency: 'balanced', order: [3, 1, 2] }, // 十王星南：均衡 黄>红>蓝
    hmsz: { tendency: 'mono',     order: [1, 3, 2] }, // 秦谷美铃：单极 红>黄>蓝
    hume: { tendency: 'balanced', order: [2, 1, 3] }, // 花海佑芽：均衡 蓝>红>黄
    hrnm: { tendency: 'balanced', order: [3, 2, 1] }, // 姬崎莉波：均衡 黄>蓝>红
    hkne: { tendency: 'mono',     order: [3, 1, 2] }, // 冰渡香名江：单极 黄>红>蓝
  };

  // 14 位角色全剧本 True End 固定加成（上游解包核实，同一角色全稀有度 P 卡共享）
  const CHAR_TRUE_END_BONUS = {
    amao: { vo: 25, da: 0, vi: 35, voRate: 1.0, daRate: 5.0, viRate: 6.0 },
    atbm: { vo: 20, da: 35, vi: 25, voRate: 4.0, daRate: 6.0, viRate: 4.0 },
    fktn: { vo: 5, da: 25, vi: 35, voRate: 5.0, daRate: 6.5, viRate: 0.5 },
    hkne: { vo: 10, da: 10, vi: 15, voRate: 1.0, daRate: 0.0, viRate: 2.0 },
    hmsz: { vo: 10, da: 35, vi: 40, voRate: 5.0, daRate: 3.0, viRate: 4.0 },
    hrnm: { vo: 0, da: 25, vi: 45, voRate: 2.0, daRate: 2.5, viRate: 4.5 },
    hski: { vo: 20, da: 25, vi: 30, voRate: 4.5, daRate: 4.5, viRate: 5.5 },
    hume: { vo: 40, da: 35, vi: 40, voRate: 3.0, daRate: 3.0, viRate: 6.0 },
    jsna: { vo: 20, da: 0, vi: 10, voRate: 5.0, daRate: 7.0, viRate: 5.5 },
    kcna: { vo: 20, da: 50, vi: 55, voRate: 3.0, daRate: 1.0, viRate: 2.5 },
    kllj: { vo: 20, da: 25, vi: 35, voRate: 4.0, daRate: 7.0, viRate: 3.0 },
    shro: { vo: 55, da: 50, vi: 15, voRate: 3.0, daRate: 1.5, viRate: 3.0 },
    ssmk: { vo: 15, da: 35, vi: 5, voRate: 3.0, daRate: 5.0, viRate: 4.0 },
    ttmr: { vo: 20, da: 10, vi: 0, voRate: 3.0, daRate: 6.5, viRate: 5.5 },
  };

  const TRAIN_20_CHARS = new Set(['hmsz', 'kcna', 'kllj', 'shro']);

  // 14 位角色常规 SSR 才能开花 3 花三属成长率默认加成兜底表（具体每张卡优先取 cidol.json 中官方解包的 potential3）
  const CHAR_POTENTIAL3_BONUS = {
    amao: { voRate: 3.0, daRate: 0.0, viRate: 5.0 },
    atbm: { voRate: 2.0, daRate: 4.0, viRate: 0.0 },
    fktn: { voRate: 0.0, daRate: 5.0, viRate: 3.0 },
    hkne: { voRate: 3.0, daRate: 0.0, viRate: 5.0 },
    hmsz: { voRate: 4.0, daRate: 0.0, viRate: 2.0 },
    hrnm: { voRate: 0.0, daRate: 3.0, viRate: 5.0 },
    hski: { voRate: 3.0, daRate: 3.0, viRate: 2.0 },
    hume: { voRate: 3.0, daRate: 5.0, viRate: 0.0 },
    jsna: { voRate: 2.0, daRate: 0.0, viRate: 4.0 },
    kcna: { voRate: 0.0, daRate: 5.0, viRate: 3.0 },
    kllj: { voRate: 0.0, daRate: 5.0, viRate: 3.0 },
    shro: { voRate: 5.0, daRate: 5.0, viRate: 0.0 },
    ssmk: { voRate: 0.0, daRate: 5.0, viRate: 3.0 },
    ttmr: { voRate: 3.0, daRate: 5.0, viRate: 0.0 },
  };

  // 14 位角色常规 SSR 初始三维与成长率回退基准（常规 SSR 裸卡 + 全剧本 True End + ✦6 满特训）
  const CHAR_BASE_STATS = {
    hume: { vo: 115, da: 120, vi: 125, voRate: 20.0, daRate: 23.0, viRate: 18.0 },
    hmsz: { vo: 95, da: 125, vi: 140, voRate: 27.0, daRate: 13.0, viRate: 20.0 },
    hski: { vo: 120, da: 125, vi: 135, voRate: 16.5, daRate: 16.5, viRate: 20.5 },
    ttmr: { vo: 120, da: 100, vi: 80, voRate: 27.0, daRate: 22.5, viRate: 11.5 },
    fktn: { vo: 95, da: 105, vi: 135, voRate: 11.0, daRate: 24.5, viRate: 22.5 },
    atbm: { vo: 125, da: 150, vi: 120, voRate: 18.0, daRate: 23.0, viRate: 16.0 },
    amao: { vo: 125, da: 90, vi: 115, voRate: 23.0, daRate: 11.0, viRate: 24.0 },
    kllj: { vo: 95, da: 100, vi: 120, voRate: 18.0, daRate: 23.0, viRate: 21.0 },
    kcna: { vo: 95, da: 125, vi: 135, voRate: 13.0, daRate: 24.0, viRate: 21.5 },
    ssmk: { vo: 105, da: 115, vi: 95, voRate: 12.0, daRate: 25.0, viRate: 24.0 },
    shro: { vo: 130, da: 125, vi: 95, voRate: 25.0, daRate: 19.5, viRate: 13.0 },
    jsna: { vo: 175, da: 125, vi: 140, voRate: 16.0, daRate: 13.0, viRate: 22.5 },
    hrnm: { vo: 85, da: 120, vi: 125, voRate: 13.0, daRate: 21.5, viRate: 25.5 },
    hkne: { vo: 95, da: 95, vi: 105, voRate: 19.0, daRate: 12.0, viRate: 20.0 },
  };

  // 扩展全部 14 位偶像常见简繁/日文原名与假名别称用于 P 卡检索
  const EXTRA_CHAR_ALIASES = {
    amao: ['まお'],
    atbm: ['つばめ'],
    fktn: ['藤田ことね', 'ことね'],
    hkne: ['氷渡香名江', 'かなえ'],
    hmsz: ['秦谷美鈴', 'みすず'],
    hrnm: ['姫崎莉波', '姫崎', 'りなみ'],
    hski: ['さき'],
    hume: ['うめ'],
    jsna: ['せな'],
    kcna: ['倉本千奈', '倉本', 'ちな'],
    kllj: ['葛城リーリヤ', 'リーリヤ', '莉莉亚'],
    shro: ['篠泽广', '篠泽', '広', 'ひろ'],
    ssmk: ['紫雲清夏', '紫雲', 'すみか'],
    ttmr: ['てまり'],
  };

  const PLAN_KEYWORDS = {
    Sense: ['感性', 'sense'],
    Logic: ['理性', 'logic'],
    Anomaly: ['非凡', '异常', 'anomaly'],
  };

  const SP_DAYS = ['2日', '4日', '9日', '11日', '15日', '18日', '本战2日', '本战5日'];
  const SP_PRIMARY_BONUS = [60, 80, 80, 100, 100, 120, 120, 140];
  const SP_OTHER_BONUS = [20, 50, 20, 60, 20, 70, 20, 80];

  const EXAM_FIXED = [20, 80, 100];
  const EXAM_ALLOC_VALS = [80, 200, 220];

  const BIZ_DAYS = ['3日', '6日', '10日', '17日', '本战1日', '本战4日'];
  const BIZ_VALUES = [120, 120, 150, 150, 180, 180];

  const ROUND1_SEGMENTS = [
    [30, 70, 100],
    [70, 100, 30],
    [100, 120, 20],
    [120, 140, 10],
  ];
  const ROUND2_SEGMENTS = [
    [60, 90, 40],
    [90, 150, 80],
    [150, 200, 20],
    [200, 240, 10],
  ];

  const TRIFOLD_SUPPORT_KEY = '3-0085'; // 自分と向き合う時間だ（三折叠：营业/上课结束 Da>=700 得 1 瓶，上限 2 次）
  const BIG_DRINK_SUPPORT_KEY = '3-0030'; // あっちも行きたいですわ！（感性蓝大饮料：抓好调卡时 Da>=200 得 1 瓶，上限 4 次）
  const LOGIC_BIG_DRINK_SUPPORT_KEY = '3-0038'; // 会長、準備は万端です（理性黄大饮料：抓元气卡时 Vi>=200 得 1 瓶，上限 4 次）
  const RED_STAIRS_SUPPORT_KEY = '3-0066'; // 放っておけない気になる子（红楼梯：非凡 Vo SSR，吃 B35 删卡 / B39 相谈买饮料 / B34 支给）

  const DEFAULT_FLOW_DRINK_DETAIL = '商店16+支给5+外出1+机器人娃包10瓶+本战2';
  const RED_STAIRS_FLOW_DRINK_DETAIL = '支给5+商店20+毛球娃包6+本战2';
  const RED_STAIRS_CONSULT_DRINKS = 20;
  const RED_STAIRS_BASE_DRINKS = 33;
  const RED_STAIRS_ACTION_COUNT = {
    consult: 4,
    supply: 5,
    outing: 0,
    special: 0,
    pathExample: '1日支给/5日相谈/8日支给/12日相谈/14日支给/16日支给/19日相谈/本战3日支给/本战6日相谈',
  };

  // 全图鉴官方解包确认的全部 10 张产饮料 S 卡 P 道具规范（plan: 0通用/1感性/2理性/3非凡；attr: 1红Vo/2蓝Da/3黄Vi）
  const DRINK_ITEM_SPECS = [
    {
      supportKey: '2-0007',
      label: '小饮料',
      plan: 0,
      attr: 2,
      kind: 'sp',
      spAttr: 2,
      perTrigger: 2,
      maxTriggers: null,
      minStatAttr: 0,
      minStatVal: 0,
      legacyRole: 'mini',
      priority: 100,
    },
    {
      supportKey: '3-0030',
      label: '大饮料',
      plan: 1,
      attr: 2,
      kind: 'action',
      actionKey: 'B25',
      perTrigger: 1,
      maxTriggers: 4,
      minStatAttr: 2,
      minStatVal: 200,
      legacyRole: 'big',
      priority: 85,
    },
    {
      supportKey: '3-0038',
      label: '准备万端',
      plan: 2,
      attr: 3,
      kind: 'action',
      actionKey: 'B43',
      perTrigger: 1,
      maxTriggers: 4,
      minStatAttr: 3,
      minStatVal: 200,
      legacyRole: 'big',
      priority: 85,
    },
    {
      supportKey: '3-0085',
      label: '三折叠',
      plan: 1,
      attr: 2,
      kind: 'fixed',
      fixedDrinks: 2,
      minStatAttr: 2,
      minStatVal: 700,
      legacyRole: 'trifold',
      priority: 80,
    },
    {
      supportKey: '3-0082',
      label: '土豆雷',
      plan: 3,
      attr: 2,
      kind: 'fixed',
      fixedDrinks: 2,
      minStatAttr: 2,
      minStatVal: 700,
      legacyRole: null,
      priority: 80,
    },
    {
      supportKey: '2-0062',
      label: '化妆谷',
      plan: 1,
      attr: 2,
      kind: 'action',
      actionKey: 'B25',
      perTrigger: 1,
      maxTriggers: 2,
      minStatAttr: 2,
      minStatVal: 700,
      legacyRole: null,
      priority: 40,
    },
    {
      supportKey: '2-0067',
      label: '大狗叫',
      plan: 3,
      attr: 2,
      kind: 'action',
      actionKey: 'B26',
      perTrigger: 1,
      maxTriggers: 2,
      minStatAttr: 2,
      minStatVal: 700,
      legacyRole: null,
      priority: 40,
    },
    {
      supportKey: '2-0038',
      label: '蓝老师',
      plan: 0,
      attr: 2,
      kind: 'sp',
      spAttr: 2,
      perTrigger: 1,
      maxTriggers: 2,
      minStatAttr: 0,
      minStatVal: 0,
      legacyRole: null,
      priority: 20,
    },
    {
      supportKey: '2-0039',
      label: '黄老师',
      plan: 0,
      attr: 3,
      kind: 'sp',
      spAttr: 3,
      perTrigger: 1,
      maxTriggers: 2,
      minStatAttr: 0,
      minStatVal: 0,
      legacyRole: null,
      priority: 20,
    },
    {
      supportKey: '2-0040',
      label: '红老师',
      plan: 0,
      attr: 1,
      kind: 'sp',
      spAttr: 1,
      perTrigger: 1,
      maxTriggers: 2,
      minStatAttr: 0,
      minStatVal: 0,
      legacyRole: null,
      priority: 20,
    },
  ];

  const DRINK_SPEC_BY_KEY = new Map(DRINK_ITEM_SPECS.map((spec) => [spec.supportKey, spec]));

  function calcDrinkSpecYield(spec, spCountsByAttr, getActionVal) {
    if (spec.kind === 'sp') {
      let triggers = spCountsByAttr[spec.spAttr] || 0;
      if (spec.maxTriggers != null && triggers > spec.maxTriggers) triggers = spec.maxTriggers;
      return triggers > 0 ? triggers * spec.perTrigger : 0;
    }
    if (spec.kind === 'action') {
      const raw = Math.max(0, Number(getActionVal(spec.actionKey)) || 0);
      const triggers = spec.maxTriggers != null ? Math.min(raw, spec.maxTriggers) : raw;
      return triggers > 0 ? triggers * spec.perTrigger : 0;
    }
    return Math.max(0, Number(spec.fixedDrinks) || 0);
  }

  const BASE_HIF_ACTIONS = {
    B23: 6,
    B24: 12,
    B25: 10,
    B26: 10,
    B27: 12,
    B28: 2,
    B29: 2,
    B30: 6,
    B31: 2,
    B32: 0,
    B33: 2,
    B34: 4,
    B35: 6,
    B36: 3,
    B37: 3,
    B38: 3,
    B39: 16,
    B40: 34,
    B41: 0,
    B42: 10,
    B43: 12,
    B44: 10,
    B45: 12,
    B46: 0,
    B47: 6,
    B48: 2,
    B49: 4,
    B50: 5,
  };

  // 全量 28 种 6 卡配比 (n1+n2+n3=6)
  const DECK_RATIOS = [];
  for (let n3 = 0; n3 <= 6; n3 += 1) {
    for (let n1 = 6 - n3; n1 >= 0; n1 -= 1) {
      const n2 = 6 - n3 - n1;
      const ratioName = n3 === 0 ? `${n1} / ${n2}` : `${n1} / ${n2} / ${n3}`;
      DECK_RATIOS.push([ratioName, [n1, n2, n3]]);
    }
  }

  // 严格实战日程树：能支就支，第 5 日固定外出（1 瓶外出饮料），其余商店日固定相谈不特指
  const HIF_ACTION_NODES_STRICT = [
    ['1日', ['支给']],
    ['5日', ['外出']],
    ['8日', ['支给']],
    ['12日', ['相谈']],
    ['14日', ['支给']],
    ['16日', ['支给']],
    ['19日', ['相谈']],
    ['本战3日', ['支给']],
    ['本战6日', ['相谈']],
  ];

  function roundN(v, digits) {
    const f = Math.pow(10, digits);
    return Math.round(v * f) / f;
  }

  // ---------------------------------------------------------------------------
  // 安全表达式编译器（无 eval / Function，支持全部支援卡 Python 表达式子集）
  // ---------------------------------------------------------------------------
  function tokenizeExpr(src) {
    const tokens = [];
    let i = 0;
    const len = src.length;
    while (i < len) {
      const ch = src[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i += 1;
        continue;
      }
      if (ch === "'") {
        let j = i + 1;
        let val = '';
        while (j < len && src[j] !== "'") {
          val += src[j];
          j += 1;
        }
        if (j >= len) throw new Error(`表达式字符串未闭合: ${src}`);
        tokens.push({ type: 'str', value: val });
        i = j + 1;
        continue;
      }
      if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < len && src[i + 1] >= '0' && src[i + 1] <= '9')) {
        const m = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
        if (!m) throw new Error(`表达式数字解析失败: ${src.slice(i)}`);
        tokens.push({ type: 'num', value: Number(m[0]) });
        i += m[0].length;
        continue;
      }
      if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
        const word = m[0];
        if (word === 'if' || word === 'else' || word === 'and' || word === 'or' || word === 'not') {
          tokens.push({ type: 'kw', value: word });
        } else {
          tokens.push({ type: 'id', value: word });
        }
        i += word.length;
        continue;
      }
      const two = src.slice(i, i + 2);
      if (two === '==' || two === '!=' || two === '<=' || two === '>=') {
        tokens.push({ type: 'op', value: two });
        i += 2;
        continue;
      }
      if ('+-*/()[].,<>'.includes(ch)) {
        tokens.push({ type: 'punc', value: ch });
        i += 1;
        continue;
      }
      throw new Error(`表达式存在不支持的字符 "${ch}": ${src}`);
    }
    return tokens;
  }

  function compileCardExpr(exprStr) {
    const tokens = tokenizeExpr(exprStr);
    let pos = 0;
    const peek = () => tokens[pos] || null;
    const consume = () => {
      const t = tokens[pos];
      pos += 1;
      return t;
    };
    const expect = (type, value) => {
      const t = peek();
      if (!t || t.type !== type || (value !== undefined && t.value !== value)) {
        throw new Error(`表达式语法错误 (${exprStr}): 期望 ${value || type}, 实际 ${t ? t.value : 'EOF'}`);
      }
      pos += 1;
      return t;
    };

    function parsePrimary() {
      const t = peek();
      if (!t) throw new Error(`表达式意外结束: ${exprStr}`);
      if (t.type === 'num') {
        consume();
        const v = t.value;
        return () => v;
      }
      if (t.type === 'str') {
        consume();
        const v = t.value;
        return () => v;
      }
      if (t.type === 'punc' && t.value === '(') {
        consume();
        const inner = parseIfExpr();
        expect('punc', ')');
        return inner;
      }
      if (t.type === 'id') {
        consume();
        if (t.value === 'True') return () => true;
        if (t.value === 'False') return () => false;
        if (t.value === 'calc_seika') {
          return (_R, calcSeika) => Boolean(calcSeika);
        }
        if (t.value === 'R') {
          expect('punc', '[');
          const keyToken = expect('str');
          expect('punc', ']');
          const key = keyToken.value;
          return (R) => R[key] || 0;
        }
        if (t.value === 'math') {
          expect('punc', '.');
          const fn = expect('id', 'floor');
          void fn;
          expect('punc', '(');
          const argFn = parseIfExpr();
          expect('punc', ')');
          return (R, calcSeika) => Math.floor(argFn(R, calcSeika));
        }
        throw new Error(`表达式不支持的标识符 "${t.value}": ${exprStr}`);
      }
      throw new Error(`表达式意外符号 "${t.value}": ${exprStr}`);
    }

    function parseUnary() {
      const t = peek();
      if (t && t.type === 'punc' && (t.value === '-' || t.value === '+')) {
        consume();
        const operand = parseUnary();
        return t.value === '-' ? (R, s) => -operand(R, s) : operand;
      }
      return parsePrimary();
    }

    function parseMul() {
      let left = parseUnary();
      while (peek() && peek().type === 'punc' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parseUnary();
        const prev = left;
        left = op === '*' ? (R, s) => prev(R, s) * right(R, s) : (R, s) => prev(R, s) / right(R, s);
      }
      return left;
    }

    function parseAdd() {
      let left = parseMul();
      while (peek() && peek().type === 'punc' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseMul();
        const prev = left;
        left = op === '+' ? (R, s) => prev(R, s) + right(R, s) : (R, s) => prev(R, s) - right(R, s);
      }
      return left;
    }

    function parseCmp() {
      let left = parseAdd();
      while (
        peek() &&
        ((peek().type === 'op' && ['==', '!=', '<=', '>='].includes(peek().value)) ||
          (peek().type === 'punc' && (peek().value === '<' || peek().value === '>')))
      ) {
        const op = consume().value;
        const right = parseAdd();
        const prev = left;
        if (op === '==') left = (R, s) => prev(R, s) === right(R, s);
        else if (op === '!=') left = (R, s) => prev(R, s) !== right(R, s);
        else if (op === '<=') left = (R, s) => prev(R, s) <= right(R, s);
        else if (op === '<') left = (R, s) => prev(R, s) < right(R, s);
        else if (op === '>=') left = (R, s) => prev(R, s) >= right(R, s);
        else left = (R, s) => prev(R, s) > right(R, s);
      }
      return left;
    }

    function parseNot() {
      if (peek() && peek().type === 'kw' && peek().value === 'not') {
        consume();
        const operand = parseNot();
        return (R, s) => !operand(R, s);
      }
      return parseCmp();
    }

    function parseAnd() {
      let left = parseNot();
      while (peek() && peek().type === 'kw' && peek().value === 'and') {
        consume();
        const right = parseNot();
        const prev = left;
        left = (R, s) => Boolean(prev(R, s)) && Boolean(right(R, s));
      }
      return left;
    }

    function parseOr() {
      let left = parseAnd();
      while (peek() && peek().type === 'kw' && peek().value === 'or') {
        consume();
        const right = parseAnd();
        const prev = left;
        left = (R, s) => Boolean(prev(R, s)) || Boolean(right(R, s));
      }
      return left;
    }

    function parseIfExpr() {
      const bodyFn = parseOr();
      if (peek() && peek().type === 'kw' && peek().value === 'if') {
        consume();
        const condFn = parseOr();
        expect('kw', 'else');
        const elseFn = parseIfExpr();
        return (R, s) => (condFn(R, s) ? bodyFn(R, s) : elseFn(R, s));
      }
      return bodyFn;
    }

    const compiledFn = parseIfExpr();
    if (pos !== tokens.length) {
      throw new Error(`表达式存在未消费的尾随符号: ${exprStr}`);
    }
    return compiledFn;
  }

  // ---------------------------------------------------------------------------
  // 预计算常量表（营业分割 / SP序列 / 选拔分配 / 自由日日程）
  // ---------------------------------------------------------------------------
  function precomputeBizSplits() {
    const splits = [];
    const seen = new Set();
    const choices = new Array(6).fill(0);
    function dfs(dayIdx) {
      if (dayIdx === 6) {
        let s0 = 0;
        let s1 = 0;
        let s2 = 0;
        for (let i = 0; i < 6; i += 1) {
          if (choices[i] === 0) s0 += BIZ_VALUES[i];
          else if (choices[i] === 1) s1 += BIZ_VALUES[i];
          else s2 += BIZ_VALUES[i];
        }
        const key = `${s0},${s1},${s2}`;
        if (!seen.has(key)) {
          seen.add(key);
          splits.push({ split: [s0, s1, s2], choices: choices.slice() });
        }
        return;
      }
      for (let slot = 0; slot < 3; slot += 1) {
        choices[dayIdx] = slot;
        dfs(dayIdx + 1);
      }
    }
    dfs(0);
    return splits;
  }

  // HIF 默认副属性偏好顺序（第 0 项为传统归属，第 1 项为另一合法副槽；每日副属性可任选除主属性外的两色之一）
  const SP_SECONDARY_SLOT = [1, 0, 1];
  const SP_SUB_CANDIDATES = [
    [1, 2],
    [0, 2],
    [1, 0],
  ];

  function buildSubPatternsForSeq(seq0) {
    // 4 天星耀 SP (sub=20) 中主槽相同者完全等价，合桶枚举计数（默认副槽放前面保持日历整齐易抄）
    const buckets = [];
    const starByMain = new Map();
    for (let w = 0; w < 8; w += 1) {
      const p = seq0[w];
      if (SP_OTHER_BONUS[w] === 20) {
        let bucket = starByMain.get(p);
        if (!bucket) {
          bucket = { p, days: [] };
          starByMain.set(p, bucket);
          buckets.push(bucket);
        }
        bucket.days.push(w);
      } else {
        buckets.push({ p, days: [w] });
      }
    }

    const seen = new Set();
    const patterns = [];
    const curSub = new Array(8).fill(0);

    function dfs(bi) {
      if (bi === buckets.length) {
        const subDays = [[], [], []];
        const subEvSorted = [[], [], []];
        for (let w = 0; w < 8; w += 1) {
          const q = curSub[w];
          subDays[q].push(w);
          subEvSorted[q].push(SP_OTHER_BONUS[w]);
        }
        subEvSorted[0].sort((a, b) => a - b);
        subEvSorted[1].sort((a, b) => a - b);
        subEvSorted[2].sort((a, b) => a - b);
        const key = `${subEvSorted[0].join(',')}|${subEvSorted[1].join(',')}|${subEvSorted[2].join(',')}`;
        if (!seen.has(key)) {
          seen.add(key);
          patterns.push({
            subSeq: curSub.map((s) => s + 1),
            subDays,
          });
        }
        return;
      }
      const b = buckets[bi];
      const [sDef, sAlt] = SP_SUB_CANDIDATES[b.p];
      const n = b.days.length;
      for (let k = 0; k <= n; k += 1) {
        for (let i = 0; i < n; i += 1) {
          curSub[b.days[i]] = i < n - k ? sDef : sAlt;
        }
        dfs(bi + 1);
      }
    }

    dfs(0);
    return patterns;
  }

  function getSubPatternsForVariant(variant) {
    if (!variant.subPatterns) {
      variant.subPatterns = buildSubPatternsForSeq(variant.seq0);
    }
    return variant.subPatterns;
  }

  function precomputeSpGroups() {
    const groupsMap = new Map();
    const pairs = [
      [0, 1],
      [0, 2],
      [1, 2],
    ];
    for (const [sA, sB] of pairs) {
      for (let mask = 0; mask < 256; mask += 1) {
        const seq = [];
        const seq0 = [];
        const counts = [0, 0, 0];
        const mainEv = [[], [], []];
        const defEv = [[], [], []];
        for (let w = 0; w < 8; w += 1) {
          const s = ((mask >> (7 - w)) & 1) === 0 ? sA : sB;
          seq.push(s + 1);
          seq0.push(s);
          counts[s] += 1;
          mainEv[s].push(SP_PRIMARY_BONUS[w]);
          defEv[s].push(SP_PRIMARY_BONUS[w]);
          const sec = SP_SECONDARY_SLOT[s];
          defEv[sec].push(SP_OTHER_BONUS[w]);
        }
        const gKey = counts.join(',');
        if (!groupsMap.has(gKey)) {
          groupsMap.set(gKey, { key: gKey, counts, pair: [sA, sB], seen: new Set(), variants: [] });
        }
        const grp = groupsMap.get(gKey);
        const seqKey = seq0.join(',');
        if (!grp.seen.has(seqKey)) {
          grp.seen.add(seqKey);
          defEv[0].sort((a, b) => a - b);
          defEv[1].sort((a, b) => a - b);
          defEv[2].sort((a, b) => a - b);
          grp.variants.push({
            seq,
            seq0,
            seqKey,
            counts,
            mainEvents: mainEv,
            events: defEv, // 兼容历史默认副属性事件结构
            subPatterns: null, // 命中高潜力剪枝门槛时懒生成
          });
        }
      }
    }
    const list = Array.from(groupsMap.values());
    // 优先遍历纯单色与一/二属组合，以尽早推高 bestPassEff 剪枝上界
    list.sort((a, b) => {
      const aPure = a.counts.some((c) => c === 8) ? 0 : 1;
      const bPure = b.counts.some((c) => c === 8) ? 0 : 1;
      if (aPure !== bPure) return aPure - bPure;
      const aHas3 = a.counts[2] > 0 ? 1 : 0;
      const bHas3 = b.counts[2] > 0 ? 1 : 0;
      return aHas3 - bHas3;
    });
    return list;
  }

  function precomputeExamAllocs() {
    const cands = [];
    for (let c1 = 0; c1 < 3; c1 += 1) {
      for (let c2 = 0; c2 < 3; c2 += 1) {
        for (let c3 = 0; c3 < 3; c3 += 1) {
          const ev = [
            EXAM_FIXED.slice(),
            EXAM_FIXED.slice(),
            EXAM_FIXED.slice(),
          ];
          ev[c1][0] += EXAM_ALLOC_VALS[0];
          ev[c2][1] += EXAM_ALLOC_VALS[1];
          ev[c3][2] += EXAM_ALLOC_VALS[2];
          cands.push({
            targets: [c1, c2, c3],
            events: ev,
          });
        }
      }
    }
    return cands;
  }

  function enumerateStrictActionCounts() {
    const seen = new Map();
    const nodeNames = HIF_ACTION_NODES_STRICT.map((x) => x[0]);
    const nodeOpts = HIF_ACTION_NODES_STRICT.map((x) => x[1]);
    const combo = new Array(nodeOpts.length);
    function dfs(idx) {
      if (idx === nodeOpts.length) {
        let consult = 0;
        let supply = 0;
        let outing = 0;
        let special = 0;
        for (const x of combo) {
          if (x === '相谈') consult += 1;
          else if (x === '支给') supply += 1;
          else if (x === '外出') outing += 1;
          else if (x === '特别指导') special += 1;
        }
        const key = `${consult},${supply},${outing},${special}`;
        if (!seen.has(key)) {
          const pathExample = nodeNames.map((day, i) => `${day}${combo[i]}`).join('/');
          seen.set(key, { consult, supply, outing, special, pathExample });
        }
        return;
      }
      for (const opt of nodeOpts[idx]) {
        combo[idx] = opt;
        dfs(idx + 1);
      }
    }
    dfs(0);
    return Array.from(seen.values());
  }

  const UNIQUE_BIZ_SPLITS = precomputeBizSplits();
  const ALL_SP_GROUPS = precomputeSpGroups();
  const EXAM_ALLOC_CANDIDATES = precomputeExamAllocs();
  const STRICT_ACTION_COUNTS = enumerateStrictActionCounts();

  // ---------------------------------------------------------------------------
  // 引擎加载、预编译与线性校验
  // ---------------------------------------------------------------------------
  const engineCache = new Map();

  function resolveCardsDataPath(dataDir, explicitPath) {
    if (explicitPath && fs.existsSync(explicitPath)) return explicitPath;
    const candidates = [];
    if (dataDir) candidates.push(path.join(dataDir, 'data', 'hif_cards.json'));
    candidates.push(path.join(__dirname, 'data', 'hif_cards.json'));
    candidates.push(path.join(__dirname, '..', 'hif-planner', 'cards_data.json'));
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    throw new Error(`缺少 HIF 支援卡公式文件 hif_cards.json（已查找：${candidates.join(', ')}）`);
  }

  function buildHifEngineFromData(rawData, sourcePath = '<memory>') {
    if (!rawData || !Array.isArray(rawData.cards) || rawData.cards.length === 0) {
      throw new Error(`HIF 公式数据无效（${sourcePath}）：缺少 cards 数组或为空`);
    }

    const cards = rawData.cards;
    const cardsById = new Map();
    const compiled = new Map();
    const pctTable = new Map();
    const b40DepCardIds = new Set();

    const rvZero = {};
    for (let i = 11; i <= 50; i += 1) {
      rvZero[`B${i}`] = i === 49 ? 4 : 10;
    }
    rvZero.B11 = 0;
    rvZero.B12 = 0;
    rvZero.B13 = 0;
    const rv1000 = { ...rvZero, B11: 1000, B12: 1000, B13: 1000 };

    // 基于 BASE_HIF_ACTIONS 构建默认路线变量，并用 Proxy 在健康检查时拦截未声明变量
    const baseRvRaw = { ...BASE_HIF_ACTIONS };
    for (let i = 11; i <= 22; i += 1) {
      baseRvRaw[`B${i}`] = 0;
    }
    baseRvRaw.B14 = 8;
    baseRvRaw.B15 = 8;
    baseRvRaw.B30 = 6;
    baseRvRaw.B49 = 4;
    const healthRv = new Proxy(baseRvRaw, {
      get(target, prop) {
        if (typeof prop === 'string' && !Object.prototype.hasOwnProperty.call(target, prop)) {
          throw new Error(`引用了未定义路线变量 R['${prop}']`);
        }
        return target[prop];
      },
    });

    let verified = 0;
    let total = 0;
    const pctRegex = /([0-9.]+)\s*\*\s*R\['B1[123]'\]/;

    for (const c of cards) {
      if (!c || typeof c !== 'object' || !c.exprs) {
        throw new Error(`HIF 卡片条目缺少 exprs 字段: ${c && (c.rawName || c.supportKey || c.id)}`);
      }
      cardsById.set(c.id, c);
      const compCard = { noItem: [], withItem: [] };
      const pctCard = [];

      let hasB40Expr = Array.isArray(c.deps) && c.deps.includes('B40');
      for (const mode of ['noItem', 'withItem']) {
        const modeExprs = c.exprs[mode];
        if (!modeExprs || typeof modeExprs !== 'object') {
          throw new Error(`HIF 卡片缺少 ${mode} 公式表: ${c.rawName || c.supportKey || c.id}`);
        }
        for (let lb = 0; lb < 5; lb += 1) {
          const exprs = modeExprs[String(lb)];
          if (!Array.isArray(exprs) || exprs.length < 3) {
            throw new Error(
              `HIF 卡片公式缺失 (${c.rawName || c.supportKey || c.id} mode=${mode} lb=${lb})`
            );
          }
          if (!hasB40Expr && exprs.some((expr) => String(expr).includes('B40'))) {
            hasB40Expr = true;
          }
          const fns = exprs.map((expr) => compileCardExpr(expr));
          compCard[mode][lb] = fns;

          for (let si = 0; si < 3; si += 1) {
            let healthVal;
            try {
              healthVal = fns[si](healthRv, false);
            } catch (err) {
              throw new Error(
                `HIF 卡片求值异常 (${c.rawName || c.supportKey || c.id} mode=${mode} lb=${lb} slot=${si + 1}): ${err.message}`
              );
            }
            if (typeof healthVal !== 'number' || !Number.isFinite(healthVal)) {
              throw new Error(
                `HIF 卡片默认求值非有限数字 (${c.rawName || c.supportKey || c.id} mode=${mode} lb=${lb} slot=${si + 1}): ${healthVal}`
              );
            }
          }

          if (mode === 'noItem') {
            const pcts = [];
            for (let si = 0; si < 3; si += 1) {
              const expr = exprs[si];
              const m = pctRegex.exec(expr);
              const pct = m ? roundN(parseFloat(m[1]) * 100.0, 4) : 0.0;
              pcts.push(pct);

              const v0 = Math.trunc(fns[si](rvZero, false));
              const v1 = Math.trunc(fns[si](rv1000, false));
              total += 1;
              if (Math.abs(v1 - v0 - Math.round(pct * 10.0)) <= 1) {
                verified += 1;
              } else {
                throw new Error(
                  `卡片百分比非线性校验失败: ${c.rawName} lb=${lb} slot=${si + 1}: diff=${v1 - v0}, pct=${pct}`
                );
              }
            }
            pctCard[lb] = pcts;
          }
        }
      }

      compiled.set(c.id, compCard);
      pctTable.set(c.id, pctCard);
      if (hasB40Expr) b40DepCardIds.add(c.id);
    }

    return {
      sourcePath,
      source: rawData.source || '',
      cardCount: cards.length,
      verifiedCount: verified,
      totalChecks: total,
      cards,
      cardsById,
      compiled,
      pctTable,
      b40DepCardIds,
    };
  }

  function loadHifEngine(dataDir, explicitPath) {
    const filePath = resolveCardsDataPath(dataDir, explicitPath);
    const stat = fs.statSync(filePath);
    const cached = engineCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.engine;
    }

    const rawData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const engine = buildHifEngineFromData(rawData, filePath);
    engineCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, engine });
    return engine;
  }

  function clearHifEngineCache() {
    engineCache.clear();
  }

  // ---------------------------------------------------------------------------
  // 核心算分与求解逻辑（与 Python v2 完全对齐）
  // ---------------------------------------------------------------------------
  function calcSegmentedScore(scoreWan, segments) {
    if (scoreWan <= 0) return 0.0;
    let total = 0.0;
    for (const [mn, mx, rate] of segments) {
      if (scoreWan <= mn) break;
      const overlap = roundN(Math.min(scoreWan, mx) - mn, 6);
      if (overlap > 0) {
        total = roundN(total + roundN(overlap * rate, 6), 6);
      }
    }
    return total;
  }

  function calcHifRating(effectiveStatSum, round1Wan = 140.0, round2Wan = 240.0, star = 1335) {
    const statScore = effectiveStatSum * 2;
    const starScore = roundN(star * 7.5, 6);
    const r1Score = calcSegmentedScore(round1Wan, ROUND1_SEGMENTS);
    const r2Score = calcSegmentedScore(round2Wan, ROUND2_SEGMENTS);
    const raw = roundN(statScore + starScore + r1Score + r2Score - 2000, 6);
    return {
      finalRating: Math.floor(raw),
      statScore,
      starScore,
      round1Score: r1Score,
      round2Score: r2Score,
    };
  }

  function getBaseIdolKey(idol) {
    if (!idol || typeof idol !== 'object') return '';
    const raw =
      idol.baseIdolKey ||
      (idol.idolCardId ? String(idol.idolCardId).replace(/^i_card-/, '') : '') ||
      idol.key ||
      '';
    const clean = String(raw).trim().toLowerCase();
    const m = /^([a-z0-9]+-[123]-\d{3})/.exec(clean);
    return m ? m[1] : clean;
  }

  function getTrainBonus(idol) {
    const baseKey = getBaseIdolKey(idol);
    if (baseKey === 'hrnm-3-002') return 20;
    if (baseKey === 'kllj-3-005') return 25;
    const ch = (idol && idol.character) || '';
    return TRAIN_20_CHARS.has(ch) ? 20 : 25;
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function isValidRateNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function getIdolPotential3Bonus(idol) {
    const p3 = idol && idol.potential3;
    if (
      p3 &&
      typeof p3 === 'object' &&
      isValidRateNum(p3.voRate) &&
      isValidRateNum(p3.daRate) &&
      isValidRateNum(p3.viRate)
    ) {
      return {
        voRate: round1(Math.max(0, p3.voRate)),
        daRate: round1(Math.max(0, p3.daRate)),
        viRate: round1(Math.max(0, p3.viRate)),
      };
    }
    const ch = (idol && idol.character) || '';
    if (ch && Object.prototype.hasOwnProperty.call(CHAR_POTENTIAL3_BONUS, ch)) {
      return { ...CHAR_POTENTIAL3_BONUS[ch] };
    }
    return { voRate: 0.0, daRate: 0.0, viRate: 0.0 };
  }

  function getIdolRealStats(idol, options = null) {
    const ch = (idol && idol.character) || '';
    const st = idol && idol.stats;
    let base;
    if (
      st &&
      typeof st.vo === 'number' &&
      typeof st.da === 'number' &&
      typeof st.vi === 'number' &&
      ch &&
      Object.prototype.hasOwnProperty.call(CHAR_TRUE_END_BONUS, ch)
    ) {
      const te = CHAR_TRUE_END_BONUS[ch];
      const train = getTrainBonus(idol);
      base = {
        vo: st.vo + te.vo + train,
        da: st.da + te.da + train,
        vi: st.vi + te.vi + train,
        voRate: round1((Number(st.voRate) || 0) + te.voRate),
        daRate: round1((Number(st.daRate) || 0) + te.daRate),
        viRate: round1((Number(st.viRate) || 0) + te.viRate),
      };
    } else if (ch && Object.prototype.hasOwnProperty.call(CHAR_BASE_STATS, ch)) {
      base = { ...CHAR_BASE_STATS[ch] };
    } else {
      base = { ...(st ? st : { vo: 100, da: 100, vi: 100, voRate: 15, daRate: 15, viRate: 15 }) };
    }
    if (options && options.potential3) {
      const p3 = getIdolPotential3Bonus(idol);
      return {
        ...base,
        voRate: round1(base.voRate + p3.voRate),
        daRate: round1(base.daRate + p3.daRate),
        viRate: round1(base.viRate + p3.viRate),
      };
    }
    return base;
  }

  function getIdolAttrProfile(idol) {
    const ch = idol && typeof idol === 'object' ? String(idol.character || '') : String(idol || '');
    if (ch && Object.prototype.hasOwnProperty.call(CHAR_ATTR_PROFILE, ch)) {
      return CHAR_ATTR_PROFILE[ch];
    }
    return null;
  }

  function getIdolTendency(idol) {
    const profile = getIdolAttrProfile(idol);
    return profile ? profile.tendency : 'mono';
  }

  function getIdolExamLines(idol) {
    return getIdolTendency(idol) === 'balanced'
      ? HIF_EXAM_LINES_BALANCED.slice()
      : HIF_EXAM_LINES_MONO.slice();
  }

  function idolAttrOrder(statsOrIdol) {
    const profile = getIdolAttrProfile(statsOrIdol);
    if (profile) {
      return profile.order.slice();
    }
    const stats = statsOrIdol && statsOrIdol.stats ? getIdolRealStats(statsOrIdol) : statsOrIdol;
    const pairs = [
      [stats.voRate, stats.vo, 1],
      [stats.daRate, stats.da, 2],
      [stats.viRate, stats.vi, 3],
    ];
    pairs.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    return [pairs[0][2], pairs[1][2], pairs[2][2]];
  }

  function getIdolAttrOrder(idol, realStats) {
    const profile = getIdolAttrProfile(idol);
    if (profile) {
      return profile.order.slice();
    }
    return idolAttrOrder(realStats || getIdolRealStats(idol));
  }

  const ALLOWED_ACTION_OVERRIDE_KEYS = new Set([
    'B23', 'B24', 'B25', 'B26', 'B27', 'B28', 'B29', 'B32', 'B35', 'B36', 'B37', 'B38', 'B39',
    'B41', 'B42', 'B43', 'B44', 'B45', 'B46', 'B47', 'B50',
  ]);

  function buildBaseRouteVars({ act, spSeq, extraDrinks = 0, baseDrinks = BASE_HIF_ACTIONS.B40, actionOverrides = null }) {
    const r = { ...BASE_HIF_ACTIONS };
    const safeBaseDrinks =
      typeof baseDrinks === 'number' && Number.isFinite(baseDrinks) && baseDrinks >= 0
        ? baseDrinks
        : BASE_HIF_ACTIONS.B40;
    r.B33 = act.consult;
    r.B34 = act.supply;
    r.B31 = act.outing;
    r.B46 = act.special;
    r.B41 = act.special * 4;
    if (actionOverrides && typeof actionOverrides === 'object') {
      for (const [k, v] of Object.entries(actionOverrides)) {
        if (ALLOWED_ACTION_OVERRIDE_KEYS.has(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          r[k] = v;
        }
      }
    }
    r.B30 = 6; // 营业次数固定锁定为 6
    r.B49 = 4;
    r.B40 = safeBaseDrinks + extraDrinks;
    r.B11 = 0;
    r.B12 = 0;
    r.B13 = 0;

    let sp1 = 0;
    let sp2 = 0;
    let sp3 = 0;
    for (let i = 0; i < 8; i += 1) {
      const x = spSeq[i];
      if (x === 1) sp1 += 1;
      else if (x === 2) sp2 += 1;
      else if (x === 3) sp3 += 1;
    }
    r.B15 = sp1;
    r.B16 = 0;
    r.B14 = sp1;
    r.B18 = sp2;
    r.B19 = 0;
    r.B17 = sp2;
    r.B21 = sp3;
    r.B22 = 0;
    r.B20 = sp3;
    return r;
  }

  function isCardOwned(boxLbs, supportKey) {
    if (boxLbs == null) return true;
    if (!Object.prototype.hasOwnProperty.call(boxLbs, supportKey)) return false;
    const val = Number(boxLbs[supportKey]);
    return Number.isInteger(val) && val >= 0 && val <= 4;
  }

  function evalCardsFlatAndPct(
    engine,
    slotAttrs,
    idolPlan,
    rvZero,
    boxLbs,
    calcItem = true,
    calcSeika = false,
    banMiniDrink = false,
    excludeCardId = null
  ) {
    const { cards, compiled, pctTable, b40DepCardIds } = engine;
    const attrToSlot = { [slotAttrs[0]]: 0, [slotAttrs[1]]: 1, [slotAttrs[2]]: 2 };
    const byAttrPool = { 1: [], 2: [], 3: [] };
    const attrHasB40 = { 1: false, 2: false, 3: false };
    const attrAllOwnedMax = { 1: true, 2: true, 3: true };

    for (const c of cards) {
      if (c.plan !== 0 && c.plan !== idolPlan) continue;
      if (banMiniDrink && c.isMiniDrink) continue;
      if (excludeCardId !== null && c.id === excludeCardId) continue;
      const sIdx = attrToSlot[c.attr];
      // 显式要求未持有为 -1，绝不缺省当成 4 破
      let lb = -1;
      if (boxLbs == null) {
        lb = 4;
      } else if (Object.prototype.hasOwnProperty.call(boxLbs, c.supportKey)) {
        const val = Number(boxLbs[c.supportKey]);
        lb = Number.isInteger(val) && val >= -1 && val <= 4 ? val : -1;
      }

      const useItem = c.isMiniDrink ? false : calcItem;
      const mode = useItem ? 'withItem' : 'noItem';
      const fns = compiled.get(c.id)[mode];
      const pcts = pctTable.get(c.id);
      const dependsOnB40 = b40DepCardIds ? b40DepCardIds.has(c.id) : true;
      if (dependsOnB40) attrHasB40[c.attr] = true;
      if (lb < 4) attrAllOwnedMax[c.attr] = false;

      const selfFlat = lb >= 0 ? Math.trunc(fns[lb][sIdx](rvZero, calcSeika)) : 0;
      const maxFlat = Math.trunc(fns[4][sIdx](rvZero, calcSeika));
      const selfPct = lb >= 0 ? pcts[lb][sIdx] : 0.0;
      const maxPct = pcts[4][sIdx];

      byAttrPool[c.attr].push({
        card: c,
        lb,
        useItem,
        mode,
        sIdx,
        dependsOnB40,
        owned: lb >= 0,
        isSp: c.isSp === 1,
        selfFlat,
        maxFlat,
        selfPct,
        maxPct,
      });
    }
    return { byAttrPool, attrHasB40, attrAllOwnedMax };
  }

  function clonePoolWithUpdatedB40(engine, baseByAttrPool, attrHasB40, rvZero, calcSeika = false) {
    const { compiled } = engine;
    const nextPool = { 1: baseByAttrPool[1], 2: baseByAttrPool[2], 3: baseByAttrPool[3] };
    for (const attr of [1, 2, 3]) {
      if (!attrHasB40[attr]) continue;
      const src = baseByAttrPool[attr];
      const out = new Array(src.length);
      for (let i = 0; i < src.length; i += 1) {
        const it = src[i];
        if (!it.dependsOnB40) {
          out[i] = it;
        } else {
          const fns = compiled.get(it.card.id)[it.mode];
          const selfFlat = it.lb >= 0 ? Math.trunc(fns[it.lb][it.sIdx](rvZero, calcSeika)) : 0;
          const maxFlat = Math.trunc(fns[4][it.sIdx](rvZero, calcSeika));
          out[i] = { ...it, selfFlat, maxFlat };
        }
      }
      nextPool[attr] = out;
    }
    return nextPool;
  }

  function pickBestColorAtBlue({ pool, need, minSp, allowBorrow, extraMustIds, blueApprox, sortedByMax = null }) {
    if (need < minSp) return null;
    if (need === 0) return extraMustIds.size === 0 ? [] : null;
    const extraItems = pool.filter((x) => extraMustIds.has(x.card.id));
    if (extraItems.length !== extraMustIds.size) return null;

    let bestTotal = -Infinity;
    let bestPicks = null;

    let borrowCandidates = [null];
    if (allowBorrow) {
      const ordered =
        sortedByMax ||
        pool
          .slice()
          .sort(
            (a, b) =>
              b.maxFlat + (blueApprox * b.maxPct) / 100.0 - (a.maxFlat + (blueApprox * a.maxPct) / 100.0)
          );
      const borrowIds = new Set();
      let nonMaxCount = 0;
      const nonMaxLimit = need + 6;
      for (let i = 0; i < ordered.length && nonMaxCount < nonMaxLimit; i += 1) {
        const x = ordered[i];
        if (x.lb < 4) {
          borrowIds.add(x.card.id);
          nonMaxCount += 1;
        }
      }
      if (minSp > 0) {
        let spAdded = 0;
        const spLimit = minSp + 3;
        for (let i = 0; i < ordered.length && spAdded < spLimit; i += 1) {
          const x = ordered[i];
          if (x.isSp && x.lb < 4) {
            borrowIds.add(x.card.id);
            spAdded += 1;
          }
        }
      }
      for (const id of extraMustIds) borrowIds.add(id);
      if (borrowIds.size === 0) {
        for (const x of ordered.slice(0, nonMaxLimit)) borrowIds.add(x.card.id);
      }
      borrowCandidates = Array.from(borrowIds).sort((a, b) => a - b);
    }

    for (const bId of borrowCandidates) {
      const entries = [];
      for (const x of pool) {
        const isBorrowed = x.card.id === bId;
        if (!isBorrowed && !x.owned) continue;
        const flat = isBorrowed ? x.maxFlat : x.selfFlat;
        const pct = isBorrowed ? x.maxPct : x.selfPct;
        const approxVal = flat + (blueApprox * pct) / 100.0;
        const must = extraMustIds.has(x.card.id);
        entries.push({ approxVal, flat, pct, isSp: x.isSp, must, item: x, isBorrowed });
      }

      const mustList = entries.filter((e) => e.must);
      // 严禁未持有强绑卡在未借到时被当作不占坑位白嫖联动
      if (mustList.length !== extraMustIds.size || mustList.length > need) continue;

      const remNeed = need - mustList.length;
      let mustSp = 0;
      for (const e of mustList) if (e.isSp) mustSp += 1;
      const needMoreSp = Math.max(0, minSp - mustSp);

      const optSp = entries.filter((e) => !e.must && e.isSp).sort((a, b) => b.approxVal - a.approxVal);
      const optNon = entries.filter((e) => !e.must && !e.isSp).sort((a, b) => b.approxVal - a.approxVal);

      if (needMoreSp > remNeed || optSp.length < needMoreSp || optSp.length + optNon.length < remNeed) continue;

      const chosen = mustList.concat(optSp.slice(0, needMoreSp));
      const restPool = optSp
        .slice(needMoreSp)
        .concat(optNon)
        .sort((a, b) => b.approxVal - a.approxVal);
      for (let i = 0; i < remNeed - needMoreSp; i += 1) {
        chosen.push(restPool[i]);
      }

      if (bId !== null && !chosen.some((e) => e.isBorrowed)) continue;

      let total = 0;
      for (const e of chosen) total += e.approxVal;
      if (total > bestTotal) {
        bestTotal = total;
        bestPicks = chosen;
      }
    }

    return bestPicks;
  }

  const BASE_PAIR_PROBES = [
    [450.0, 1200.0, 200.0],
    [850.0, 850.0, 200.0],
    [1350.0, 550.0, 200.0],
    [1750.0, 350.0, 420.0],
  ];

  function getBlueProbesForPair(pair) {
    const [sA, sB] = pair || [0, 1];
    if (sA === 0 && sB === 1) return BASE_PAIR_PROBES;
    const sC = 3 - sA - sB;
    return BASE_PAIR_PROBES.map(([a, b, c]) => {
      const arr = [0, 0, 0];
      arr[sA] = a;
      arr[sB] = b;
      arr[sC] = sC === 1 ? Math.max(c, 420.0) : c;
      return arr;
    });
  }

  function generateCandidateDecksForRatio({
    slotAttrs,
    ratioName,
    slotCounts,
    byAttrPool,
    forcedDrinkSpecs = [],
    forcedExtraCards = [],
    colorPickCacheByAttr,
    sortedMaxCacheByAttr = null,
    attrAllOwnedMax = null,
    minSpBySlot = [0, 0, 0],
    blueProbes = BASE_PAIR_PROBES,
  }) {
    const extraMustByAttr = { 1: new Set(), 2: new Set(), 3: new Set() };
    for (const item of forcedDrinkSpecs) {
      const card = item && item.card;
      const attr = card && card.attr;
      if (!card || !byAttrPool[attr] || !byAttrPool[attr].some((x) => x.card.id === card.id)) {
        return [];
      }
      extraMustByAttr[attr].add(card.id);
    }
    for (const card of forcedExtraCards) {
      const attr = card && card.attr;
      if (!card || !byAttrPool[attr] || !byAttrPool[attr].some((x) => x.card.id === card.id)) {
        return [];
      }
      extraMustByAttr[attr].add(card.id);
    }
    for (let s = 0; s < 3; s += 1) {
      const attr = slotAttrs[s];
      if (slotCounts[s] < extraMustByAttr[attr].size) return [];
      if (slotCounts[s] < (minSpBySlot[s] || 0)) return [];
    }

    const borrowAttrChoices = [null];
    for (let s = 0; s < 3; s += 1) {
      const attr = slotAttrs[s];
      if (slotCounts[s] > 0 && !(attrAllOwnedMax && attrAllOwnedMax[attr])) {
        borrowAttrChoices.push(attr);
      }
    }

    const seenDecks = new Map();

    for (const blues of blueProbes) {
      for (const bAttr of borrowAttrChoices) {
        const slotResults = [];
        const supPct = [0.0, 0.0, 0.0];
        const supFlat = [0, 0, 0];
        let borrowedInfo = null;
        let ok = true;

        for (let sIdx = 0; sIdx < 3; sIdx += 1) {
          const cnt = slotCounts[sIdx];
          const attr = slotAttrs[sIdx];
          const minSp = minSpBySlot[sIdx] || 0;
          const exMust = extraMustByAttr[attr];
          const exKey = exMust.size ? Array.from(exMust).sort((a, b) => a - b).join(',') : '';
          const allowBorrow = bAttr === attr;
          const ckey = `${sIdx}:${cnt}:${minSp}:${allowBorrow ? 1 : 0}:${exKey}:${blues[sIdx]}`;
          const attrCache = colorPickCacheByAttr[attr];

          let picks;
          if (attrCache.has(ckey)) {
            picks = attrCache.get(ckey);
          } else {
            let sortedByMax = null;
            if (allowBorrow && sortedMaxCacheByAttr) {
              const sCache = sortedMaxCacheByAttr[attr];
              sortedByMax = sCache.get(blues[sIdx]);
              if (!sortedByMax) {
                sortedByMax = byAttrPool[attr]
                  .slice()
                  .sort(
                    (a, b) =>
                      b.maxFlat + (blues[sIdx] * b.maxPct) / 100.0 - (a.maxFlat + (blues[sIdx] * a.maxPct) / 100.0)
                  );
                sCache.set(blues[sIdx], sortedByMax);
              }
            }
            picks = pickBestColorAtBlue({
              pool: byAttrPool[attr],
              need: cnt,
              minSp,
              allowBorrow,
              extraMustIds: exMust,
              blueApprox: blues[sIdx],
              sortedByMax,
            });
            attrCache.set(ckey, picks);
          }

          if (!picks) {
            ok = false;
            break;
          }

          for (const pick of picks) {
            supFlat[sIdx] += pick.flat;
            supPct[sIdx] = roundN(supPct[sIdx] + pick.pct, 4);
            const c = pick.item.card;
            slotResults.push({
              id: c.id,
              supportKey: c.supportKey,
              slot: sIdx + 1,
              attr,
              rawName: c.rawName,
              jpName: c.jpName,
              alias: c.alias || '',
              isSp: pick.isSp,
              lb: pick.isBorrowed ? 4 : pick.item.lb,
              useItem: pick.item.useItem,
              flat: pick.flat,
              pct: pick.pct,
              borrowed: pick.isBorrowed,
              isMiniDrink: Boolean(c.isMiniDrink),
              isTrifoldDrink: c.supportKey === TRIFOLD_SUPPORT_KEY,
              isBigDrink:
                c.supportKey === BIG_DRINK_SUPPORT_KEY || c.supportKey === LOGIC_BIG_DRINK_SUPPORT_KEY,
              isDrinkItemCard: DRINK_SPEC_BY_KEY.has(c.supportKey),
              itemNote: c.itemNote || '',
            });
            if (pick.isBorrowed) {
              borrowedInfo = `【借】${c.rawName} (放${ATTR_SHORT[attr]}/第${sIdx + 1}属)`;
            }
          }
        }

        if (!ok) continue;

        const deckKey = slotResults
          .map((it) => `${it.slot}:${it.id}:${it.borrowed ? 1 : 0}`)
          .sort()
          .join('|');
        if (!seenDecks.has(deckKey)) {
          seenDecks.set(deckKey, {
            ratio: ratioName,
            slotCounts,
            cards: slotResults,
            supPct,
            supFlat,
            borrowed: borrowedInfo || '无(自持最优)',
          });
        }
      }
    }

    return Array.from(seenDecks.values());
  }

  function allocateBusinessStats(p0, p1, p2, bizCache, examLines = HIF_EXAM_LINES_MONO) {
    const useNumKey =
      Number.isInteger(p0) &&
      Number.isInteger(p1) &&
      Number.isInteger(p2) &&
      p0 >= 0 &&
      p0 < 65536 &&
      p1 >= 0 &&
      p1 < 65536 &&
      p2 >= 0 &&
      p2 < 65536;
    const key = useNumKey ? (p0 * 65536 + p1) * 65536 + p2 : `${p0},${p1},${p2}`;
    const cached = bizCache.get(key);
    if (cached) return cached;

    let bestKey = null;
    let bestRes = null;

    for (const item of UNIQUE_BIZ_SPLITS) {
      const [b0, b1, b2] = item.split;
      const r0 = p0 + b0;
      const r1 = p1 + b1;
      const r2 = p2 + b2;
      const c0 = r0 > STAT_CAP ? STAT_CAP : r0;
      const c1 = r1 > STAT_CAP ? STAT_CAP : r1;
      const c2 = r2 > STAT_CAP ? STAT_CAP : r2;
      const effSum = c0 + c1 + c2;
      const overflow = r0 - c0 + (r1 - c1) + (r2 - c2);
      const shortfall =
        Math.max(0, examLines[0] - c0) +
        Math.max(0, examLines[1] - c1) +
        Math.max(0, examLines[2] - c2);
      const examPassed = shortfall === 0 ? 1 : 0;

      // 优先确保三项全部达到对应本战审查线，再最大化有效总属性、最小化审查线缺口与溢出
      const rank = [examPassed, effSum, -shortfall, -overflow, c0, c1, c2];
      let better = bestKey === null;
      if (!better) {
        for (let i = 0; i < 7; i += 1) {
          if (rank[i] !== bestKey[i]) {
            better = rank[i] > bestKey[i];
            break;
          }
        }
      }
      if (better) {
        bestKey = rank;
        bestRes = {
          bizSplit: [b0, b1, b2],
          bizChoices: item.choices,
          cappedStats: [c0, c1, c2],
          rawStats: [r0, r1, r2],
          effectiveTotal: effSum,
          overflowLoss: overflow,
          shortfall,
          examPassed: shortfall === 0,
        };
      }
    }

    bizCache.set(key, bestRes);
    return bestRes;
  }

  function allocateBusinessStatsWithThresholds(p0, p1, p2, examLines, thresholdChecks) {
    let bestKey = null;
    let bestRes = null;
    for (const item of UNIQUE_BIZ_SPLITS) {
      const [b0, b1, b2] = item.split;
      const r0 = p0 + b0;
      const r1 = p1 + b1;
      const r2 = p2 + b2;
      let threshOk = true;
      for (let ti = 0; ti < thresholdChecks.length; ti += 1) {
        const chk = thresholdChecks[ti];
        const rawV = chk.minStatSlot === 0 ? r0 : chk.minStatSlot === 1 ? r1 : r2;
        if ((rawV >= chk.minStatVal) !== chk.forced) {
          threshOk = false;
          break;
        }
      }
      if (!threshOk) continue;
      const c0 = r0 > STAT_CAP ? STAT_CAP : r0;
      const c1 = r1 > STAT_CAP ? STAT_CAP : r1;
      const c2 = r2 > STAT_CAP ? STAT_CAP : r2;
      const effSum = c0 + c1 + c2;
      const overflow = r0 - c0 + (r1 - c1) + (r2 - c2);
      const shortfall =
        Math.max(0, examLines[0] - c0) +
        Math.max(0, examLines[1] - c1) +
        Math.max(0, examLines[2] - c2);
      const examPassed = shortfall === 0 ? 1 : 0;
      const rank = [examPassed, effSum, -shortfall, -overflow, c0, c1, c2];
      let better = bestKey === null;
      if (!better) {
        for (let i = 0; i < 7; i += 1) {
          if (rank[i] !== bestKey[i]) {
            better = rank[i] > bestKey[i];
            break;
          }
        }
      }
      if (better) {
        bestKey = rank;
        bestRes = {
          bizSplit: [b0, b1, b2],
          bizChoices: item.choices,
          cappedStats: [c0, c1, c2],
          rawStats: [r0, r1, r2],
          effectiveTotal: effSum,
          overflowLoss: overflow,
          shortfall,
          examPassed: shortfall === 0,
        };
      }
    }
    return bestRes;
  }

  function compareSortKeys(a, b) {
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return 0;
  }

  function solveBestHifDeck(idol, boxLbs, engine, supportByKey, options = {}) {
    if (!idol) return { ok: false, error: '未指定目标 P 卡。' };
    const idolPlan = PLAN_MAP[idol.plan];
    if (!idolPlan) {
      return { ok: false, error: `暂不支持的 P 卡流派: ${idol.plan}` };
    }

    const round1Wan = options.round1Wan ?? 140.0;
    const round2Wan = options.round2Wan ?? 240.0;
    const star = options.star ?? 1335;
    const hifGlobalPct = options.hifGlobalPct ?? HIF_GLOBAL_PCT_BONUS;
    const hifGlobalFlat = options.hifGlobalFlat ?? HIF_GLOBAL_FLAT_BONUS;
    // 语义对齐 Python 端：null / undefined 均视为未显式传入；显式传入 autoMemory: true 时优先走自动预设寻优
    const hasExplicitMemory = options.memPct != null || options.memFlat != null;
    const autoMemory = options.autoMemory != null ? Boolean(options.autoMemory) : !hasExplicitMemory;
    let memoryCandidates;
    if (autoMemory) {
      memoryCandidates = DEFAULT_AUTO_MEMORY_PRESETS;
    } else {
      const validateMemVec = (vec, fallback, label, minVal = -Infinity) => {
        if (vec == null) return fallback.slice();
        if (!Array.isArray(vec) || vec.length !== 3) {
          return { error: `${label}参数格式无效（须为长度 3 的数字数组）。` };
        }
        const out = [];
        for (let i = 0; i < 3; i += 1) {
          const v = vec[i];
          if (typeof v !== 'number' || !Number.isFinite(v) || v < minVal) {
            return {
              error:
                minVal > -Infinity
                  ? `${label}参数包含非法数值（须为不小于 ${minVal} 的有限数字）。`
                  : `${label}参数包含非法数值（须为有限数字）。`,
            };
          }
          out.push(v);
        }
        return out;
      };
      const checkedPct = validateMemVec(options.memPct, [11.2, 11.2, 0.0], '回忆百分比', -100);
      if (checkedPct && checkedPct.error) return { ok: false, error: checkedPct.error };
      const checkedFlat = validateMemVec(options.memFlat, [0, 0, 80], '回忆固值');
      if (checkedFlat && checkedFlat.error) return { ok: false, error: checkedFlat.error };
      memoryCandidates = [{ memPct: checkedPct, memFlat: checkedFlat }];
    }
    const hasExplicitB40 =
      options.baseDrinksExplicit !== undefined
        ? Boolean(options.baseDrinksExplicit)
        : typeof options.baseDrinks === 'number' && Number.isFinite(options.baseDrinks) && options.baseDrinks >= 0;
    const explicitBaseDrinks =
      typeof options.baseDrinks === 'number' && Number.isFinite(options.baseDrinks) && options.baseDrinks >= 0
        ? options.baseDrinks
        : BASE_HIF_ACTIONS.B40;
    const actionOverrides = options.actionOverrides || null;
    const hasExplicitB39 = Boolean(
      actionOverrides &&
        Object.prototype.hasOwnProperty.call(actionOverrides, 'B39') &&
        typeof actionOverrides.B39 === 'number' &&
        Number.isFinite(actionOverrides.B39)
    );
    const hasCustomFlowDrinkParam = hasExplicitB39 || hasExplicitB40;
    const customSummary = options.customSummary || '';
    const calcItem = options.calcItem !== undefined ? Boolean(options.calcItem) : true;
    const calcSeika = Boolean(options.calcSeika);
    const idolPotential3 = Boolean(options.idolPotential3);
    const allowLogicMiniDrink = Boolean(options.allowLogicMiniDrink);
    const banMiniDrink = idolPlan === 2 && !allowLogicMiniDrink;
    const primaryMinSp = [1, 2, 3].includes(Number(options.primaryMinSp)) ? Number(options.primaryMinSp) : 0;
    const spSummaryTag =
      primaryMinSp > 0 ? `主练属性≥${primaryMinSp}SP` : options.explicitZeroSp ? '不限SP(0sp)' : '';

    // O(1) 前置可行性检查：无解场景直接快速失败，避免无剪枝全量枚举阻塞主线程
    if (boxLbs != null) {
      let ownedEligibleCount = 0;
      const ownedSpByAttr = { 1: 0, 2: 0, 3: 0 };
      const hasUnownedSp = { 1: false, 2: false, 3: false };
      for (const c of engine.cards) {
        if (c.plan !== 0 && c.plan !== idolPlan) continue;
        if (banMiniDrink && c.isMiniDrink) continue;
        const owned = isCardOwned(boxLbs, c.supportKey);
        if (owned) ownedEligibleCount += 1;
        if (c.isSp === 1) {
          if (owned) ownedSpByAttr[c.attr] += 1;
          else hasUnownedSp[c.attr] = true;
        }
      }
      if (ownedEligibleCount < 5) {
        return {
          ok: false,
          error: '当前绑定的支援卡数量不足，无法组成 6 卡配队（至少需持有 5 张同流派/通用可用支援卡）。',
        };
      }
      if (primaryMinSp > 0) {
        const canSatisfyAnyAttr = [1, 2, 3].some(
          (attr) => ownedSpByAttr[attr] + (hasUnownedSp[attr] ? 1 : 0) >= primaryMinSp
        );
        if (!canSatisfyAnyAttr) {
          return {
            ok: false,
            error: `当前绑定的支援卡不足以满足「主练属性至少 ${primaryMinSp} 张 SP 卡」的 6 卡配队要求，请降低 SP 限制（如改用 ${primaryMinSp > 1 ? `${primaryMinSp - 1}sp 或 ` : ''}0sp 取消 SP 限制）后重试。`,
          };
        }
      }
    }

    const potential3Bonus = idolPotential3 ? getIdolPotential3Bonus(idol) : { voRate: 0, daRate: 0, viRate: 0 };
    const realStats = getIdolRealStats(idol, { potential3: idolPotential3 });
    const slotAttrs = getIdolAttrOrder(idol, realStats);
    let potential3Tag = '';
    if (idolPotential3) {
      const p3Parts = slotAttrs
        .map((attr) => {
          const val = potential3Bonus[`${ATTR_KEYS[attr]}Rate`] || 0;
          return val > 0 ? `${ATTR_SHORT[attr]}+${val}%` : '';
        })
        .filter(Boolean);
      potential3Tag = p3Parts.length ? `P卡3花(${p3Parts.join('/')})` : 'P卡3花';
    }
    const normalizedCustomSummary = idolPotential3
      ? customSummary
          .split(' · ')
          .map((s) => s.trim())
          .filter((s) => s && s !== 'P卡3花=开启' && !s.startsWith('P卡3花('))
          .join(' · ')
      : customSummary;
    const effectiveCustomSummary = [spSummaryTag, potential3Tag, normalizedCustomSummary].filter(Boolean).join(' · ');
    const tendency = getIdolTendency(idol);
    const examLines = getIdolExamLines(idol);
    const voSlot = slotAttrs.indexOf(1);
    const daSlot = slotAttrs.indexOf(2);
    const viSlot = slotAttrs.indexOf(3);
    const rawExamLocks = Array.isArray(options.examAttrLocks) ? options.examAttrLocks : null;
    const examSlotLocks = [0, 1, 2].map((i) => {
      const attr = rawExamLocks ? Number(rawExamLocks[i]) : 0;
      return attr === 1 || attr === 2 || attr === 3 ? slotAttrs.indexOf(attr) : -1;
    });
    const allowedExamIndices = [];
    for (let ei = 0; ei < EXAM_ALLOC_CANDIDATES.length; ei += 1) {
      const t = EXAM_ALLOC_CANDIDATES[ei].targets;
      if (
        (examSlotLocks[0] === -1 || t[0] === examSlotLocks[0]) &&
        (examSlotLocks[1] === -1 || t[1] === examSlotLocks[1]) &&
        (examSlotLocks[2] === -1 || t[2] === examSlotLocks[2])
      ) {
        allowedExamIndices.push(ei);
      }
    }

    const bizCache = new Map();
    const spMainGainCache = new Map();
    const subDayGainCache = new Map();
    const subStatesCache = new Map();
    const exGainCache = new Map();

    const getSpMainGainEntry = (groupKey, s, totalPctVal, spVariants) => {
      const ck = `${groupKey}:${s}:${totalPctVal}`;
      let entry = spMainGainCache.get(ck);
      if (entry) return entry;
      const m = 1.0 + totalPctVal / 100.0;
      const arr = new Int32Array(spVariants.length);
      let maxVal = -Infinity;
      for (let vi = 0; vi < spVariants.length; vi += 1) {
        const spEv = spVariants[vi].mainEvents[s];
        let bg = 0;
        for (let i = 0; i < spEv.length; i += 1) {
          bg += Math.floor(spEv[i] * m + 1e-9);
        }
        arr[vi] = bg;
        if (bg > maxVal) maxVal = bg;
      }
      entry = { arr, maxVal: maxVal === -Infinity ? 0 : maxVal };
      spMainGainCache.set(ck, entry);
      return entry;
    };

    const getSubDayGains = (totalPctVal) => {
      let entry = subDayGainCache.get(totalPctVal);
      if (entry) return entry;
      const m = 1.0 + totalPctVal / 100.0;
      const arr = new Int32Array(8);
      for (let w = 0; w < 8; w += 1) {
        arr[w] = Math.floor(SP_OTHER_BONUS[w] * m + 1e-9);
      }
      const sortedDesc = Array.from(arr).sort((a, b) => b - a);
      const prefixSums = new Int32Array(9);
      for (let k = 0; k < 8; k += 1) {
        prefixSums[k + 1] = prefixSums[k] + sortedDesc[k];
      }
      entry = { arr, prefixSums };
      subDayGainCache.set(totalPctVal, entry);
      return entry;
    };

    const getSubStatesForVariant = (variant, tp0, tp1, tp2, sd0, sd1, sd2) => {
      const ck = `${variant.seqKey}:${tp0}:${tp1}:${tp2}`;
      let states = subStatesCache.get(ck);
      if (states) return states;
      const pats = getSubPatternsForVariant(variant);
      const seen = new Set();
      states = [];
      for (let pi = 0; pi < pats.length; pi += 1) {
        const pat = pats[pi];
        const [d0, d1, d2] = pat.subDays;
        let dg0 = 0;
        for (let i = 0; i < d0.length; i += 1) dg0 += sd0[d0[i]];
        let dg1 = 0;
        for (let i = 0; i < d1.length; i += 1) dg1 += sd1[d1[i]];
        let dg2 = 0;
        for (let i = 0; i < d2.length; i += 1) dg2 += sd2[d2[i]];
        const key =
          dg0 >= 0 && dg0 < 2048 && dg1 >= 0 && dg1 < 2048 && dg2 >= 0 && dg2 < 2048
            ? (dg0 * 2048 + dg1) * 2048 + dg2
            : `${dg0},${dg1},${dg2}`;
        if (!seen.has(key)) {
          seen.add(key);
          states.push({ dg0, dg1, dg2, sum: dg0 + dg1 + dg2, subSeq: pat.subSeq });
        }
      }
      states.sort((a, b) => b.sum - a.sum);
      subStatesCache.set(ck, states);
      return states;
    };

    const getExGainEntry = (s, totalPctVal) => {
      const ck = `${s}:${totalPctVal}`;
      let entry = exGainCache.get(ck);
      if (entry) return entry;
      const m = 1.0 + totalPctVal / 100.0;
      const arr = new Int32Array(EXAM_ALLOC_CANDIDATES.length);
      for (let ei = 0; ei < EXAM_ALLOC_CANDIDATES.length; ei += 1) {
        const exEv = EXAM_ALLOC_CANDIDATES[ei].events[s];
        let bg = 0;
        for (let i = 0; i < exEv.length; i += 1) {
          if (exEv[i] > 0) bg += Math.floor(exEv[i] * m + 1e-9);
        }
        arr[ei] = bg;
      }
      let maxAllowedVal = -Infinity;
      for (let ai = 0; ai < allowedExamIndices.length; ai += 1) {
        const v = arr[allowedExamIndices[ai]];
        if (v > maxAllowedVal) maxAllowedVal = v;
      }
      entry = { arr, maxVal: maxAllowedVal === -Infinity ? 0 : maxAllowedVal };
      exGainCache.set(ck, entry);
      return entry;
    };

    const slotKey0 = ATTR_KEYS[slotAttrs[0]];
    const slotKey1 = ATTR_KEYS[slotAttrs[1]];
    const slotKey2 = ATTR_KEYS[slotAttrs[2]];
    const baseInit0 = realStats[slotKey0] + hifGlobalFlat;
    const baseInit1 = realStats[slotKey1] + hifGlobalFlat;
    const baseInit2 = realStats[slotKey2] + hifGlobalFlat;
    const attrToSlot = { [slotAttrs[0]]: 0, [slotAttrs[1]]: 1, [slotAttrs[2]]: 2 };

    let bestRec = null;
    let bestPassEff = -1;
    let bestFailEff = -1;

    // 预构建当前流派下存在于卡池中的全部产饮料 S 卡清单
    const cardBySupportKey = new Map();
    for (const c of engine.cards) {
      if (c.plan !== 0 && c.plan !== idolPlan) continue;
      if (banMiniDrink && c.isMiniDrink) continue;
      if (c.supportKey) cardBySupportKey.set(c.supportKey, c);
    }
    const makeGetEffActionVal = (ovMap) => (actionKey) => {
      if (ovMap && Object.prototype.hasOwnProperty.call(ovMap, actionKey)) {
        const v = ovMap[actionKey];
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
      }
      return BASE_HIF_ACTIONS[actionKey] || 0;
    };
    const eligibleDrinkSpecs = [];
    if (calcItem) {
      for (const spec of DRINK_ITEM_SPECS) {
        if (spec.plan !== 0 && spec.plan !== idolPlan) continue;
        if (banMiniDrink && spec.legacyRole === 'mini') continue;
        const card = cardBySupportKey.get(spec.supportKey);
        if (!card) continue;
        eligibleDrinkSpecs.push({
          spec,
          card,
          owned: isCardOwned(boxLbs, spec.supportKey),
          minStatSlot: spec.minStatAttr > 0 ? attrToSlot[spec.minStatAttr] : -1,
        });
      }
    }

    // 构造路线列表：非凡流派自动对比「上阵红楼梯(5日相谈/B39=20/B40=33)」与「不上阵红楼梯(5日外出/B39=16/B40=34)」双路线互斥择优
    const redStairsCard = idolPlan === 3 ? cardBySupportKey.get(RED_STAIRS_SUPPORT_KEY) || null : null;
    const redStairsOwned = redStairsCard ? isCardOwned(boxLbs, RED_STAIRS_SUPPORT_KEY) : false;
    const routeConfigs = [];
    if (redStairsCard) {
      // 路线 2（优先评估迅速拉高 bestPassEff）：强制上阵红楼梯（自持或借卡均可），5 日改相谈、默认 B39=20 / B40=33
      const rsBaseDrinks = hasExplicitB40 ? explicitBaseDrinks : RED_STAIRS_BASE_DRINKS;
      const rsActionOverrides = hasExplicitB39
        ? actionOverrides
        : { ...(actionOverrides || {}), B39: RED_STAIRS_CONSULT_DRINKS };
      const rsIsDefaultFlow = !hasExplicitB39 && !hasExplicitB40;
      routeConfigs.push({
        act: RED_STAIRS_ACTION_COUNT,
        routeBaseDrinks: rsBaseDrinks,
        routeActionOverrides: rsActionOverrides,
        routeIsDefaultFlowDrinks: rsIsDefaultFlow,
        routeFlowDrinkDetail: rsIsDefaultFlow ? RED_STAIRS_FLOW_DRINK_DETAIL : '',
        forcedExtraCards: [redStairsCard],
        forcedExtraMissing: boxLbs != null && !redStairsOwned ? 1 : 0,
        excludeCardId: null,
        redStairsRouteActive: true,
      });
      // 路线 1：不上阵红楼梯（严格排除 3-0066），走常规 5 日外出、默认 B39=16 / B40=34
      for (const act of STRICT_ACTION_COUNTS) {
        const stdBaseDrinks = hasExplicitB40 ? explicitBaseDrinks : BASE_HIF_ACTIONS.B40;
        const stdIsDefaultFlow = !hasCustomFlowDrinkParam;
        routeConfigs.push({
          act,
          routeBaseDrinks: stdBaseDrinks,
          routeActionOverrides: actionOverrides,
          routeIsDefaultFlowDrinks: stdIsDefaultFlow,
          routeFlowDrinkDetail: stdIsDefaultFlow ? DEFAULT_FLOW_DRINK_DETAIL : '',
          forcedExtraCards: [],
          forcedExtraMissing: 0,
          excludeCardId: redStairsCard.id,
          redStairsRouteActive: false,
        });
      }
    } else {
      for (const act of STRICT_ACTION_COUNTS) {
        const stdBaseDrinks = hasExplicitB40 ? explicitBaseDrinks : BASE_HIF_ACTIONS.B40;
        const stdIsDefaultFlow = !hasCustomFlowDrinkParam;
        routeConfigs.push({
          act,
          routeBaseDrinks: stdBaseDrinks,
          routeActionOverrides: actionOverrides,
          routeIsDefaultFlowDrinks: stdIsDefaultFlow,
          routeFlowDrinkDetail: stdIsDefaultFlow ? DEFAULT_FLOW_DRINK_DETAIL : '',
          forcedExtraCards: [],
          forcedExtraMissing: 0,
          excludeCardId: null,
          redStairsRouteActive: false,
        });
      }
    }

    for (const route of routeConfigs) {
      const {
        act,
        routeBaseDrinks,
        routeActionOverrides,
        routeIsDefaultFlowDrinks,
        routeFlowDrinkDetail,
        forcedExtraCards,
        forcedExtraMissing,
        excludeCardId,
        redStairsRouteActive,
      } = route;
      const actLabel = `${act.consult}相谈/${act.supply}支给/${act.outing}外出/${act.special}特指`;
      const baseForcedByAttr = { 1: 0, 2: 0, 3: 0 };
      for (const fc of forcedExtraCards) baseForcedByAttr[fc.attr] += 1;
      const getEffActionVal = makeGetEffActionVal(routeActionOverrides);
      for (const spGroup of ALL_SP_GROUPS) {
        const [c0, c1, c2] = spGroup.counts;
        // 主训练属性判定：取最高 SP 次数的属性，若并列（如 4/4/0、4/0/4、0/4/4）则任意并列属性满足 >= primaryMinSp 即可
        let minSpPatterns = [[0, 0, 0]];
        if (primaryMinSp > 0) {
          const maxSp = Math.max(c0, c1, c2);
          minSpPatterns = [];
          for (let s = 0; s < 3; s += 1) {
            if (spGroup.counts[s] === maxSp) {
              const pat = [0, 0, 0];
              pat[s] = primaryMinSp;
              minSpPatterns.push(pat);
            }
          }
        }
        const spVariants = spGroup.variants;
        const repSeq = spVariants[0].seq;
        const spCountsByAttr = {
          1: spGroup.counts[voSlot],
          2: spGroup.counts[daSlot],
          3: spGroup.counts[viSlot],
        };
        const blueProbes = getBlueProbesForPair(spGroup.pair);

        // 筛选当前 SP 组合下可产出 >0 瓶饮料的 S 卡道具（通常 2~6 张）
        const activeSpecs = [];
        for (const entry of eligibleDrinkSpecs) {
          if (excludeCardId !== null && entry.card.id === excludeCardId) continue;
          const drinks = calcDrinkSpecYield(entry.spec, spCountsByAttr, getEffActionVal);
          if (drinks > 0) {
            activeSpecs.push({
              spec: entry.spec,
              card: entry.card,
              owned: entry.owned,
              minStatSlot: entry.minStatSlot,
              drinks,
            });
          }
        }
        const unconditionalSpecs = activeSpecs.filter((x) => x.spec.minStatAttr === 0);
        const conditionalSpecs = activeSpecs.filter((x) => x.spec.minStatAttr > 0);

        const drinkModes = [];
        const totalMasks = 1 << activeSpecs.length;
        for (let mask = 0; mask < totalMasks; mask += 1) {
          const forcedSpecs = [];
          const forcedIdSet = new Set();
          const forcedCountByAttr = {
            1: baseForcedByAttr[1],
            2: baseForcedByAttr[2],
            3: baseForcedByAttr[3],
          };
          let missingOwned = forcedExtraMissing;
          let extraDrinks = 0;
          let lowPriCount = 0;
          let miniDrinks = 0;
          let trifoldDrinks = 0;
          let bigDrinks = 0;
          let forceMini = false;
          let forceTri = false;
          let forceBig = false;
          let invalid = missingOwned > 1;

          for (let bi = 0; !invalid && bi < activeSpecs.length; bi += 1) {
            if (((mask >> bi) & 1) === 0) continue;
            const item = activeSpecs[bi];
            if (boxLbs != null && !item.owned) {
              missingOwned += 1;
              if (missingOwned > 1) {
                invalid = true;
                break;
              }
            }
            forcedSpecs.push(item);
            if (forcedSpecs.length + forcedExtraCards.length > 6) {
              invalid = true;
              break;
            }
            forcedIdSet.add(item.card.id);
            forcedCountByAttr[item.card.attr] += 1;
            extraDrinks += item.drinks;
            if (item.spec.priority < 50) lowPriCount += 1;
            if (item.spec.legacyRole === 'mini') {
              forceMini = true;
              miniDrinks = item.drinks;
            } else if (item.spec.legacyRole === 'trifold') {
              forceTri = true;
              trifoldDrinks = item.drinks;
            } else if (item.spec.legacyRole === 'big') {
              forceBig = true;
              bigDrinks = item.drinks;
            }
          }
          if (invalid) continue;

          const drinkBreakdown = forcedSpecs
            .map((x) => ({ supportKey: x.spec.supportKey, drinks: x.drinks }))
            .sort((a, b) => b.drinks - a.drinks || a.supportKey.localeCompare(b.supportKey));
          drinkModes.push({
            forcedSpecs,
            forcedIdSet,
            forcedCountByAttr,
            extraDrinks,
            lowPriCount,
            forceMini,
            forceTri,
            forceBig,
            miniDrinks,
            trifoldDrinks,
            bigDrinks,
            drinkBreakdown,
          });
        }

        // 主流高产饮料组合优先评估，迅速拉高 bestPassEff 剪枝下界
        drinkModes.sort(
          (a, b) =>
            a.lowPriCount - b.lowPriCount ||
            b.extraDrinks - a.extraDrinks ||
            a.forcedSpecs.length - b.forcedSpecs.length
        );

        // 基准 extraDrinks=0 全量评估 1 次，后续仅增量重算含 B40 依赖的 <=5 张卡，无 B40 颜色全局共享选卡缓存
        const baseRvZero = buildBaseRouteVars({
          act,
          spSeq: repSeq,
          extraDrinks: 0,
          baseDrinks: routeBaseDrinks,
          actionOverrides: routeActionOverrides,
        });
        const { byAttrPool: baseByAttrPool, attrHasB40, attrAllOwnedMax } = evalCardsFlatAndPct(
          engine,
          slotAttrs,
          idolPlan,
          baseRvZero,
          boxLbs,
          calcItem,
          calcSeika,
          banMiniDrink,
          excludeCardId
        );
        const sharedPickCaches = { 1: new Map(), 2: new Map(), 3: new Map() };
        const sharedSortCaches = { 1: new Map(), 2: new Map(), 3: new Map() };
        const evalByExtraDrinks = new Map();
        evalByExtraDrinks.set(0, {
          byAttrPool: baseByAttrPool,
          colorPickCacheByAttr: {
            1: attrHasB40[1] ? new Map() : sharedPickCaches[1],
            2: attrHasB40[2] ? new Map() : sharedPickCaches[2],
            3: attrHasB40[3] ? new Map() : sharedPickCaches[3],
          },
          sortedMaxCacheByAttr: {
            1: attrHasB40[1] ? new Map() : sharedSortCaches[1],
            2: attrHasB40[2] ? new Map() : sharedSortCaches[2],
            3: attrHasB40[3] ? new Map() : sharedSortCaches[3],
          },
        });

        for (const dm of drinkModes) {
          let evalCtx = evalByExtraDrinks.get(dm.extraDrinks);
          if (!evalCtx) {
            const rvZero = buildBaseRouteVars({
              act,
              spSeq: repSeq,
              extraDrinks: dm.extraDrinks,
              baseDrinks: routeBaseDrinks,
              actionOverrides: routeActionOverrides,
            });
            const byAttrPool = clonePoolWithUpdatedB40(engine, baseByAttrPool, attrHasB40, rvZero, calcSeika);
            evalCtx = {
              byAttrPool,
              colorPickCacheByAttr: {
                1: attrHasB40[1] ? new Map() : sharedPickCaches[1],
                2: attrHasB40[2] ? new Map() : sharedPickCaches[2],
                3: attrHasB40[3] ? new Map() : sharedPickCaches[3],
              },
              sortedMaxCacheByAttr: {
                1: attrHasB40[1] ? new Map() : sharedSortCaches[1],
                2: attrHasB40[2] ? new Map() : sharedSortCaches[2],
                3: attrHasB40[3] ? new Map() : sharedSortCaches[3],
              },
            };
            evalByExtraDrinks.set(dm.extraDrinks, evalCtx);
          }
          const { byAttrPool, colorPickCacheByAttr, sortedMaxCacheByAttr } = evalCtx;

          for (const [ratioName, slotCounts] of DECK_RATIOS) {
            if (
              slotCounts[0] < dm.forcedCountByAttr[slotAttrs[0]] ||
              slotCounts[1] < dm.forcedCountByAttr[slotAttrs[1]] ||
              slotCounts[2] < dm.forcedCountByAttr[slotAttrs[2]]
            ) {
              continue;
            }
            const runRatioWithMinSp = (minSpBySlot) =>
              generateCandidateDecksForRatio({
                slotAttrs,
                ratioName,
                slotCounts,
                byAttrPool,
                forcedDrinkSpecs: dm.forcedSpecs,
                forcedExtraCards,
                colorPickCacheByAttr,
                sortedMaxCacheByAttr,
                attrAllOwnedMax,
                minSpBySlot,
                blueProbes,
              });
            let candDecks;
            if (minSpPatterns.length === 1) {
              candDecks = runRatioWithMinSp(minSpPatterns[0]);
            } else {
              const mergedByKey = new Map();
              for (const pattern of minSpPatterns) {
                for (const d of runRatioWithMinSp(pattern)) {
                  const deckKey = d.cards
                    .map((it) => `${it.slot}:${it.id}:${it.borrowed ? 1 : 0}`)
                    .sort()
                    .join('|');
                  if (!mergedByKey.has(deckKey)) mergedByKey.set(deckKey, d);
                }
              }
              candDecks = Array.from(mergedByKey.values());
            }

            for (const deck of candDecks) {
              // 阶段 1（O(1)）：若卡组包含无面板门槛的产饮料卡（蓝饮料/三色老师）但当前 dm 未启用它，则 B40 偏小不自洽，直接跳过
              let uncondMismatch = false;
              for (let ui = 0; ui < unconditionalSpecs.length; ui += 1) {
                const uId = unconditionalSpecs[ui].card.id;
                if (!dm.forcedIdSet.has(uId) && deck.cards.some((c) => c.id === uId)) {
                  uncondMismatch = true;
                  break;
                }
              }
              if (uncondMismatch) continue;

              // 阶段 2 预筛选：仅收集本卡组涉及的有面板门槛产饮料卡，绝大多数卡组为空数组（0 内层检查开销）
              const thresholdChecks = [];
              for (let ci = 0; ci < conditionalSpecs.length; ci += 1) {
                const cItem = conditionalSpecs[ci];
                const forced = dm.forcedIdSet.has(cItem.card.id);
                if (forced || deck.cards.some((c) => c.id === cItem.card.id)) {
                  thresholdChecks.push({
                    minStatSlot: cItem.minStatSlot,
                    minStatVal: cItem.spec.minStatVal,
                    forced,
                  });
                }
              }

              const supFlatTotal = deck.supFlat[0] + deck.supFlat[1] + deck.supFlat[2];

              for (let mi = 0; mi < memoryCandidates.length; mi += 1) {
                const curMemPct = memoryCandidates[mi].memPct;
                const curMemFlat = memoryCandidates[mi].memFlat;

                const tp0 = roundN(realStats[`${slotKey0}Rate`] + hifGlobalPct + curMemPct[0] + deck.supPct[0], 4);
                const tp1 = roundN(realStats[`${slotKey1}Rate`] + hifGlobalPct + curMemPct[1] + deck.supPct[1], 4);
                const tp2 = roundN(realStats[`${slotKey2}Rate`] + hifGlobalPct + curMemPct[2] + deck.supPct[2], 4);
                const totalPctDisplay = [roundN(tp0, 2), roundN(tp1, 2), roundN(tp2, 2)];

                const spEntry0 = getSpMainGainEntry(spGroup.key, 0, tp0, spVariants);
                const spEntry1 = getSpMainGainEntry(spGroup.key, 1, tp1, spVariants);
                const spEntry2 = getSpMainGainEntry(spGroup.key, 2, tp2, spVariants);
                const subDayEntry0 = getSubDayGains(tp0);
                const subDayEntry1 = getSubDayGains(tp1);
                const subDayEntry2 = getSubDayGains(tp2);
                const sd0 = subDayEntry0.arr;
                const sd1 = subDayEntry1.arr;
                const sd2 = subDayEntry2.arr;
                const sdAll = [sd0, sd1, sd2];
                const exEntry0 = getExGainEntry(0, tp0);
                const exEntry1 = getExGainEntry(1, tp1);
                const exEntry2 = getExGainEntry(2, tp2);
                const spArr0 = spEntry0.arr;
                const spArr1 = spEntry1.arr;
                const spArr2 = spEntry2.arr;
                const exArr0 = exEntry0.arr;
                const exArr1 = exEntry1.arr;
                const exArr2 = exEntry2.arr;

                const base0 = baseInit0 + curMemFlat[0] + deck.supFlat[0];
                const base1 = baseInit1 + curMemFlat[1] + deck.supFlat[1];
                const base2 = baseInit2 + curMemFlat[2] + deck.supFlat[2];

                let maxExSum = -Infinity;
                for (let ai = 0; ai < allowedExamIndices.length; ai += 1) {
                  const ei = allowedExamIndices[ai];
                  const sEx = exArr0[ei] + exArr1[ei] + exArr2[ei];
                  if (sEx > maxExSum) maxExSum = sEx;
                }

                // 全组 100% 无损副属性单槽与总和上界：槽 s 有 c_s 天为主属性，故至多 8-c_s 天为副属性
                const grpMaxSub0 = subDayEntry0.prefixSums[8 - c0];
                const grpMaxSub1 = subDayEntry1.prefixSums[8 - c1];
                const grpMaxSub2 = subDayEntry2.prefixSums[8 - c2];
                let grpMaxSubSum = 0;
                if (c0 === 8) {
                  for (let w = 0; w < 8; w += 1) grpMaxSubSum += sd1[w] >= sd2[w] ? sd1[w] : sd2[w];
                } else if (c1 === 8) {
                  for (let w = 0; w < 8; w += 1) grpMaxSubSum += sd0[w] >= sd2[w] ? sd0[w] : sd2[w];
                } else if (c2 === 8) {
                  for (let w = 0; w < 8; w += 1) grpMaxSubSum += sd0[w] >= sd1[w] ? sd0[w] : sd1[w];
                } else {
                  for (let w = 0; w < 8; w += 1) {
                    const m01 = sd0[w] >= sd1[w] ? sd0[w] : sd1[w];
                    grpMaxSubSum += m01 >= sd2[w] ? m01 : sd2[w];
                  }
                }

                // 卡组级 100% 无损上界剪枝：整组无望超越当前最佳可行解时跳过全部 vi × sub × ai 迭代
                if (bestPassEff > 0 || bestFailEff > 0) {
                  const u0 = Math.min(STAT_CAP, base0 + spEntry0.maxVal + grpMaxSub0 + exEntry0.maxVal);
                  const u1 = Math.min(STAT_CAP, base1 + spEntry1.maxVal + grpMaxSub1 + exEntry1.maxVal);
                  const u2 = Math.min(STAT_CAP, base2 + spEntry2.maxVal + grpMaxSub2 + exEntry2.maxVal);
                  const minGapDeck =
                    (u0 < examLines[0] ? examLines[0] - u0 : 0) +
                    (u1 < examLines[1] ? examLines[1] - u1 : 0) +
                    (u2 < examLines[2] ? examLines[2] - u2 : 0);
                  const remCapDeck = STAT_CAP - u0 + (STAT_CAP - u1) + (STAT_CAP - u2);
                  const boundA = u0 + u1 + u2 + (remCapDeck >= 900 ? 900 : remCapDeck);
                  const boundB =
                    base0 +
                    base1 +
                    base2 +
                    spEntry0.maxVal +
                    spEntry1.maxVal +
                    spEntry2.maxVal +
                    grpMaxSubSum +
                    maxExSum +
                    900;
                  if (bestPassEff > 0) {
                    if (minGapDeck > 900 || boundA < bestPassEff || boundB < bestPassEff) continue;
                  } else if (minGapDeck > 900 && (boundA < bestFailEff || boundB < bestFailEff)) {
                    continue;
                  }
                }

                for (let vi = 0; vi < spVariants.length; vi += 1) {
                  const variant = spVariants[vi];
                  const mv0 = spArr0[vi];
                  const mv1 = spArr1[vi];
                  const mv2 = spArr2[vi];
                  const bMain0 = base0 + mv0;
                  const bMain1 = base1 + mv1;
                  const bMain2 = base2 + mv2;
                  const bMainSum = bMain0 + bMain1 + bMain2;

                  if (bestPassEff > 0) {
                    const seq0 = variant.seq0;
                    let viMaxSub0 = 0;
                    let viMaxSub1 = 0;
                    let viMaxSub2 = 0;
                    let viMaxSubSum = 0;
                    for (let w = 0; w < 8; w += 1) {
                      const p = seq0[w];
                      const [a, b] = SP_SUB_CANDIDATES[p];
                      const va = sdAll[a][w];
                      const vb = sdAll[b][w];
                      if (a === 0) viMaxSub0 += va;
                      else if (a === 1) viMaxSub1 += va;
                      else viMaxSub2 += va;
                      if (b === 0) viMaxSub0 += vb;
                      else if (b === 1) viMaxSub1 += vb;
                      else viMaxSub2 += vb;
                      viMaxSubSum += va >= vb ? va : vb;
                    }
                    const u0v = Math.min(STAT_CAP, bMain0 + viMaxSub0 + exEntry0.maxVal);
                    const u1v = Math.min(STAT_CAP, bMain1 + viMaxSub1 + exEntry1.maxVal);
                    const u2v = Math.min(STAT_CAP, bMain2 + viMaxSub2 + exEntry2.maxVal);
                    const minGapV =
                      (u0v < examLines[0] ? examLines[0] - u0v : 0) +
                      (u1v < examLines[1] ? examLines[1] - u1v : 0) +
                      (u2v < examLines[2] ? examLines[2] - u2v : 0);
                    if (minGapV > 900) continue;
                    const remCapV = STAT_CAP - u0v + (STAT_CAP - u1v) + (STAT_CAP - u2v);
                    const boundAV = u0v + u1v + u2v + (remCapV >= 900 ? 900 : remCapV);
                    const boundBV = bMainSum + viMaxSubSum + maxExSum + 900;
                    if (boundAV < bestPassEff || boundBV < bestPassEff) continue;
                  }

                  const subStates = getSubStatesForVariant(variant, tp0, tp1, tp2, sd0, sd1, sd2);
                  for (let si = 0; si < subStates.length; si += 1) {
                    const st = subStates[si];
                    // subStates 按副属性总和降序排列：总和上界已落后时 100% 无损提前截断
                    if (bestPassEff > 0 && bMainSum + st.sum + maxExSum + 900 < bestPassEff) break;
                    const sv0 = mv0 + st.dg0;
                    const sv1 = mv1 + st.dg1;
                    const sv2 = mv2 + st.dg2;
                    const bSp0 = base0 + sv0;
                    const bSp1 = base1 + sv1;
                    const bSp2 = base2 + sv2;

                    if (bestPassEff > 0) {
                      const u0s = Math.min(STAT_CAP, bSp0 + exEntry0.maxVal);
                      const u1s = Math.min(STAT_CAP, bSp1 + exEntry1.maxVal);
                      const u2s = Math.min(STAT_CAP, bSp2 + exEntry2.maxVal);
                      const minGapS =
                        (u0s < examLines[0] ? examLines[0] - u0s : 0) +
                        (u1s < examLines[1] ? examLines[1] - u1s : 0) +
                        (u2s < examLines[2] ? examLines[2] - u2s : 0);
                      if (minGapS > 900) continue;
                      const remCapS = STAT_CAP - u0s + (STAT_CAP - u1s) + (STAT_CAP - u2s);
                      const boundAS = u0s + u1s + u2s + (remCapS >= 900 ? 900 : remCapS);
                      if (boundAS < bestPassEff) continue;
                    }

                    for (let ai = 0; ai < allowedExamIndices.length; ai += 1) {
                      const ei = allowedExamIndices[ai];
                      const ev0 = exArr0[ei];
                      const ev1 = exArr1[ei];
                      const ev2 = exArr2[ei];
                      const p0 = bSp0 + ev0;
                      const p1 = bSp1 + ev1;
                      const p2 = bSp2 + ev2;

                      const c0 = p0 > STAT_CAP ? STAT_CAP : p0;
                      const c1 = p1 > STAT_CAP ? STAT_CAP : p1;
                      const c2 = p2 > STAT_CAP ? STAT_CAP : p2;
                      const minGapBeforeBiz =
                        (c0 < examLines[0] ? examLines[0] - c0 : 0) +
                        (c1 < examLines[1] ? examLines[1] - c1 : 0) +
                        (c2 < examLines[2] ? examLines[2] - c2 : 0);
                      if (bestPassEff > 0) {
                        // 已有三项均过审查线的可行解：不可能过线或有效总属性上界已落后时无损剪枝
                        if (minGapBeforeBiz > 900) continue;
                        const remCap = STAT_CAP - c0 + (STAT_CAP - c1) + (STAT_CAP - c2);
                        const upperBound = c0 + c1 + c2 + (remCap >= 900 ? 900 : remCap);
                        if (upperBound < bestPassEff) continue;
                      } else if (bestFailEff > 0 && minGapBeforeBiz > 900) {
                        const remCap = STAT_CAP - c0 + (STAT_CAP - c1) + (STAT_CAP - c2);
                        const upperBound = c0 + c1 + c2 + (remCap >= 900 ? 900 : remCap);
                        if (upperBound < bestFailEff) continue;
                      }

                      let biz = allocateBusinessStats(p0, p1, p2, bizCache, examLines);
                      if (thresholdChecks.length > 0) {
                        let threshOk = true;
                        for (let ti = 0; ti < thresholdChecks.length; ti += 1) {
                          const chk = thresholdChecks[ti];
                          const met = biz.rawStats[chk.minStatSlot] >= chk.minStatVal;
                          if (met !== chk.forced) {
                            threshOk = false;
                            break;
                          }
                        }
                        if (!threshOk) {
                          if (!biz.examPassed) {
                            biz = allocateBusinessStatsWithThresholds(p0, p1, p2, examLines, thresholdChecks);
                            if (!biz) continue;
                          } else {
                            continue;
                          }
                        }
                      }
                      const rating = calcHifRating(biz.effectiveTotal, round1Wan, round2Wan, star);
                      const sortKey = [
                        biz.examPassed ? 1 : 0,
                        rating.finalRating,
                        biz.effectiveTotal,
                        -biz.shortfall,
                        -biz.overflowLoss,
                        -act.outing,
                        supFlatTotal,
                      ];

                      if (!bestRec || compareSortKeys(sortKey, bestRec.sortKey) > 0) {
                        if (biz.examPassed) {
                          bestPassEff = Math.max(bestPassEff, biz.effectiveTotal);
                        } else {
                          bestFailEff = Math.max(bestFailEff, biz.effectiveTotal);
                        }
                        bestRec = {
                          sortKey,
                          idol,
                          realStats,
                          slotAttrs,
                          tendency,
                          examLines,
                          examShortfall: biz.shortfall,
                          examPassed: biz.examPassed,
                          ratio: deck.ratio,
                          slotCounts: deck.slotCounts,
                          cards: deck.cards,
                          borrowed: deck.borrowed,
                          miniDrinkActive: dm.forceMini,
                          miniDrinks: dm.miniDrinks,
                          trifoldDrinkActive: dm.forceTri,
                          trifoldDrinks: dm.trifoldDrinks,
                          bigDrinkActive: dm.forceBig,
                          bigDrinks: dm.bigDrinks,
                          itemDrinksTotal: dm.extraDrinks,
                          drinkBreakdown: dm.drinkBreakdown,
                          actLabel,
                          actCounts: act,
                          spSeq: variant.seq,
                          spSubSeq: st.subSeq,
                          examTargets: EXAM_ALLOC_CANDIDATES[ei].targets,
                          bizSplit: biz.bizSplit,
                          bizChoices: biz.bizChoices,
                          rawStats: biz.rawStats,
                          cappedStats: biz.cappedStats,
                          effectiveTotal: biz.effectiveTotal,
                          overflowLoss: biz.overflowLoss,
                          totalPct: totalPctDisplay,
                          supPctSum: deck.supPct,
                          supFlatSum: deck.supFlat,
                          blueGain: [sv0 + ev0, sv1 + ev1, sv2 + ev2],
                          memPct: curMemPct.slice(),
                          memFlat: curMemFlat.slice(),
                          autoMemory,
                          baseDrinks: routeBaseDrinks,
                          isDefaultFlowDrinks: routeIsDefaultFlowDrinks,
                          flowDrinkDetail: routeFlowDrinkDetail,
                          redStairsRouteActive,
                          rating,
                        };
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    if (!bestRec) {
      if (primaryMinSp > 0) {
        return {
          ok: false,
          error: `当前绑定的支援卡不足以满足「主练属性至少 ${primaryMinSp} 张 SP 卡」的 6 卡配队要求，请降低 SP 限制（如改用 ${primaryMinSp > 1 ? `${primaryMinSp - 1}sp 或 ` : ''}0sp 取消 SP 限制）后重试。`,
        };
      }
      return {
        ok: false,
        error: '当前绑定的支援卡数量不足，无法组成 6 卡配队（至少需持有 5 张同流派/通用可用支援卡）。',
      };
    }

    // 补充 supportCard 对象与每张卡的实际产饮料瓶数 drinkBonus：自有卡按槽位与近似价值降序排列，借卡固定排在第 6 张
    const drinkBonusByKey = new Map((bestRec.drinkBreakdown || []).map((d) => [d.supportKey, d.drinks]));
    const sortedCards = bestRec.cards
      .map((c) => ({
        ...c,
        drinkBonus: drinkBonusByKey.get(c.supportKey) || 0,
        supportCard: supportByKey ? supportByKey[c.supportKey] || null : null,
      }))
      .sort((a, b) => {
        if (Boolean(a.borrowed) !== Boolean(b.borrowed)) return a.borrowed ? 1 : -1;
        if (a.slot !== b.slot) return a.slot - b.slot;
        return b.flat + b.pct * 10 - (a.flat + a.pct * 10);
      });

    return {
      ok: true,
      result: {
        ...bestRec,
        spSeq: bestRec.spSeq.slice(),
        spSubSeq: bestRec.spSubSeq.slice(),
        primaryMinSp,
        memPct: bestRec.memPct.slice(),
        memFlat: bestRec.memFlat.slice(),
        autoMemory: Boolean(bestRec.autoMemory),
        baseDrinks: bestRec.baseDrinks,
        isDefaultFlowDrinks: Boolean(bestRec.isDefaultFlowDrinks),
        flowDrinkDetail: bestRec.flowDrinkDetail || '',
        redStairsRouteActive: Boolean(bestRec.redStairsRouteActive),
        idolPotential3,
        potential3Bonus,
        allowLogicMiniDrink,
        miniDrinkBanned: banMiniDrink,
        customSummary: effectiveCustomSummary,
        cards: sortedCards,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // P 卡智能解析（支持 P卡key / 角色+卡名 / 仅卡名 / 角色+流派 / 单流派角色）
  // ---------------------------------------------------------------------------
  function normText(s) {
    const half = String(s || '').replace(/[\uFF01-\uFF5E]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
    );
    return half
      .toLowerCase()
      .replace(/[\s\u3000！!？?・･·「」『』()（）♪♡♥★☆↑↓.,、。~～\-_:：/\\]+/g, '');
  }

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

  function normRoleText(s) {
    return normText(s).replace(/[篠澤広廣姫倉雲鈴亞婭亚會長氷毬]/g, (ch) => ROLE_CHAR_VARIANTS[ch] || ch);
  }

  function buildCharAliasList(characters, externalAliases) {
    const list = [];
    const seen = new Set();
    const add = (code, alias) => {
      if (!alias) return;
      const n = normRoleText(alias);
      if (!n) return;
      const k = `${code}:${n}`;
      if (seen.has(k)) return;
      seen.add(k);
      list.push({ code, raw: String(alias), norm: n, isSingleChar: Array.from(n).length <= 1 });
    };

    for (const [code, fullName] of Object.entries(characters || {})) {
      add(code, code);
      add(code, fullName);
    }
    for (const map of [externalAliases, EXTRA_CHAR_ALIASES]) {
      for (const [code, aliases] of Object.entries(map || {})) {
        if (!characters || !Object.prototype.hasOwnProperty.call(characters, code)) continue;
        for (const a of aliases || []) add(code, a);
      }
    }

    // 长别名优先匹配，防止短词抢占前缀
    list.sort((a, b) => b.norm.length - a.norm.length);
    return list;
  }

  function sortCidolPreference(items, ownedCidolSet) {
    const owned = ownedCidolSet || {};
    return items.slice().sort((a, b) => {
      const ao = owned[a.key] ? 1 : 0;
      const bo = owned[b.key] ? 1 : 0;
      if (ao !== bo) return bo - ao;
      const ar = Number(a.rarity) || 0;
      const br = Number(b.rarity) || 0;
      if (ar !== br) return br - ar;
      return Number(b.number) - Number(a.number);
    });
  }

  function extractRoleAndPlanFromTokens(rawQuery, characters, charAliases) {
    const aliasList = buildCharAliasList(characters, charAliases);
    const planWordMap = new Map();
    for (const [plan, words] of Object.entries(PLAN_KEYWORDS)) {
      for (const w of words) planWordMap.set(normText(w), plan);
    }

    const rawTokens = String(rawQuery || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    let matchedChar = null;
    let matchedPlan = null;
    const remainParts = [];

    for (const tk of rawTokens) {
      const nt = normText(tk);
      if (!nt) continue;
      const rt = normRoleText(tk);

      if (!matchedPlan && planWordMap.has(nt)) {
        matchedPlan = planWordMap.get(nt);
        continue;
      }

      // 先查完整 token 匹配（含简繁/日文混写及单字别名）
      const exactChar = aliasList.find((a) => a.norm === rt);
      if (!matchedChar && exactChar) {
        matchedChar = { code: exactChar.code, name: (characters && characters[exactChar.code]) || exactChar.code };
        continue;
      }

      // 处理同一无空格 token 中混入多字角色或流派前缀/后缀（如「莉波感性」「篠泽广ガラクタロード」）
      let rest = nt;
      let roleRest = rt;
      let changed = true;
      while (changed) {
        changed = false;
        if (!matchedChar) {
          for (const a of aliasList) {
            if (a.isSingleChar) continue;
            if (roleRest.startsWith(a.norm)) {
              matchedChar = { code: a.code, name: (characters && characters[a.code]) || a.code };
              rest = rest.slice(a.norm.length);
              roleRest = roleRest.slice(a.norm.length);
              changed = true;
              break;
            }
            if (roleRest.endsWith(a.norm)) {
              matchedChar = { code: a.code, name: (characters && characters[a.code]) || a.code };
              rest = rest.slice(0, rest.length - a.norm.length);
              roleRest = roleRest.slice(0, roleRest.length - a.norm.length);
              changed = true;
              break;
            }
          }
          if (changed) continue;
        }
        if (!matchedPlan) {
          for (const [pw, pVal] of planWordMap.entries()) {
            if (rest.startsWith(pw)) {
              matchedPlan = pVal;
              rest = rest.slice(pw.length);
              roleRest = roleRest.slice(pw.length);
              changed = true;
              break;
            }
            if (rest.endsWith(pw)) {
              matchedPlan = pVal;
              rest = rest.slice(0, rest.length - pw.length);
              roleRest = roleRest.slice(0, roleRest.length - pw.length);
              changed = true;
              break;
            }
          }
        }
      }
      if (rest) remainParts.push(rest);
    }

    return {
      matchedChar,
      matchedPlan,
      cardNormQuery: remainParts.join(''),
    };
  }

  function resolveIdolForHif(rawQuery, catalog, ownedCidolSet = {}, charAliases = {}) {
    const clean = String(rawQuery || '').trim();
    if (!clean) return { ok: false, reason: 'empty' };

    const cidolCatalog = (catalog && catalog.cidol) || [];
    const cidolByKey = (catalog && catalog.cidolByKey) || {};
    const characters = (catalog && catalog.characters) || {};

    // 1. 直接匹配 cidol key
    const lowKey = clean.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(cidolByKey, lowKey)) {
      const hit = cidolByKey[lowKey];
      const base = !hit.isSkinVariant
        ? hit
        : cidolCatalog.find((x) => !x.isSkinVariant && x.idolCardId === hit.idolCardId) || hit;
      return { ok: true, idol: base };
    }

    const { matchedChar, matchedPlan, cardNormQuery } = extractRoleAndPlanFromTokens(clean, characters, charAliases);

    const filterPool = (includeSkins) =>
      cidolCatalog.filter((x) => {
        if (!includeSkins && x.isSkinVariant) return false;
        if (matchedChar && x.character !== matchedChar.code) return false;
        if (matchedPlan && x.plan !== matchedPlan) return false;
        return true;
      });

    // 2. 带有卡名关键词的检索
    if (cardNormQuery) {
      let matches = [];
      for (const includeSkins of [false, true]) {
        const pool = filterPool(includeSkins);
        const exact = pool.filter(
          (x) => normText(x.name) === cardNormQuery || normText(x.baseName) === cardNormQuery
        );
        if (exact.length > 0) {
          matches = exact;
          break;
        }
        const partial = pool.filter(
          (x) => normText(x.name).includes(cardNormQuery) || normText(x.baseName).includes(cardNormQuery)
        );
        if (partial.length > 0) {
          matches = partial;
          break;
        }
      }

      if (matches.length === 0) {
        return { ok: false, reason: 'not_found', query: clean };
      }

      // 将皮肤变体还原为对应正卡（如无对应正卡保留自身）并按 key 去重
      const normalizedMap = new Map();
      for (const hit of matches) {
        const canonical = !hit.isSkinVariant
          ? hit
          : cidolCatalog.find((x) => !x.isSkinVariant && x.idolCardId === hit.idolCardId) || hit;
        normalizedMap.set(canonical.key, canonical);
      }
      const uniqueHits = Array.from(normalizedMap.values());

      // 判断是否均归属同一角色 + 同一流派
      const groups = new Set(uniqueHits.map((x) => `${x.character}:${x.plan}`));
      if (groups.size === 1) {
        return { ok: true, idol: sortCidolPreference(uniqueHits, ownedCidolSet)[0] };
      }

      // 撞名（如 ガラクタロード / Campus mode!!）：先看用户已持有的 P 卡能否唯一消歧
      const ownedHits = uniqueHits.filter((x) => Boolean(ownedCidolSet && ownedCidolSet[x.key]));
      const ownedGroups = new Set(ownedHits.map((x) => `${x.character}:${x.plan}`));
      if (ownedGroups.size === 1 && ownedHits.length > 0) {
        return { ok: true, idol: sortCidolPreference(ownedHits, ownedCidolSet)[0] };
      }

      const examples = uniqueHits.slice(0, 3).map((x) => `${characters[x.character] || x.character} ${x.name}`);
      return { ok: false, reason: 'ambiguous_name', query: clean, examples };
    }

    // 3. 仅指定了角色（或 角色+流派）而没有具体卡名
    if (matchedChar) {
      const charBasePool = filterPool(false);
      if (charBasePool.length === 0) {
        return { ok: false, reason: 'not_found', query: clean };
      }
      const charPlans = Array.from(new Set(charBasePool.map((x) => x.plan)));
      if (matchedPlan || charPlans.length === 1) {
        return { ok: true, idol: sortCidolPreference(charBasePool, ownedCidolSet)[0] };
      }
      const sample = sortCidolPreference(charBasePool, ownedCidolSet)[0];
      return {
        ok: false,
        reason: 'need_plan_or_card',
        characterName: matchedChar.name,
        sampleCardName: sample ? sample.name : '',
      };
    }

    return { ok: false, reason: 'not_found', query: clean };
  }

  return {
    ATTR_NAMES,
    ATTR_SHORT,
    ATTR_KEYS,
    ATTR_EN,
    PLAN_NAMES,
    PLAN_MAP,
    CHAR_TRUE_END_BONUS,
    CHAR_POTENTIAL3_BONUS,
    CHAR_BASE_STATS,
    BASE_HIF_ACTIONS,
    TRIFOLD_SUPPORT_KEY,
    BIG_DRINK_SUPPORT_KEY,
    LOGIC_BIG_DRINK_SUPPORT_KEY,
    RED_STAIRS_SUPPORT_KEY,
    DEFAULT_FLOW_DRINK_DETAIL,
    RED_STAIRS_FLOW_DRINK_DETAIL,
    DRINK_ITEM_SPECS,
    SP_DAYS,
    SP_SECONDARY_SLOT,
    SP_SUB_CANDIDATES,
    BIZ_DAYS,
    STAT_CAP,
    HIF_EXAM_LINES,
    HIF_EXAM_LINES_MONO,
    HIF_EXAM_LINES_BALANCED,
    CHAR_ATTR_PROFILE,
    HIF_GLOBAL_PCT_BONUS,
    HIF_GLOBAL_FLAT_BONUS,
    DEFAULT_AUTO_MEMORY_PRESETS,
    precomputeSpGroups,
    compileCardExpr,
    buildHifEngineFromData,
    loadHifEngine,
    clearHifEngineCache,
    getTrainBonus,
    getIdolPotential3Bonus,
    getIdolRealStats,
    getIdolAttrProfile,
    getIdolTendency,
    getIdolExamLines,
    getIdolAttrOrder,
    idolAttrOrder,
    calcHifRating,
    solveBestHifDeck,
    resolveIdolForHif,
    normText,
  };
});
