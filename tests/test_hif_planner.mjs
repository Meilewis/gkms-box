import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'koishi-plugin');
const WEB_DATA_DIR = path.join(ROOT, 'web', 'public', 'data');

const HifPlanner = require(path.join(PLUGIN_DIR, 'hif-planner.js'));
const Codec = require(path.join(PLUGIN_DIR, 'codec.js'));

test('同总和的 SP 路线保留逐日取整后不同的收益', () => {
  const group = HifPlanner.precomputeSpGroups().find((g) => g.key === '6,2,0');
  const gains = group.variants.filter(({ events }) =>
    events[0].reduce((sum, n) => sum + n, 0) === 660 &&
    events[1].reduce((sum, n) => sum + n, 0) === 480
  ).map(({ events }) => events[0].reduce((sum, n) => sum + Math.floor(n * 1.208 + 1e-9), 0));
  assert.ok(gains.includes(792));
  assert.ok(gains.includes(793));
});

function loadPluginHelpers() {
  const STUB_ID = '\u0000koishi-stub-hif-test';
  const noop = () => noop;
  const schemaProxy = new Proxy(function schema() {}, {
    get: (_t, prop) => (prop === Symbol.toPrimitive ? () => '[Schema]' : schemaProxy),
    apply: () => schemaProxy,
  });
  const stub = { Schema: schemaProxy, h: { text: (s) => s, image: (d) => d } };
  const origResolve = Module._resolveFilename;
  const origLoad = Module._load;
  Module._resolveFilename = function (req, ...rest) {
    if (req === 'koishi') return STUB_ID;
    return origResolve.call(this, req, ...rest);
  };
  Module._load = function (req, ...rest) {
    if (req === 'koishi' || req === STUB_ID) return stub;
    return origLoad.call(this, req, ...rest);
  };
  try {
    return require(path.join(PLUGIN_DIR, 'index.js'));
  } finally {
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

const characters = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'characters.json'), 'utf8'));
const supportCatalog = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'support.json'), 'utf8'));
const cidolCatalog = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'cidol.json'), 'utf8'));

const supportByKey = Object.fromEntries(supportCatalog.map((c) => [c.key, c]));
const cidolByKey = Object.fromEntries(cidolCatalog.map((c) => [c.key, c]));
const catalog = { characters, support: supportCatalog, supportByKey, cidol: cidolCatalog, cidolByKey };

const REAL_BOX_B64 =
  'My0xMjItNCwzLTExNC0xLDMtMTEwLTQsMy0xMDctNCwzLTk2LTEsMy05NC0xLDMtOTItMCwzLTkwLTAsMy04OS0xLDMtODMtMSwzLTgyLTEsMy04MS0xLDMtNzktMSwzLTc4LTEsMy03Ni0wLDMtNzAtMCwzLTY5LTQsMy02Ni00LDMtNjQtNCwzLTYyLTAsMy01OC0zLDMtNTctMCwzLTU1LTAsMy00Ni0wLDMtNDQtMCwzLTQyLTAsMy0zNy0wLDMtMzUtMCwzLTM0LTMsMy0zMS0wLDMtMjgtMSwzLTI3LTMsMy0yNS00LDMtMjQtMCwzLTIyLTEsMy0xOC0wLDMtMTctMCwzLTE2LTAsMy0xMy0wLDMtMTItMSwzLTExLTIsMy05LTQsMy03LTQsMy02LTAsMy01LTQsMy00LTAsMy0zLTAsMy0yLTQsMy0wLTAsMi04Mi0wLDItODEtMCwyLTcyLTQsMi02OC0wLDItNjEtNCwyLTQzLTQsMi03LTQsMi0zLTQsMi0xLTQ=';

const CHAR_ALIASES = {
  amao: ['amao', '有村麻央', '有村', '麻央'],
  atbm: ['atbm', '雨夜燕', '雨夜', '燕'],
  fktn: ['fktn', '藤田琴音', '藤田', '琴音'],
  hkne: ['hkne', '冰渡香名江', '冰渡', '香名江'],
  hmsz: ['hmsz', '秦谷美铃', '秦谷', '美铃'],
  hrnm: ['hrnm', '姬崎莉波', '姬崎', '莉波'],
  hski: ['hski', '花海咲季', '咲季', '大佑芽'],
  hume: ['hume', '花海佑芽', '佑芽'],
  jsna: ['jsna', '十王星南', '十王', '星南', '会长'],
  kcna: ['kcna', '仓本千奈', '仓本', '千奈'],
  kllj: ['kllj', '葛城莉莉娅', '葛城', '莉莉娅'],
  shro: ['shro', '筱泽广', '篠澤広', '筱泽', '广', 'hiro'],
  ssmk: ['ssmk', '紫云清夏', '紫云', '清夏'],
  ttmr: ['ttmr', '月村手毬', '月村', '手毬', '手球'],
};

test('HIF 引擎编译与 3060/3060 线性百分比校验通过', () => {
  const hifCardsJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'hif_cards.json'), 'utf8'));
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  assert.equal(engine.cardCount, hifCardsJson.cards.length);
  assert.equal(engine.cardCount, 204);
  assert.equal(engine.totalChecks, engine.cardCount * 15);
  assert.equal(engine.verifiedCount, 3060);
});

test('HIF 求解引擎三组黄金基准与 Python v2 100% 一致且耗时 < 2.5s', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const legacyBaselineOpts = { baseDrinks: 20, actionOverrides: { B39: 0 } };

  // 0. 校验新默认参数（相谈买饮料 B39=16、基础饮料 B40=34、第 5 日固定外出 3相谈/5支给/1外出）默认求解生效
  const rDefault = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey);
  assert.equal(rDefault.ok, true);
  assert.equal(rDefault.result.rating.finalRating, 35600);
  assert.equal(rDefault.result.actLabel, '3相谈/5支给/1外出/0特指');
  assert.equal(rDefault.result.actCounts.consult, 3);
  assert.equal(rDefault.result.actCounts.supply, 5);
  assert.equal(rDefault.result.actCounts.outing, 1);
  assert.equal(rDefault.result.actCounts.special, 0);
  assert.ok(rDefault.result.actCounts.pathExample.includes('5日外出'));

  // 1. 全 4 破 姬崎莉波 hrnm-3-017（历史 Python v2 黄金基准：B39=0, B40=20，含小饮料+16与三折叠+2）
  const t1 = Date.now();
  const r1 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, legacyBaselineOpts);
  const dt1 = Date.now() - t1;
  assert.equal(r1.ok, true);
  assert.equal(r1.result.rating.finalRating, 35230);
  assert.equal(r1.result.effectiveTotal, 7159);
  assert.equal(r1.result.overflowLoss, 61);
  assert.equal(r1.result.ratio, '2 / 4');
  assert.equal(r1.result.trifoldDrinkActive, true);
  assert.equal(r1.result.trifoldDrinks, 2);
  assert.equal(r1.result.itemDrinksTotal, 18);
  assert.ok(dt1 < 2500, `全4破莉波求解耗时过久: ${dt1}ms`);

  // 2. 全 4 破 藤田琴音 fktn-3-013（含小饮料+16与三折叠+2）
  const t2 = Date.now();
  const r2 = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-013'], null, engine, supportByKey, legacyBaselineOpts);
  const dt2 = Date.now() - t2;
  assert.equal(r2.ok, true);
  assert.equal(r2.result.rating.finalRating, 35198);
  assert.equal(r2.result.effectiveTotal, 7143);
  assert.equal(r2.result.overflowLoss, 76);
  assert.equal(r2.result.ratio, '4 / 2');
  assert.equal(r2.result.trifoldDrinkActive, true);
  assert.equal(r2.result.trifoldDrinks, 2);
  assert.equal(r2.result.itemDrinksTotal, 18);
  assert.ok(dt2 < 2500, `全4破琴音求解耗时过久: ${dt2}ms`);

  // 3. 真实用户 BOX (g41505436) + 姬崎莉波 hrnm-3-017
  const dec = Codec.decodeSupportBox(REAL_BOX_B64, supportByKey);
  assert.equal(dec.ok, true);
  const fullBoxLbs = Object.fromEntries(supportCatalog.map((c) => [c.key, -1]));
  Object.assign(fullBoxLbs, dec.map);

  const t3 = Date.now();
  const r3 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], fullBoxLbs, engine, supportByKey, legacyBaselineOpts);
  const dt3 = Date.now() - t3;
  assert.equal(r3.ok, true);
  const res3 = r3.result;
  assert.equal(res3.rating.finalRating, 34910);
  assert.equal(res3.effectiveTotal, 6999);
  assert.equal(res3.overflowLoss, 0);
  assert.equal(res3.ratio, '2 / 4');
  assert.equal(res3.trifoldDrinkActive, false);
  assert.equal(res3.trifoldDrinks, 0);
  assert.equal(res3.bigDrinkActive, false);
  assert.equal(res3.bigDrinks, 0);
  assert.equal(res3.cards.length, 6);
  // 8 天 SP 全蓝(二属 idx=2)，选拔蓝/黄/黄(slot 1,0,0)，营业累计黄+300/红+600
  assert.deepEqual(res3.spSeq, [2, 2, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual(res3.examTargets, [1, 0, 0]);
  assert.deepEqual(res3.bizSplit, [300, 0, 600]);
  const borrowedCard = res3.cards.find((c) => c.borrowed);
  assert.ok(borrowedCard);
  assert.equal(borrowedCard.supportKey, '3-0099');
  assert.equal(res3.cards[res3.cards.length - 1].borrowed, true, '借卡必须固定排在第 6 张（3×2 网格右下角）');
  assert.equal(res3.cards[res3.cards.length - 1].supportKey, '3-0099');
  assert.deepEqual(
    res3.cards.map((c) => c.supportKey).sort(),
    ['2-0007', '3-0055', '3-0064', '3-0069', '3-0070', '3-0099'].sort()
  );
  assert.ok(dt3 < 2500, `用户BOX莉波求解耗时过久: ${dt3}ms`);
  console.log(`HIF JS solve timings: allMaxHrnm=${dt1}ms, allMaxFktn=${dt2}ms, realBoxHrnm=${dt3}ms`);
});

test('HIF 引擎安全性校验：缺键默认未持有、禁止未持有小饮料白嫖加成、卡数不足优雅报错', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);

  // 1. 仅传入少量 4 破卡（且不包含 2-0007 小饮料），缺失卡不得被误当 4 破，也不能白嫖小饮料+16瓶
  const sparseBox = {
    '3-0064': 4, // 黄绝好调 (Vi 感性)
    '3-0107': 4, // 向日葵 (Vo 感性)
    '3-0069': 4, // 马自立 (Da 通用)
    '3-0070': 4, // oi! (Da 感性)
    '3-0055': 4, // 相册 (Da 感性)
  };
  const r = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], sparseBox, engine, supportByKey);
  assert.equal(r.ok, true);
  // 缺失键不得当成 4 破三折叠/本番前昼等多张入队：未借且不在 sparseBox 的卡绝不能出现
  for (const card of r.result.cards) {
    if (!card.borrowed) {
      assert.ok(Object.prototype.hasOwnProperty.call(sparseBox, card.supportKey), `未持有卡被误算入队: ${card.supportKey}`);
    }
  }
  // 借卡位如果给了本番前昼，小饮料绝不应该出现在队伍中或激活额外饮料；且未持有三折叠/大饮料亦不得白嫖
  const hasMini = r.result.cards.some((c) => c.supportKey === '2-0007');
  if (!hasMini) {
    assert.equal(r.result.miniDrinkActive, false);
    assert.equal(r.result.miniDrinks, 0);
  }
  assert.equal(r.result.trifoldDrinkActive, false);
  assert.equal(r.result.trifoldDrinks, 0);
  assert.equal(r.result.bigDrinkActive, false);
  assert.equal(r.result.bigDrinks, 0);

  // 2. 持有大饮料 (3-0030) 时触发 +min(B25, 4) 饮料联动，且 B25=2 时精确衰减为 +2 瓶
  const bigDrinkBox = {
    '3-0030': 4, // 大饮料 (Da 感性)
    '3-0064': 4, // 黄绝好调
    '3-0069': 4, // 马自立
    '3-0070': 4, // oi!
    '3-0099': 4, // 本番前昼
  };
  const rBigDefault = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], bigDrinkBox, engine, supportByKey);
  assert.equal(rBigDefault.ok, true);
  assert.equal(rBigDefault.result.bigDrinkActive, true);
  assert.equal(rBigDefault.result.bigDrinks, 4);
  assert.equal(rBigDefault.result.itemDrinksTotal, rBigDefault.result.miniDrinks + rBigDefault.result.bigDrinks);
  assert.ok(rBigDefault.result.itemDrinksTotal >= 18);

  const rBigCap2 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], bigDrinkBox, engine, supportByKey, {
    actionOverrides: { B25: 2 },
  });
  assert.equal(rBigCap2.ok, true);
  assert.equal(rBigCap2.result.bigDrinkActive, true);
  assert.equal(rBigCap2.result.bigDrinks, 2);

  // 3. 卡数不足 5 张无法凑齐 6 卡（5+1借）时返回优雅错误
  const tinyBox = { '3-0064': 4, '3-0069': 4 };
  const rTiny = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], tinyBox, engine, supportByKey);
  assert.equal(rTiny.ok, false);
  assert.match(rTiny.error, /数量不足/);
});

test('resolveIdolForHif 智能匹配各类查询', () => {
  const ownedSet = { 'hrnm-3-017': true, 'amao-3-000': true };

  // P 卡 key 精确命中
  const byKey = HifPlanner.resolveIdolForHif('hrnm-3-017', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(byKey.ok, true);
  assert.equal(byKey.idol.key, 'hrnm-3-017');

  // 角色 + 全角/日语卡名
  const byCharCard = HifPlanner.resolveIdolForHif('姬崎莉波 ガラクタロード', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(byCharCard.ok, true);
  assert.equal(byCharCard.idol.key, 'hrnm-3-017');

  // 简称 + 中文流派 / 英文流派
  const byPlanZh = HifPlanner.resolveIdolForHif('莉波 感性', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(byPlanZh.ok, true);
  assert.equal(byPlanZh.idol.character, 'hrnm');
  assert.equal(byPlanZh.idol.plan, 'Sense');

  const byPlanEn = HifPlanner.resolveIdolForHif('莉波 sense', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(byPlanEn.ok, true);
  assert.equal(byPlanEn.idol.character, 'hrnm');
  assert.equal(byPlanEn.idol.plan, 'Sense');

  // 无空格连写（莉波感性）
  const byCompact = HifPlanner.resolveIdolForHif('莉波感性', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(byCompact.ok, true);
  assert.equal(byCompact.idol.character, 'hrnm');
  assert.equal(byCompact.idol.plan, 'Sense');

  // 唯一 P 卡名
  const byUniqueCard = HifPlanner.resolveIdolForHif('Fluorite', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(byUniqueCard.ok, true);
  assert.equal(byUniqueCard.idol.key, 'amao-3-000');

  // 同名卡 ガラクタロード：在持有列表唯一时自动消歧，否则提示歧义
  const disambigOwned = HifPlanner.resolveIdolForHif('ガラクタロード', catalog, { 'hrnm-3-017': true }, CHAR_ALIASES);
  assert.equal(disambigOwned.ok, true);
  assert.equal(disambigOwned.idol.key, 'hrnm-3-017');

  const ambiguous = HifPlanner.resolveIdolForHif('ガラクタロード', catalog, {}, CHAR_ALIASES);
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.reason, 'ambiguous_name');
  assert.ok(ambiguous.examples.length >= 2);

  // 多流派只输入角色名：提示补充流派或 P 卡名
  const onlyChar = HifPlanner.resolveIdolForHif('姬崎莉波', catalog, ownedSet, CHAR_ALIASES);
  assert.equal(onlyChar.ok, false);
  assert.equal(onlyChar.reason, 'need_plan_or_card');

  // 单流派角色（hkne 冰渡香名江）：直接命中最新 SSR Sense
  const singlePlanChar = HifPlanner.resolveIdolForHif('香名江', catalog, {}, CHAR_ALIASES);
  assert.equal(singlePlanChar.ok, true);
  assert.equal(singlePlanChar.idol.character, 'hkne');
  assert.equal(singlePlanChar.idol.plan, 'Sense');

  // 简繁/日文混写及日文原名/假名别名检索
  const mixedShro = HifPlanner.resolveIdolForHif('篠泽广 ガラクタロード', catalog, {}, CHAR_ALIASES);
  assert.equal(mixedShro.ok, true);
  assert.equal(mixedShro.idol.key, 'shro-3-018');
  assert.equal(mixedShro.idol.character, 'shro');

  const jpHrnm = HifPlanner.resolveIdolForHif('姫崎莉波 ガラクタロード', catalog, {}, CHAR_ALIASES);
  assert.equal(jpHrnm.ok, true);
  assert.equal(jpHrnm.idol.key, 'hrnm-3-017');

  const jpFktn = HifPlanner.resolveIdolForHif('藤田ことね 感性', catalog, {}, CHAR_ALIASES);
  assert.equal(jpFktn.ok, true);
  assert.equal(jpFktn.idol.character, 'fktn');
  assert.equal(jpFktn.idol.plan, 'Sense');

  const jpKllj = HifPlanner.resolveIdolForHif('葛城リーリヤ 理性', catalog, {}, CHAR_ALIASES);
  assert.equal(jpKllj.ok, true);
  assert.equal(jpKllj.idol.character, 'kllj');
  assert.equal(jpKllj.idol.plan, 'Logic');
});

test('网页端全量 P 卡与皮肤生成的「复制配卡指令」100% 精准命中目标角色与流派', () => {
  const Plugin = loadPluginHelpers();
  const webChars = JSON.parse(fs.readFileSync(path.join(WEB_DATA_DIR, 'characters.json'), 'utf8'));
  const webCidol = JSON.parse(fs.readFileSync(path.join(WEB_DATA_DIR, 'cidol.json'), 'utf8'));
  const webCidolByKey = Object.fromEntries(webCidol.map((c) => [c.key, c]));
  const webCatalog = { characters: webChars, cidol: webCidol, cidolByKey: webCidolByKey };

  assert.ok(webCidol.length >= 317, `预期 P 卡及皮肤数 >= 317，实际 ${webCidol.length}`);
  assert.ok(webCidolByKey['amao-3-023'] && webCidolByKey['atbm-3-020']);
  let matched = 0;
  for (const s of webCidol) {
    const charName = webChars[s.character] || s.character.toUpperCase();
    const targetName = s.isSkinVariant && s.baseName ? s.baseName : s.name;
    const hifCmd = `hif配卡 ${charName} ${targetName}`;
    const parsed = Plugin.parseHifDeckCommand(hifCmd);
    assert.ok(parsed && parsed.rawArg, `指令解析失败: ${hifCmd}`);
    const resolved = HifPlanner.resolveIdolForHif(parsed.rawArg, webCatalog, {}, Plugin.CHAR_ALIASES);
    assert.equal(resolved.ok, true, `未命中 ${s.key}: ${hifCmd} => ${JSON.stringify(resolved)}`);
    assert.equal(resolved.idol.character, s.character, `角色不匹配 ${s.key}: ${hifCmd}`);
    assert.equal(resolved.idol.plan, s.plan, `流派不匹配 ${s.key}: ${hifCmd}`);
    matched += 1;
  }
  assert.equal(matched, webCidol.length);
});

test('HIF 参数编解码器前后端字节一致、边界拒绝与自定义求解生效', () => {
  const pluginCodecPath = path.join(PLUGIN_DIR, 'hif-params-codec.js');
  const webCodecPath = path.join(ROOT, 'web', 'public', 'hif-params-codec.js');
  assert.equal(
    fs.readFileSync(pluginCodecPath, 'utf8'),
    fs.readFileSync(webCodecPath, 'utf8'),
    'koishi-plugin 与 web/public 的 hif-params-codec.js 必须字节级完全一致'
  );

  const HifParamsCodec = require(pluginCodecPath);

  // 1. 全默认编码为空字符串，且默认三属回忆固值为 80 (4×20)，B39 为 16，B40 为 34，B41/B46 为 0
  const defaults = HifParamsCodec.getDefaultParams();
  assert.equal(defaults.mf3, 80);
  assert.equal(defaults.B39, 16);
  assert.equal(defaults.B40, 34);
  assert.equal(defaults.B41, 0);
  assert.equal(defaults.B46, 0);
  assert.equal(HifParamsCodec.encodeHifParams(defaults), '');

  // 2. 仅编码非默认修改项并无损回环解码
  const customParams = { ...defaults, mp1: 20, B40: 35, B39: 10, B44: 12 };
  const code = HifParamsCodec.encodeHifParams(customParams);
  assert.ok(code.startsWith('hp1_'));
  assert.ok(code.length < 64);

  const dec = HifParamsCodec.decodeHifParams(code);
  assert.equal(dec.ok, true);
  assert.equal(dec.code, code);
  assert.deepEqual(dec.overrides, { mp1: 20, B39: 10, B40: 35, B44: 12 });
  assert.deepEqual(dec.solveOptions.memPct, [20, 11.2, 0]);
  assert.equal(dec.solveOptions.baseDrinks, 35);
  assert.deepEqual(dec.solveOptions.actionOverrides, { B39: 10, B44: 12 });

  // 3. 安全拒收：B30 锁定不可改 / 未知键 / 越界 / 非整数 / 坏字符
  const badB30 = `hp1_${Buffer.from('B30=8', 'utf8').toString('base64url')}`;
  assert.equal(HifParamsCodec.decodeHifParams(badB30).ok, false);
  const badUnknown = `hp1_${Buffer.from('B99=1', 'utf8').toString('base64url')}`;
  assert.equal(HifParamsCodec.decodeHifParams(badUnknown).ok, false);
  const badFloat = `hp1_${Buffer.from('B40=20.5', 'utf8').toString('base64url')}`;
  assert.equal(HifParamsCodec.decodeHifParams(badFloat).ok, false);
  const badRange = `hp1_${Buffer.from('mp1=150', 'utf8').toString('base64url')}`;
  assert.equal(HifParamsCodec.decodeHifParams(badRange).ok, false);
  assert.equal(HifParamsCodec.decodeHifParams('hp1_!!!').ok, false);

  // 4. extractHifParamsCode 前置与后置均能正确剥离，多段拒绝
  const tailExt = HifParamsCodec.extractHifParamsCode(`姬崎莉波 ガラクタロード ${code}`);
  assert.equal(tailExt.ok, true);
  assert.equal(tailExt.hasParams, true);
  assert.equal(tailExt.remainQuery, '姬崎莉波 ガラクタロード');

  const headExt = HifParamsCodec.extractHifParamsCode(`HP1_${code.slice(4)} 莉波 感性`);
  assert.equal(headExt.ok, true);
  assert.equal(headExt.hasParams, true);
  assert.equal(headExt.decoded.code, code);
  assert.equal(headExt.remainQuery, '莉波 感性');

  const multiExt = HifParamsCodec.extractHifParamsCode(`莉波 ${code} ${code}`);
  assert.equal(multiExt.ok, false);

  // 5. 自定义参数进入 solveBestHifDeck 实际影响求解分数与面板
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const decBox = Codec.decodeSupportBox(REAL_BOX_B64, supportByKey);
  const fullBoxLbs = Object.fromEntries(supportCatalog.map((c) => [c.key, -1]));
  Object.assign(fullBoxLbs, decBox.map);

  const baseline = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], fullBoxLbs, engine, supportByKey);
  const customSolved = HifPlanner.solveBestHifDeck(
    cidolByKey['hrnm-3-017'],
    fullBoxLbs,
    engine,
    supportByKey,
    dec.solveOptions
  );
  assert.equal(baseline.ok, true);
  assert.equal(customSolved.ok, true);
  assert.ok(customSolved.result.rating.finalRating > baseline.result.rating.finalRating);
  assert.ok(customSolved.result.customSummary.includes('一属回忆%=20%'));

  // 6. 自定义参数下三折叠(+2瓶)自动助力 2/4 7蓝1黄 0溢出登顶 (35794)
  const triDec = HifParamsCodec.decodeHifParams(
    'hp1_QjM1PTQsQjM3PTIsQjM4PTQsQjM5PTIwLEI0MD0zMSxCNDQ9MTMsQjUwPTIsbWYzPTEwMCxtcDE9MTgsbXAyPTE3'
  );
  assert.equal(triDec.ok, true);
  const rTri = HifPlanner.solveBestHifDeck(
    cidolByKey['hrnm-3-017'],
    null,
    engine,
    supportByKey,
    triDec.solveOptions
  );
  assert.equal(rTri.ok, true);
  assert.equal(rTri.result.rating.finalRating, 35794);
  assert.equal(rTri.result.effectiveTotal, 7441);
  assert.equal(rTri.result.overflowLoss, 0);
  assert.equal(rTri.result.ratio, '2 / 4');
  assert.equal(rTri.result.trifoldDrinkActive, true);
  assert.equal(rTri.result.trifoldDrinks, 2);

  // 7. B41(敲卡) 与 B46(特别指导) 独立覆盖生效、彼此互不影响，且正确给猫头鹰(3-0063)加分
  const b41Code = HifParamsCodec.encodeHifParams({ ...defaults, B41: 6 });
  const b41Dec = HifParamsCodec.decodeHifParams(b41Code);
  assert.equal(b41Dec.ok, true);
  assert.deepEqual(b41Dec.solveOptions.actionOverrides, { B41: 6 });

  const b46Code = HifParamsCodec.encodeHifParams({ ...defaults, B46: 2 });
  const b46Dec = HifParamsCodec.decodeHifParams(b46Code);
  assert.equal(b46Dec.ok, true);
  assert.deepEqual(b46Dec.solveOptions.actionOverrides, { B46: 2 });

  const logicOwlBox = {
    '3-0063': 4, // 猫头鹰 (Vi 理性，敲卡 B41 上限6 × 11 = +66)
    '3-0092': 4, // Vi 理性
    '3-0099': 4, // Vi 通用
    '3-0105': 4, // Da 理性
    '3-0094': 4, // Da 理性
  };
  const rOwl0 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-002'], logicOwlBox, engine, supportByKey);
  const rOwl6 = HifPlanner.solveBestHifDeck(
    cidolByKey['amao-3-002'],
    logicOwlBox,
    engine,
    supportByKey,
    b41Dec.solveOptions
  );
  const rOwlB46Only = HifPlanner.solveBestHifDeck(
    cidolByKey['amao-3-002'],
    logicOwlBox,
    engine,
    supportByKey,
    b46Dec.solveOptions
  );
  assert.equal(rOwl0.ok, true);
  assert.equal(rOwl6.ok, true);
  assert.equal(rOwlB46Only.ok, true);
  const owl0 = rOwl0.result.cards.find((c) => c.supportKey === '3-0063');
  const owl6 = rOwl6.result.cards.find((c) => c.supportKey === '3-0063');
  const owlB46 = rOwlB46Only.result.cards.find((c) => c.supportKey === '3-0063');
  assert.ok(owl0 && owl6 && owlB46, '5 张测试 BOX 下猫头鹰应上阵');
  assert.equal(owl6.flat - owl0.flat, 66, 'B41=6 应精确为猫头鹰增加 6×11=+66 固值');
  assert.equal(owlB46.flat, owl0.flat, '仅改 B46 不应联动影响 B41 敲卡固值');

  // 8. 全部 27 个可编辑参数设最大值时编码与解码往返成功（长度超过旧 256 上限但不超 384）
  const allMaxParams = HifParamsCodec.getDefaultParams();
  for (const k of HifParamsCodec.ALL_KEYS) {
    const spec = HifParamsCodec.PARAM_SPECS[k];
    if (!spec.locked) allMaxParams[k] = spec.max;
  }
  const allMaxCode = HifParamsCodec.encodeHifParams(allMaxParams);
  assert.ok(allMaxCode.length > 256 && allMaxCode.length <= HifParamsCodec.MAX_CODE_CHARS);
  const allMaxDec = HifParamsCodec.decodeHifParams(allMaxCode);
  assert.equal(allMaxDec.ok, true, `全参最大值解码失败: ${allMaxDec.error}`);
  assert.equal(allMaxDec.code, allMaxCode);
  assert.equal(allMaxDec.fullParams.mp1, 100);
  assert.equal(allMaxDec.fullParams.B40, 60);
});

test('新增 9 张 S 卡及 3-0117 t强化词条变量求值无 NaN/undefined', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const hifCardsJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'hif_cards.json'), 'utf8'));
  const newKeys = ['3-0122', '3-0118', '3-0117', '3-0116', '3-0115', '3-0114', '2-0086', '2-0085', '2-0084'];
  const baseR = {
    B11: 1200, B12: 900, B13: 300,
    B14: 6, B15: 6, B17: 2, B18: 2, B20: 0, B21: 0,
    B23: 6, B24: 12, B25: 10, B26: 10, B27: 12,
    B28: 2, B29: 2, B30: 6, B31: 2, B32: 0, B33: 2, B34: 4,
    B35: 6, B36: 3, B37: 3, B38: 3, B39: 0, B40: 20, B41: 0,
    B42: 10, B43: 12, B44: 10, B45: 12, B46: 0, B47: 6, B48: 2, B49: 4, B50: 5,
  };

  for (const key of newKeys) {
    const rawCard = hifCardsJson.cards.find((c) => c.supportKey === key);
    assert.ok(rawCard, `hif_cards.json 缺少新卡 ${key}`);
    const engineCard = engine.cards.find((c) => c.supportKey === key);
    assert.ok(engineCard, `engine.cards 缺少新卡 ${key}`);
    for (const mode of ['noItem', 'withItem']) {
      for (let lb = 0; lb <= 4; lb += 1) {
        const exprs = rawCard.exprs[mode][String(lb)];
        assert.equal(exprs.length, 3);
        for (const expr of exprs) {
          const fn = HifPlanner.compileCardExpr(expr);
          const val = fn(baseR, false);
          assert.equal(typeof val, 'number');
          assert.ok(Number.isFinite(val), `${key} ${mode} lb=${lb} 求值非法: ${val}`);
        }
      }
    }
  }

  // 专门验证 3-0117 (戈登咲姆季) 的 t强化 词条：依赖 (B28 + B29) 且封顶 3 次（2~4破每次 +28）
  const card3117 = hifCardsJson.cards.find((c) => c.supportKey === '3-0117');
  assert.deepEqual(card3117.deps, ['B11', 'B12', 'B13', 'B15', 'B18', 'B21', 'B28', 'B29', 'B34']);
  const fn3117Max = HifPlanner.compileCardExpr(card3117.exprs.withItem['4'][0]);
  const vSum1 = fn3117Max({ ...baseR, B28: 1, B29: 0 }, false);
  const vSum3 = fn3117Max({ ...baseR, B28: 2, B29: 1 }, false);
  const vSum4 = fn3117Max({ ...baseR, B28: 2, B29: 2 }, false);
  assert.equal(vSum3 - vSum1, 56, 't强化总次数从 1 升到 3 应增加 2×28=56');
  assert.equal(vSum4, vSum3, 't强化总次数超过 3 应封顶为 3');

  // 实际带入求解器验证包含 3-0117 等新卡时可完整求出有限高分
  const newCardBox = {
    '3-0117': 4,
    '3-0122': 4,
    '3-0115': 4,
    '3-0064': 4,
    '3-0069': 4,
    '3-0070': 4,
  };
  const solved = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], newCardBox, engine, supportByKey);
  assert.equal(solved.ok, true);
  assert.ok(Number.isFinite(solved.result.rating.finalRating) && solved.result.rating.finalRating > 30000);
});

test('solveBestHifDeck 支持 primaryMinSp (1/2/3)、4/4 平分规则与借卡不优先偏向 SP', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));

  const checkPrimarySpRule = (res, minSp) => {
    assert.equal(res.cards.length, 6, '配队必须严格等于 6 张支援卡');
    const spCounts = [0, 0, 0];
    for (const s of res.spSeq) {
      if (s >= 1 && s <= 3) spCounts[s - 1] += 1;
    }
    const maxSp = Math.max(...spCounts);
    const slotSps = [1, 2, 3].map((slot) => res.cards.filter((c) => c.slot === slot && c.isSp).length);
    const okSlots = [0, 1, 2].filter((idx) => spCounts[idx] === maxSp && slotSps[idx] >= minSp);
    assert.ok(
      okSlots.length >= 1,
      `主训练属性(SP次数=${spCounts.join('/')})任一最高属性须 >= ${minSp} SP，实际各槽SP=${slotSps.join('/')}`
    );
  };

  // 1. 全 4 破 (hrnm-3-017) 下 0/1/2/3sp 总评单调不增且全部满足主练属性 SP 下限
  const allMaxRatings = [];
  for (const minSp of [0, 1, 2, 3]) {
    const r = HifPlanner.solveBestHifDeck(
      cidolByKey['hrnm-3-017'],
      null,
      engine,
      supportByKey,
      minSp > 0 ? { primaryMinSp: minSp } : {}
    );
    assert.equal(r.ok, true, `全4破 ${minSp}sp 求解失败: ${r.error}`);
    assert.equal(r.result.primaryMinSp, minSp);
    if (minSp > 0) {
      checkPrimarySpRule(r.result, minSp);
      assert.ok(r.result.customSummary.includes(`主练属性≥${minSp}SP`));
    }
    allMaxRatings.push(r.result.rating.finalRating);
  }
  assert.ok(
    allMaxRatings[0] >= allMaxRatings[1] &&
      allMaxRatings[1] >= allMaxRatings[2] &&
      allMaxRatings[2] >= allMaxRatings[3],
    `SP 约束越紧总评不应反超: ${JSON.stringify(allMaxRatings)}`
  );

  // 2. 真实用户 BOX 下 1/2/3sp 求解均满足规则，且与 hp1 参数码合并摘要、不污染原 solveOptions
  const decBox = Codec.decodeSupportBox(REAL_BOX_B64, supportByKey);
  assert.equal(decBox.ok, true);
  const fullBoxLbs = Object.fromEntries(supportCatalog.map((c) => [c.key, -1]));
  Object.assign(fullBoxLbs, decBox.map);

  const realRatings = [];
  for (const minSp of [0, 1, 2, 3]) {
    const t0 = Date.now();
    const r = HifPlanner.solveBestHifDeck(
      cidolByKey['hrnm-3-017'],
      fullBoxLbs,
      engine,
      supportByKey,
      minSp > 0 ? { primaryMinSp: minSp } : {}
    );
    const dt = Date.now() - t0;
    assert.equal(r.ok, true, `真实 BOX ${minSp}sp 求解失败: ${r.error}`);
    assert.ok(dt < 2500, `真实 BOX ${minSp}sp 求解耗时过长: ${dt}ms`);
    if (minSp > 0) checkPrimarySpRule(r.result, minSp);
    realRatings.push(r.result.rating.finalRating);
  }
  assert.ok(
    realRatings[0] >= realRatings[1] && realRatings[1] >= realRatings[2] && realRatings[2] >= realRatings[3],
    `真实 BOX SP 约束总评应单调不增: ${JSON.stringify(realRatings)}`
  );

  const hpCode = HifParamsCodec.encodeHifParams({ ...HifParamsCodec.getDefaultParams(), mp1: 20 });
  const hpDec = HifParamsCodec.decodeHifParams(hpCode);
  assert.equal(hpDec.ok, true);
  const mergedOptions = { ...hpDec.solveOptions, primaryMinSp: 2 };
  const mergedRes = HifPlanner.solveBestHifDeck(
    cidolByKey['hrnm-3-017'],
    fullBoxLbs,
    engine,
    supportByKey,
    mergedOptions
  );
  assert.equal(mergedRes.ok, true);
  assert.ok(mergedRes.result.customSummary.includes('一属回忆%=20%'));
  assert.ok(mergedRes.result.customSummary.includes('主练属性≥2SP'));
  assert.equal(Object.prototype.hasOwnProperty.call(hpDec.solveOptions, 'primaryMinSp'), false);

  // 3. 4/4 平分任意一属满足即可 & SP 不足优雅提示
  const splitBox44 = {
    '3-0070': 4, // Da SP
    '3-0030': 4, // Da SP
    '2-0007': 4, // Da SP (二属满足 3 SP，一属 Vi 0 SP)
    '3-0107': 4, // Vo 非SP
    '3-0064': 4, // Vi 非SP
  };
  const r44Check = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], splitBox44, engine, supportByKey, {
    primaryMinSp: 3,
  });
  assert.equal(r44Check.ok, true);
  checkPrimarySpRule(r44Check.result, 3);

  const only1SpBox = {
    '3-0070': 4, // Da SP（全盒唯一 SP 卡，加上借卡最多 2 张，无法凑齐 3 张）
    '3-0069': 4, // Da 非SP
    '3-0055': 4, // Da 非SP
    '3-0064': 4, // Vi 非SP
    '3-0107': 4, // Vo 非SP
  };
  const rFail3Sp = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], only1SpBox, engine, supportByKey, {
    primaryMinSp: 3,
  });
  assert.equal(rFail3Sp.ok, false);
  assert.match(rFail3Sp.error, /主练属性至少 3 张 SP 卡/);

  // 4. 借卡不优先考虑 SP：
  // 4a. 自持全是 0 张 SP，要求 primaryMinSp: 2（最多借 1 张）必然无法满足，优雅报错
  const hifRaw = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'hif_cards.json'), 'utf8'));
  const nonSpCards = hifRaw.cards.filter((c) => (c.plan === 0 || c.plan === 1) && c.isSp === 0);
  const noSpBox = {};
  for (const c of nonSpCards.filter((x) => x.attr === 1 || x.attr === 2).slice(0, 6)) {
    noSpBox[c.supportKey] = 4;
  }
  const rNoSp2 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], noSpBox, engine, supportByKey, {
    primaryMinSp: 2,
  });
  assert.equal(rNoSp2.ok, false);
  assert.match(rNoSp2.error, /主练属性至少 2 张 SP 卡/);

  // 4b. 构造 12 张高分非 SP 卡 + 1 张低分 SP 卡的定制引擎，验证不会越出 topBorrow 刻意借低分 SP 卡
  const synthCards = [];
  const zeroExprs = {
    noItem: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), ['0', '0', '0']])),
    withItem: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), ['0', '0', '0']])),
  };
  const highExprs = {
    noItem: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), ['300', '300', '300']])),
    withItem: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), ['300', '300', '300']])),
  };
  // Vo 6 张非SP + Da 11 张高分非SP + Da 1 张零分SP
  for (let i = 1; i <= 6; i += 1) {
    synthCards.push({
      id: i,
      supportKey: `3-900${i}`,
      rawName: `VoHigh${i}`,
      jpName: `VoHigh${i}`,
      attr: 1,
      plan: 1,
      isSp: 0,
      pcts: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), [10, 10, 10]])),
      exprs: highExprs,
      deps: [],
    });
  }
  for (let i = 1; i <= 11; i += 1) {
    synthCards.push({
      id: 100 + i,
      supportKey: `3-91${String(i).padStart(2, '0')}`,
      rawName: `DaHigh${i}`,
      jpName: `DaHigh${i}`,
      attr: 2,
      plan: 1,
      isSp: 0,
      pcts: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), [15, 15, 15]])),
      exprs: highExprs,
      deps: [],
    });
  }
  // 把低分 SP 卡分别塞到 Vo 与 Da（综合分均为 0，远低于 topBorrow 前 need+6 名额）
  synthCards.push({
    id: 901,
    supportKey: '3-9901',
    rawName: 'VoLowSp',
    jpName: 'VoLowSp',
    attr: 1,
    plan: 1,
    isSp: 1,
    pcts: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), [0, 0, 0]])),
    exprs: zeroExprs,
    deps: [],
  });
  synthCards.push({
    id: 902,
    supportKey: '3-9902',
    rawName: 'DaLowSp',
    jpName: 'DaLowSp',
    attr: 2,
    plan: 1,
    isSp: 1,
    pcts: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), [0, 0, 0]])),
    exprs: zeroExprs,
    deps: [],
  });
  // 同时让 VoHigh 多加 5 张以确保 Vo 也有 11 张高分非SP，确保 need<=4 时 Vo/Da 的 topBorrow (need+6<=10) 都不含 LowSp
  for (let i = 7; i <= 11; i += 1) {
    synthCards.push({
      id: i,
      supportKey: `3-90${String(i).padStart(2, '0')}`,
      rawName: `VoHigh${i}`,
      jpName: `VoHigh${i}`,
      attr: 1,
      plan: 1,
      isSp: 0,
      pcts: Object.fromEntries([0, 1, 2, 3, 4].map((lb) => [String(lb), [10, 10, 10]])),
      exprs: highExprs,
      deps: [],
    });
  }
  const synthEngine = HifPlanner.buildHifEngineFromData({ cards: synthCards }, 'synthetic-test');
  const synthOwnedBox = {
    '3-9001': 4,
    '3-9002': 4,
    '3-9003': 4,
    '3-9101': 4,
    '3-9102': 4,
    '3-9103': 4,
  };
  // 当手头 0 张 SP 且显式要求 primaryMinSp: 1 时，即使 SP 卡综合分排在非 SP 之后，也应能借到该 SP 卡满足约束（不产生假无解）
  const rBorrowSatisfySp = HifPlanner.solveBestHifDeck(
    cidolByKey['hrnm-3-017'],
    synthOwnedBox,
    synthEngine,
    supportByKey,
    { primaryMinSp: 1 }
  );
  assert.equal(rBorrowSatisfySp.ok, true, '显式要求 1sp 且卡池存在可借 SP 卡时不应因截断产生假无解');
  assert.ok(rBorrowSatisfySp.result.cards.some((c) => c.borrowed && c.isSp), '应通过借用卡池中的 SP 卡满足 1sp 约束');

  // 当不要求额外借 SP（primaryMinSp: 0）时，绝不刻意去借低分 SP 卡，应借高分非 SP 卡
  const rBorrowNoSpBias = HifPlanner.solveBestHifDeck(
    cidolByKey['hrnm-3-017'],
    synthOwnedBox,
    synthEngine,
    supportByKey,
    { primaryMinSp: 0 }
  );
  assert.equal(rBorrowNoSpBias.ok, true);
  assert.equal(
    rBorrowNoSpBias.result.cards.some((c) => c.borrowed && c.isSp),
    false,
    '无 SP 下限缺口时，借卡不应优先刻意去借低分 SP 卡'
  );
});

test('秦谷美铃 VEIL (蓝在三属) 支持打三属蓝 SP 与小饮料联动，且表达式支持 and/or/not/True/False', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));

  const veilCode =
    'hp1_QjI1PTAsQjI3PTAsQjM1PTUsQjM3PTIsQjM5PTIwLEI0MD0zMSxCNDI9MCxCNDM9MCxCNDU9MCxCNTA9MyxtZjI9ODAsbWYzPTAsbXAxPTE0LG1wMj0wLG1wMz0xMi42';
  const dec = HifParamsCodec.decodeHifParams(veilCode);
  assert.equal(dec.ok, true);

  const t0 = Date.now();
  const rVeil = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, dec.solveOptions);
  const dt = Date.now() - t0;
  assert.equal(rVeil.ok, true, `VEIL 求解失败: ${rVeil.error}`);
  assert.ok(dt < 2500, `VEIL 求解耗时过高: ${dt}ms`);
  assert.equal(rVeil.result.cards.length, 6);
  assert.equal(rVeil.result.rating.finalRating, 35558);
  assert.equal(rVeil.result.ratio, '1 / 1 / 4');
  assert.deepEqual(rVeil.result.spSeq, [3, 3, 3, 3, 3, 3, 3, 3]);
  assert.deepEqual(rVeil.result.spSubSeq, [1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(rVeil.result.miniDrinkActive, true);
  assert.equal(rVeil.result.miniDrinks, 16);
  const keys = rVeil.result.cards.map((c) => c.supportKey);
  assert.ok(keys.includes('2-0007'), 'VEIL 最优应携小饮料 2-0007');
  assert.ok(keys.includes('3-0062'), 'VEIL 最优应携台灯 3-0062');
  assert.ok(keys.includes('3-0069'), 'VEIL 最优应携马自立 3-0069');

  // 叠加 primaryMinSp: 2 / 3，主训练属性均落在 slot 3（蓝），且 customSummary 优先将 主练属性≥XSP 放在最前面防截断
  for (const minSp of [2, 3]) {
    const rSp = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
      ...dec.solveOptions,
      primaryMinSp: minSp,
    });
    assert.equal(rSp.ok, true);
    assert.equal(rSp.result.cards.length, 6);
    const slot3Sp = rSp.result.cards.filter((c) => c.slot === 3 && c.isSp).length;
    assert.ok(slot3Sp >= minSp, `三属为主训练时 slot3 SP 须 >= ${minSp}，实际 ${slot3Sp}`);
    assert.ok(rSp.result.customSummary.startsWith(`主练属性≥${minSp}SP`), 'SP 约束标签必须置前避免长参数被截断');
  }

  // 验证表达式编译器支持 Python 风格 and / or / not / True / False
  const logicFn = HifPlanner.compileCardExpr(
    "(100 if ((R['B40'] >= 30 and not (R['B25'] > 5)) or False) else (50 if True else 0))"
  );
  assert.equal(logicFn({ B40: 31, B25: 0 }, false), 100);
  assert.equal(logicFn({ B40: 31, B25: 8 }, false), 50);
  assert.equal(logicFn({ B40: 20, B25: 0 }, false), 50);
});

test('ex1 / ex2 / ex3 三次选拔指定控分颜色编解码与求解锁定精确生效', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  const defaults = HifParamsCodec.getDefaultParams();
  assert.equal(defaults.ex1, 0);
  assert.equal(defaults.ex2, 0);
  assert.equal(defaults.ex3, 0);

  // 1. 编解码往返与摘要文本校验
  const code = HifParamsCodec.encodeHifParams({ ...defaults, ex1: 1, ex2: 2, ex3: 3 });
  assert.ok(code.startsWith('hp1_'));
  const dec = HifParamsCodec.decodeHifParams(code);
  assert.equal(dec.ok, true);
  assert.equal(dec.summaryText, '一测=红 · 二测=蓝 · 三测=黄');
  assert.deepEqual(dec.solveOptions.examAttrLocks, [1, 2, 3]);

  // 2. 非法取值拒收
  for (const bad of ['ex1=4', 'ex2=-1', 'ex3=1.5']) {
    const badCode = `hp1_${Buffer.from(bad, 'utf8').toString('base64url')}`;
    assert.equal(HifParamsCodec.decodeHifParams(badCode).ok, false, `${bad} 应被拒收`);
  }

  // 3. 分别对不同属性排序的 P 卡（莉波 黄/蓝/红、美铃 红/黄/蓝）强制锁定全部 3 次选拔颜色
  for (const idolKey of ['hrnm-3-017', 'hmsz-3-016']) {
    const rLocked = HifPlanner.solveBestHifDeck(
      cidolByKey[idolKey],
      null,
      engine,
      supportByKey,
      dec.solveOptions
    );
    assert.equal(rLocked.ok, true);
    const chosenAttrs = rLocked.result.examTargets.map((slotIdx) => rLocked.result.slotAttrs[slotIdx]);
    assert.deepEqual(chosenAttrs, [1, 2, 3], `${idolKey} 三次选拔控分颜色必须严格锁定为 红(1)/蓝(2)/黄(3)`);
    assert.ok(rLocked.result.customSummary.includes('一测=红 · 二测=蓝 · 三测=黄'));
  }

  // 4. 仅锁定一测为红(1)，二测/三测保持自动(0)时，一测必为红且总评不超过无锁定基线
  const partDec = HifParamsCodec.decodeHifParams(HifParamsCodec.encodeHifParams({ ...defaults, ex1: 1 }));
  assert.equal(partDec.ok, true);
  assert.deepEqual(partDec.solveOptions.examAttrLocks, [1, 0, 0]);
  const rAuto = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey);
  const rPart = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, partDec.solveOptions);
  assert.equal(rPart.ok, true);
  assert.equal(rPart.result.slotAttrs[rPart.result.examTargets[0]], 1, '只锁一测时一测必须为红(1)');
  assert.ok(rPart.result.rating.finalRating <= rAuto.result.rating.finalRating);
});

test('小卡池穷举六卡组合，核对借卡可行性与最高评分', () => {
  // 同色、固定加分，所有方案共用路线收益，最高固值即最高可达评分。
  const weights = [13, 7, 11, 5, 17, 3, 19, 2];
  const cards = weights.map((weight, i) => {
    const expressions = Array.from({ length: 5 }, () => Array(3).fill(String(weight)));
    return { id: i + 1, supportKey: String(i), rawName: String(i), attr: 1, plan: 0,
      isSp: Number([1, 5, 7].includes(i)), exprs: { noItem: expressions, withItem: expressions }, deps: [] };
  });
  const engine = HifPlanner.buildHifEngineFromData({ cards });
  const box = Object.fromEntries(cards.slice(0, 6).map((c) => [c.supportKey, 4]));
  const idol = cidolByKey['hrnm-3-017'];
  for (const primaryMinSp of [0, 1, 2, 3]) {
    let best = null;
    let bestSum = -Infinity;
    for (let mask = 0; mask < 2 ** cards.length; mask++) {
      const deck = cards.filter((_, i) => mask & (1 << i));
      if (deck.length !== 6 || deck.filter((c) => !(c.supportKey in box)).length > 1) continue;
      if (deck.filter((c) => c.isSp).length < primaryMinSp) continue;
      const sum = deck.reduce((total, c) => total + weights[c.id - 1], 0);
      if (sum > bestSum) { bestSum = sum; best = deck; }
    }
    const result = HifPlanner.solveBestHifDeck(idol, box, engine, {}, { primaryMinSp });
    assert.equal(result.ok, Boolean(best));
    if (!best) continue;
    const fixed = HifPlanner.buildHifEngineFromData({ cards: best });
    const reference = HifPlanner.solveBestHifDeck(idol, null, fixed, {}, { primaryMinSp });
    assert.equal(result.result.cards.reduce((sum, c) => sum + c.flat, 0), bestSum);
    assert.equal(result.result.rating.finalRating, reference.result.rating.finalRating);
  }
});

test('配卡期间主线程可响应，连续任务复用线程并切换卡表', async () => {
  const { HifWorker } = require(path.join(PLUGIN_DIR, 'hif-worker.js'));
  const solver = new HifWorker();
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const idol = cidolByKey['hrnm-3-017'];
  let ticks = 0;
  const timer = setInterval(() => ticks++, 20);
  try {
    const first = solver.solve(idol, null, engine, supportByKey, {});
    const second = solver.solve(idol, null, { cards: engine.cards.slice(0, 5) }, {}, {});
    const result = await first;
    assert.equal(result.result.rating.finalRating, 35600);
    assert.ok(ticks >= 2);
    assert.equal((await second).ok, false);
    const broken = solver.solve(idol, null, { cards: [] }, {}, {});
    const queued = solver.solve(idol, null, engine, supportByKey, {});
    const [brokenRes, queuedRes] = await Promise.allSettled([broken, queued]);
    assert.equal(brokenRes.status, 'rejected', '坏卡表任务应精准失败');
    assert.equal(queuedRes.status, 'fulfilled', '单任务异常隔离，不得误杀队列中的后续正常任务');
    assert.equal(queuedRes.value.result.rating.finalRating, 35600);
    const recovered = await solver.solve(idol, null, engine, supportByKey, {});
    assert.equal(recovered.result.rating.finalRating, 35600);
    const third = solver.solve(idol, null, engine, supportByKey, {});
    solver.close();
    await assert.rejects(third, /disposed/);
  } finally {
    clearInterval(timer);
    solver.close();
  }
});

test('HIF 参数解码兼容历史旧默认参数码且错误文案不回显用户输入明文', () => {
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  // 旧参数码恰好包含与当前默认值相同的 B39=16,B40=34，应平滑解码为默认配置
  const sameAsDefaultCode = 'hp1_' + Buffer.from('B39=16,B40=34').toString('base64url');
  const decDefault = HifParamsCodec.decodeHifParams(sameAsDefaultCode);
  assert.equal(decDefault.ok, true);
  assert.equal(decDefault.code, '');
  assert.deepEqual(decDefault.overrides, {});

  // 含非法键名/恶意内容时，错误文案不得回显用户原始文本
  const evilCode = 'hp1_' + Buffer.from('<at type="all"/>=999').toString('base64url');
  const decEvil = HifParamsCodec.decodeHifParams(evilCode);
  assert.equal(decEvil.ok, false);
  assert.ok(!decEvil.error.includes('<at'), 'HIF 参数报错不得回显原始恶意键名');
});

test('CHAR_BASE_STATS 覆盖全部 14 位偶像且 kllj / atbm / hkne 含完整 True End 与 ✦6 特训属性', () => {
  const charCodes = Object.keys(characters).sort();
  assert.deepEqual(Object.keys(HifPlanner.CHAR_BASE_STATS).sort(), charCodes);
  assert.equal(charCodes.length, 14);

  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['kllj-3-018']), {
    vo: 95,
    da: 100,
    vi: 120,
    voRate: 18.0,
    daRate: 23.0,
    viRate: 21.0,
  });
  // 纯 stats 仍按成长率排序，但按偶像官方属性倾向表葛城莉莉娅固定为 均衡 · 黄(3) > 蓝(2) > 红(1)
  assert.deepEqual(HifPlanner.idolAttrOrder(HifPlanner.getIdolRealStats(cidolByKey['kllj-3-018'])), [2, 3, 1]);
  assert.deepEqual(HifPlanner.getIdolAttrOrder(cidolByKey['kllj-3-018']), [3, 2, 1]);
  assert.equal(HifPlanner.getIdolTendency(cidolByKey['kllj-3-018']), 'balanced');
  assert.deepEqual(HifPlanner.getIdolExamLines(cidolByKey['kllj-3-018']), [1871, 1392, 1088]);

  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['atbm-3-015']), {
    vo: 125,
    da: 150,
    vi: 120,
    voRate: 18.0,
    daRate: 23.0,
    viRate: 16.0,
  });
  assert.deepEqual(HifPlanner.idolAttrOrder(HifPlanner.getIdolRealStats(cidolByKey['atbm-3-015'])), [2, 1, 3]);

  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['hkne-3-000']), {
    vo: 95,
    da: 95,
    vi: 105,
    voRate: 19.0,
    daRate: 12.0,
    viRate: 20.0,
  });
  assert.deepEqual(HifPlanner.idolAttrOrder(HifPlanner.getIdolRealStats(cidolByKey['hkne-3-000'])), [3, 1, 2]);
});

test('12.26 官方解包新卡 3-0119 (いたずらチャンス♪) 与 3-0137 (我々に不可能はないッ！) 0~4 破求值与求解校验', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const hifCardsJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'data', 'hif_cards.json'), 'utf8'));

  const baseR = {
    B11: 1400, B12: 400, B13: 200,
    B14: 8, B15: 8, B16: 0,
    B17: 0, B18: 0, B19: 0,
    B20: 0, B21: 0, B22: 0,
    ...HifPlanner.BASE_HIF_ACTIONS,
  };

  // 1. 3-0119 いたずらチャンス♪：4破主练(8SP/1400蓝/B35=6/B45=12) = 119 + 80 + 48 + 136 + 40 + 70 = 493；0破 = 91 + 60 + 36 + 104 + 30 + 70 = 391
  const c3119 = hifCardsJson.cards.find((c) => c.supportKey === '3-0119');
  assert.ok(c3119);
  assert.equal(c3119.attr, 2);
  assert.equal(c3119.plan, 2);
  assert.equal(c3119.isSp, 0);
  assert.equal(HifPlanner.compileCardExpr(c3119.exprs.withItem['4'][0])(baseR, false), 493);
  assert.equal(HifPlanner.compileCardExpr(c3119.exprs.noItem['4'][0])(baseR, false), 423);
  assert.equal(HifPlanner.compileCardExpr(c3119.exprs.withItem['0'][0])(baseR, false), 391);
  // 0 次蓝 SP 时道具不得白嫖 +70（2 属 slot1 对应 B12=400, B18=0 -> 34 + 80 + 48 + 0 + 40 + 0 = 202）
  assert.equal(HifPlanner.compileCardExpr(c3119.exprs.withItem['4'][1])(baseR, false), 202);
  // 1 次蓝 SP 道具触发 1 次 (+35)
  assert.equal(
    HifPlanner.compileCardExpr(c3119.exprs.withItem['4'][1])({ ...baseR, B18: 1 }, false) -
      HifPlanner.compileCardExpr(c3119.exprs.noItem['4'][1])({ ...baseR, B18: 1 }, false),
    35
  );
  // 删卡超过 4 次封顶为 4
  assert.equal(
    HifPlanner.compileCardExpr(c3119.exprs.noItem['4'][0])({ ...baseR, B35: 10 }, false),
    HifPlanner.compileCardExpr(c3119.exprs.noItem['4'][0])({ ...baseR, B35: 4 }, false)
  );

  // 2. 3-0137 我々に不可能はないッ！：4破主练(8SP/B30=6/B45=12) = 65 + 104 + 30 + 40 + 40 = 279；0破 = 52 + 72 + 24 + 30 + 40 = 218
  const c3137 = hifCardsJson.cards.find((c) => c.supportKey === '3-0137');
  assert.ok(c3137);
  assert.equal(c3137.alias, '尾行5');
  assert.equal(c3137.attr, 1);
  assert.equal(c3137.plan, 2);
  assert.equal(c3137.isSp, 1);
  assert.equal(HifPlanner.compileCardExpr(c3137.exprs.withItem['4'][0])(baseR, false), 279);
  assert.equal(HifPlanner.compileCardExpr(c3137.exprs.noItem['4'][0])(baseR, false), 239);
  assert.equal(HifPlanner.compileCardExpr(c3137.exprs.withItem['0'][0])(baseR, false), 218);
  // B45=0 (纯好印象不抓干劲) 时道具归零
  assert.equal(HifPlanner.compileCardExpr(c3137.exprs.withItem['4'][0])({ ...baseR, B45: 0 }, false), 239);

  // 3. 实际代入求解器：新理性琴音 fktn-3-018 全 4 破必选 3-0119 上阵
  const rFktn = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-018'], null, engine, supportByKey);
  assert.equal(rFktn.ok, true);
  assert.ok(
    rFktn.result.cards.some((c) => c.supportKey === '3-0119'),
    '新理性蓝怪兽 3-0119 应在全 4 破理性琴音最优阵容中上阵'
  );
});

test('回归 #10: 170 张 SSR/SR/R P卡满特训+满 True End 精确公式（常规 SSR 100% 不变，SR/R 与特殊特训模板精准还原）', () => {
  const baseCards = cidolCatalog.filter((c) => !c.isSkinVariant);
  assert.equal(baseCards.length, 170);

  // 1. 全部 14 名角色的常规 3-000 SSR（及全部 128 张常规 SSR）与 CHAR_BASE_STATS 100% 分毫不差
  for (const ch of Object.keys(characters)) {
    const ssr0 = cidolByKey[`${ch}-3-000`];
    assert.ok(ssr0, `缺少 ${ch}-3-000`);
    assert.deepEqual(HifPlanner.getIdolRealStats(ssr0), HifPlanner.CHAR_BASE_STATS[ch]);
    // 仅含 { character } 无 stats 的伪对象平滑回退 CHAR_BASE_STATS
    assert.deepEqual(HifPlanner.getIdolRealStats({ character: ch }), HifPlanner.CHAR_BASE_STATS[ch]);
  }

  let regularSsrMatched = 0;
  for (const card of baseCards.filter((c) => c.rarity === '3')) {
    if (card.key === 'hrnm-3-002' || card.key === 'kllj-3-005') continue;
    assert.deepEqual(
      HifPlanner.getIdolRealStats(card),
      HifPlanner.CHAR_BASE_STATS[card.character],
      `常规 SSR ${card.key} 应与 CHAR_BASE_STATS 100% 一致`
    );
    regularSsrMatched += 1;
  }
  assert.equal(regularSsrMatched, 128);

  // 2. 特训模板特殊的 2 张 SSR：hrnm-3-002 (+20) 与 kllj-3-005 (+25)，含皮肤变体继承校验
  assert.equal(HifPlanner.getTrainBonus(cidolByKey['hrnm-3-002']), 20);
  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['hrnm-3-002']), {
    vo: 80,
    da: 115,
    vi: 120,
    voRate: 13.0,
    daRate: 21.5,
    viRate: 25.5,
  });
  assert.deepEqual(
    HifPlanner.getIdolRealStats({
      key: 'hrnm-3-999',
      idolCardId: 'i_card-hrnm-3-002',
      character: 'hrnm',
      isSkinVariant: true,
      stats: cidolByKey['hrnm-3-002'].stats,
    }),
    HifPlanner.getIdolRealStats(cidolByKey['hrnm-3-002'])
  );

  assert.equal(HifPlanner.getTrainBonus(cidolByKey['kllj-3-005']), 25);
  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['kllj-3-005']), {
    vo: 100,
    da: 105,
    vi: 125,
    voRate: 18.0,
    daRate: 23.0,
    viRate: 21.0,
  });

  // 3. SR / R P卡精准还原真实特训+TE 数值，不再虚高套用 SSR 基准
  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['shro-2-000']), {
    vo: 125,
    da: 120,
    vi: 90,
    voRate: 25.0,
    daRate: 18.5,
    viRate: 12.0,
  });
  assert.deepEqual(HifPlanner.getIdolRealStats(cidolByKey['shro-1-000']), {
    vo: 120,
    da: 115,
    vi: 85,
    voRate: 24.0,
    daRate: 16.5,
    viRate: 11.0,
  });

  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const rShroSsr = HifPlanner.solveBestHifDeck(cidolByKey['shro-3-000'], null, engine, supportByKey);
  const rShroR = HifPlanner.solveBestHifDeck(cidolByKey['shro-1-000'], null, engine, supportByKey);
  assert.equal(rShroSsr.ok, true);
  assert.equal(rShroR.ok, true);
  assert.ok(rShroR.result.rating.finalRating < rShroSsr.result.rating.finalRating, 'R P卡总评不应虚高等于 SSR');
});

test('回归 #12: HIF 饮料联动 4 处细节（calcItem=false 禁道具饮料、大饮料 0 瓶不假激活、三折叠 Da>=700 门槛、理性 3-0038 大饮料）', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);

  // ① calcItem === false 时：支援卡 P 道具全部不生效，不白送任何道具饮料，且 5 卡最小 BOX 仍能正常成队
  const senseDrinkBox = {
    '2-0007': 4, // 小饮料
    '3-0085': 4, // 三折叠
    '3-0030': 4, // 感性大饮料
    '3-0069': 4, // 马自立（吃饮料 B40）
    '3-0064': 4, // 黄绝好调
  };
  const rWithItem = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], senseDrinkBox, engine, supportByKey, {
    calcItem: true,
  });
  const rNoItem = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], senseDrinkBox, engine, supportByKey, {
    calcItem: false,
  });
  assert.equal(rWithItem.ok, true);
  assert.equal(rNoItem.ok, true);
  assert.ok(rWithItem.result.itemDrinksTotal > 0);
  assert.equal(rNoItem.result.miniDrinkActive, false);
  assert.equal(rNoItem.result.trifoldDrinkActive, false);
  assert.equal(rNoItem.result.bigDrinkActive, false);
  assert.equal(rNoItem.result.itemDrinksTotal, 0);
  assert.ok(rNoItem.result.rating.finalRating < rWithItem.result.rating.finalRating);

  // ② bigDrinkPerDeck <= 0（覆盖 B25 = 0）时：bigDrinkActive 必须为 false 且 bigDrinks 为 0
  const rBigZero = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], senseDrinkBox, engine, supportByKey, {
    actionOverrides: { B25: 0 },
  });
  assert.equal(rBigZero.ok, true);
  assert.equal(rBigZero.result.bigDrinkActive, false);
  assert.equal(rBigZero.result.bigDrinks, 0);

  // ③ 三折叠 (3-0085) 门槛：终局 rawDa < 700 时跳过假激活分支，保留 forceTri === false 同卡组不激活分支参选
  const amaoTriBox = {
    '3-0064': 0, // Vi 感性
    '3-0099': 0, // Vi 通用
    '3-0107': 0, // Vo 感性
    '3-0122': 0, // Vo 感性
    '3-0085': 0, // Da 三折叠（麻央三属为 Da）
  };
  const rLowDaTri = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-000'], amaoTriBox, engine, supportByKey, {
    memFlat: [0, 0, -2500],
  });
  assert.equal(rLowDaTri.ok, true);
  assert.ok(rLowDaTri.result.cards.some((c) => c.supportKey === '3-0085'), '5卡盒必含三折叠');
  const daIdx = rLowDaTri.result.slotAttrs.indexOf(2);
  assert.ok(rLowDaTri.result.rawStats[daIdx] < 700);
  assert.equal(rLowDaTri.result.trifoldDrinkActive, false, 'rawDa < 700 时不得假激活三折叠饮料');
  assert.equal(rLowDaTri.result.trifoldDrinks, 0);

  // ④ 理性对称大饮料 3-0038（会長、準備は万端です）：抓元气卡 B43 且 Vi >= 200 时提供最多 4 瓶大饮料
  const logicBigBox = {
    '3-0038': 4, // 理性黄大饮料
    '3-0069': 4, // 马自立（吃饮料 B40）
    '3-0092': 4, // Vi 理性
    '3-0105': 4, // Da 理性
    '3-0094': 4, // Da 理性
  };
  const rLogicBig4 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-002'], logicBigBox, engine, supportByKey);
  assert.equal(rLogicBig4.ok, true);
  assert.equal(rLogicBig4.result.bigDrinkActive, true);
  assert.equal(rLogicBig4.result.bigDrinks, 4);

  const rLogicBig2 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-002'], logicBigBox, engine, supportByKey, {
    actionOverrides: { B43: 2 },
  });
  assert.equal(rLogicBig2.ok, true);
  assert.equal(rLogicBig2.result.bigDrinkActive, true);
  assert.equal(rLogicBig2.result.bigDrinks, 2);
  assert.ok(rLogicBig4.result.rating.finalRating > rLogicBig2.result.rating.finalRating);

  const rLogicBig0 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-002'], logicBigBox, engine, supportByKey, {
    actionOverrides: { B43: 0 },
  });
  assert.equal(rLogicBig0.ok, true);
  assert.equal(rLogicBig0.result.bigDrinkActive, false);
  assert.equal(rLogicBig0.result.bigDrinks, 0);

  // rawVi < 200 时理性大饮料同样跳过假激活分支并保留不激活分支（shro-1-000 三属为 Vi）
  const rLogicLowVi = HifPlanner.solveBestHifDeck(cidolByKey['shro-1-000'], logicBigBox, engine, supportByKey, {
    memFlat: [0, 0, -3000],
  });
  assert.equal(rLogicLowVi.ok, true);
  const viIdx = rLogicLowVi.result.slotAttrs.indexOf(3);
  assert.ok(rLogicLowVi.result.rawStats[viIdx] < 200);
  assert.equal(rLogicLowVi.result.bigDrinkActive, false);
  assert.equal(rLogicLowVi.result.bigDrinks, 0);
});

test('14 位角色官方属性倾向表、单极/均衡审查线优先寻优与拼图渲染校验', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  const expectedProfiles = {
    hski: { tendency: 'balanced', order: [3, 2, 1], lines: [1871, 1392, 1088] },
    ttmr: { tendency: 'mono',     order: [1, 2, 3], lines: [1960, 1307, 1089] },
    fktn: { tendency: 'mono',     order: [2, 3, 1], lines: [1960, 1307, 1089] },
    atbm: { tendency: 'mono',     order: [2, 1, 3], lines: [1960, 1307, 1089] },
    amao: { tendency: 'mono',     order: [1, 3, 2], lines: [1960, 1307, 1089] },
    kllj: { tendency: 'balanced', order: [3, 2, 1], lines: [1871, 1392, 1088] },
    kcna: { tendency: 'mono',     order: [2, 3, 1], lines: [1960, 1307, 1089] },
    ssmk: { tendency: 'mono',     order: [2, 3, 1], lines: [1960, 1307, 1089] },
    shro: { tendency: 'balanced', order: [1, 2, 3], lines: [1871, 1392, 1088] },
    jsna: { tendency: 'balanced', order: [3, 1, 2], lines: [1871, 1392, 1088] },
    hmsz: { tendency: 'mono',     order: [1, 3, 2], lines: [1960, 1307, 1089] },
    hume: { tendency: 'balanced', order: [2, 1, 3], lines: [1871, 1392, 1088] },
    hrnm: { tendency: 'balanced', order: [3, 2, 1], lines: [1871, 1392, 1088] },
    hkne: { tendency: 'mono',     order: [3, 1, 2], lines: [1960, 1307, 1089] },
  };
  for (const [ch, exp] of Object.entries(expectedProfiles)) {
    const sample = { character: ch };
    assert.equal(HifPlanner.getIdolTendency(sample), exp.tendency, `${ch} 倾向应为 ${exp.tendency}`);
    assert.deepEqual(HifPlanner.getIdolAttrOrder(sample), exp.order, `${ch} 一二三属顺位错误`);
    assert.deepEqual(HifPlanner.getIdolExamLines(sample), exp.lines, `${ch} 审查线错误`);
  }

  // 1. 有村麻央 見て 配合自定义红蓝回忆与全红选拔参数：一属红必须稳过单极审查线 1960（不再误判黄为一属导致红停在 1683）
  const dec = HifParamsCodec.decodeHifParams('hp1_ZXgxPTEsZXgyPTEsZXgzPTEsbWYyPTgwLG1mMz0wLG1wMj0wLG1wMz0xMS4y');
  assert.equal(dec.ok, true);
  const rMao = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-015'], null, engine, supportByKey, dec.solveOptions);
  assert.equal(rMao.ok, true);
  assert.equal(rMao.result.tendency, 'mono');
  assert.deepEqual(rMao.result.slotAttrs, [1, 3, 2]);
  assert.deepEqual(rMao.result.examLines, [1960, 1307, 1089]);
  assert.equal(rMao.result.examPassed, true);
  assert.equal(rMao.result.examShortfall, 0);
  assert.ok(rMao.result.cappedStats[0] >= 1960, `麻央一属红应 >= 1960，实际 ${rMao.result.cappedStats[0]}`);
  assert.ok(rMao.result.cappedStats[1] >= 1307, `麻央二属黄应 >= 1307，实际 ${rMao.result.cappedStats[1]}`);
  assert.ok(rMao.result.cappedStats[2] >= 1089, `麻央三属蓝应 >= 1089，实际 ${rMao.result.cappedStats[2]}`);

  // 2. 均衡偶像（葛城莉莉娅）使用均衡审查线 [1871, 1392, 1088] 且拼图 HTML 正确展示均衡线
  const rLilja = HifPlanner.solveBestHifDeck(cidolByKey['kllj-3-018'], null, engine, supportByKey);
  assert.equal(rLilja.ok, true);
  assert.equal(rLilja.result.tendency, 'balanced');
  assert.deepEqual(rLilja.result.slotAttrs, [3, 2, 1]);
  assert.deepEqual(rLilja.result.examLines, [1871, 1392, 1088]);
  assert.equal(rLilja.result.examPassed, true);

  const htmlBalanced = Renderer.buildHifDeckHtml({
    idol: cidolByKey['kllj-3-018'],
    result: rLilja.result,
    ownerLabel: '测试制作人',
    characters: catalog.characters,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlBalanced.includes('均衡审查线 1871/1392/1088'), '拼图底栏应展示均衡审查线');
  assert.ok(htmlBalanced.includes('线 1871') && htmlBalanced.includes('线 1392') && htmlBalanced.includes('线 1088'));
  assert.ok(htmlBalanced.includes('过线 +'));

  // 3. 极端无法同时过三项审查线时平滑降级求解，且渲染精准标出未达均衡线差值
  const rUnpassable = HifPlanner.solveBestHifDeck(cidolByKey['kllj-3-018'], null, engine, supportByKey, {
    memFlat: [0, -5000, 0],
  });
  assert.equal(rUnpassable.ok, true);
  assert.equal(rUnpassable.result.examPassed, false);
  assert.ok(rUnpassable.result.examShortfall > 0);
  const htmlWarn = Renderer.buildHifDeckHtml({
    idol: cidolByKey['kllj-3-018'],
    result: rUnpassable.result,
    ownerLabel: '测试制作人',
    characters: catalog.characters,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlWarn.includes('低于均衡线 1392'), '未达均衡二属线时应标明低于均衡线 1392');
});

test('回归 #11: HifWorker 编译失败绝不静默复用旧引擎，且单任务不可克隆参数异常不影响并发队列其他任务', async () => {
  const { HifWorker } = require(path.join(PLUGIN_DIR, 'hif-worker.js'));
  const solver = new HifWorker();
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const idol = cidolByKey['hrnm-3-017'];

  try {
    // 1. 先用合法引擎预热缓存
    const warm = await solver.solve(idol, null, engine, supportByKey, {});
    assert.equal(warm.result.rating.finalRating, 35600);

    // 2. 连续两次传入同一个坏引擎对象引用：两次都必须报错，绝不因乐观缓存把第二次放行复用旧引擎
    const badEngineSameRef = { cards: [] };
    await assert.rejects(solver.solve(idol, null, badEngineSameRef, supportByKey, {}), /缺少 cards 数组或为空/);
    await assert.rejects(
      solver.solve(idol, null, badEngineSameRef, supportByKey, {}),
      /缺少 cards 数组或为空/,
      '重复传入同一坏引擎引用时绝不得静默复用旧引擎返回假结果'
    );

    // 3. 单任务同步克隆异常隔离：不可克隆的 Function 参数仅 reject 当前任务，不杀死在途与后续正常任务
    const jobBefore = solver.solve(idol, null, engine, supportByKey, {});
    const jobUncloneable = solver.solve(idol, null, engine, supportByKey, { uncloneableFn: () => {} });
    const jobAfter = solver.solve(idol, null, engine, supportByKey, {});

    const [resBefore, resBadClone, resAfter] = await Promise.allSettled([jobBefore, jobUncloneable, jobAfter]);
    assert.equal(resBefore.status, 'fulfilled', '在途前序任务不得被克隆异常杀死');
    assert.equal(resBefore.value.result.rating.finalRating, 35600);
    assert.equal(resBadClone.status, 'rejected', '含不可克隆参数的当前任务应精准失败');
    assert.equal(resAfter.status, 'fulfilled', '后续排队任务应继续在同一健康 Worker 上正常完成');
    assert.equal(resAfter.value.result.rating.finalRating, 35600);
  } finally {
    solver.close();
  }
});

test('无自定义回忆参数时算法自动在三组标准回忆(双11.2%+单80固)中联合择优，且自定义回忆严格锁定', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  assert.equal(HifPlanner.DEFAULT_AUTO_MEMORY_PRESETS.length, 3);

  // 1. 秦谷美铃 VEIL (hmsz-3-016)：自动从默认一/二属%切换到一/三属% (红+11.2%/黄+80固/蓝+11.2%)，总评显著提升
  const rVeilFixed = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    primaryMinSp: 1,
    autoMemory: false,
  });
  const rVeilAuto = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rVeilFixed.ok, true);
  assert.equal(rVeilAuto.ok, true);
  assert.equal(rVeilFixed.result.autoMemory, false);
  assert.equal(rVeilAuto.result.autoMemory, true);
  assert.deepEqual(rVeilAuto.result.memPct, [11.2, 0.0, 11.2]);
  assert.deepEqual(rVeilAuto.result.memFlat, [0, 80, 0]);
  assert.ok(
    rVeilAuto.result.rating.finalRating > rVeilFixed.result.rating.finalRating,
    `美铃 VEIL 自动回忆(${rVeilAuto.result.rating.finalRating})应严格高于固定一二属回忆(${rVeilFixed.result.rating.finalRating})`
  );

  // 2. 十王星南 小さな野望 (jsna-3-000)：放开 SP 副属性寻优后 8 次 SP蓝 副选高成长一属黄，自动选 一/三属% (黄+11.2%/红+80固/蓝+11.2%) 显著提分
  const rSenaFixed = HifPlanner.solveBestHifDeck(cidolByKey['jsna-3-000'], null, engine, supportByKey, {
    primaryMinSp: 1,
    autoMemory: false,
  });
  const rSenaAuto = HifPlanner.solveBestHifDeck(cidolByKey['jsna-3-000'], null, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rSenaFixed.ok, true);
  assert.equal(rSenaAuto.ok, true);
  assert.equal(rSenaAuto.result.autoMemory, true);
  assert.deepEqual(rSenaAuto.result.memPct, [11.2, 0.0, 11.2]);
  assert.deepEqual(rSenaAuto.result.memFlat, [0, 80, 0]);
  assert.ok(rSenaAuto.result.rating.finalRating > rSenaFixed.result.rating.finalRating);

  // 3. hp1_ 参数码仅修改非回忆项（如 ex1=1）时，不锁死回忆，仍由算法自动择优
  const defaults = HifParamsCodec.getDefaultParams();
  const examOnlyCode = HifParamsCodec.encodeHifParams({ ...defaults, ex1: 1 });
  const examOnlyDec = HifParamsCodec.decodeHifParams(examOnlyCode);
  assert.equal(examOnlyDec.ok, true);
  assert.equal(examOnlyDec.solveOptions.memPct, undefined);
  assert.equal(examOnlyDec.solveOptions.memFlat, undefined);
  const rVeilExamOnly = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    ...examOnlyDec.solveOptions,
    primaryMinSp: 1,
  });
  assert.equal(rVeilExamOnly.ok, true);
  assert.equal(rVeilExamOnly.result.autoMemory, true);
  assert.deepEqual(rVeilExamOnly.result.memPct, [11.2, 0.0, 11.2]);
  assert.deepEqual(rVeilExamOnly.result.memFlat, [0, 80, 0]);

  // 4. hp1_ 参数码修改任意回忆项（如 mp1=12）时，严格锁定用户回忆并关闭 autoMemory
  const memCustomCode = HifParamsCodec.encodeHifParams({ ...defaults, mp1: 12 });
  const memCustomDec = HifParamsCodec.decodeHifParams(memCustomCode);
  assert.equal(memCustomDec.ok, true);
  assert.deepEqual(memCustomDec.solveOptions.memPct, [12, 11.2, 0]);
  assert.deepEqual(memCustomDec.solveOptions.memFlat, [0, 0, 80]);
  assert.equal(memCustomDec.solveOptions.autoMemory, false);
  const rVeilCustomMem = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    ...memCustomDec.solveOptions,
    primaryMinSp: 1,
  });
  assert.equal(rVeilCustomMem.ok, true);
  assert.equal(rVeilCustomMem.result.autoMemory, false);
  assert.deepEqual(rVeilCustomMem.result.memPct, [12, 11.2, 0]);
  assert.deepEqual(rVeilCustomMem.result.memFlat, [0, 0, 80]);

  // 5. C4 拼图渲染清晰展示自动回忆的三色百分比/固值，以及三维面板内各自的忆%与忆固明细
  const htmlAuto = Renderer.buildHifDeckHtml({
    ownerLabel: '自动回忆测试',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: rVeilAuto.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlAuto.includes('<span class="smb-k">自动回忆</span>'));
  assert.ok(htmlAuto.includes('忆+11.2%'));
  assert.ok(htmlAuto.includes('忆+80固'));
  assert.ok(htmlAuto.includes('自动回忆 红+11.2% / 黄+80固 / 蓝+11.2%'));

  const htmlCustom = Renderer.buildHifDeckHtml({
    ownerLabel: '自定义回忆测试',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: rVeilCustomMem.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlCustom.includes('<span class="smb-k">指定回忆</span>'));
  assert.equal(htmlCustom.includes('<span class="smb-k">自动回忆</span>'), false);
  assert.ok(htmlCustom.includes('忆+12%') && htmlCustom.includes('忆+11.2%') && htmlCustom.includes('忆+80固'));
  // 自定义摘要已含回忆参数时，页脚不重复追加一遍回忆配置
  const customFooter = /<footer class="footer">([\s\S]*?)<\/footer>/.exec(htmlCustom)[1];
  assert.equal(customFooter.includes('· 指定回忆 红+12%'), false);

  // 6. 审查回归 #1：mm=1 手动锁定默认回忆 & 历史显式默认回忆 hp1_ 码不再静默切走
  const lockDefCode = HifParamsCodec.encodeHifParams({ ...defaults, mm: 1 });
  assert.ok(lockDefCode.startsWith('hp1_'));
  const lockDefDec = HifParamsCodec.decodeHifParams(lockDefCode);
  assert.equal(lockDefDec.ok, true);
  assert.equal(lockDefDec.solveOptions.autoMemory, false);
  assert.deepEqual(lockDefDec.solveOptions.memPct, [11.2, 11.2, 0]);
  assert.deepEqual(lockDefDec.solveOptions.memFlat, [0, 0, 80]);
  const rVeilLockedDef = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    ...lockDefDec.solveOptions,
    primaryMinSp: 1,
  });
  assert.equal(rVeilLockedDef.ok, true);
  assert.equal(rVeilLockedDef.result.autoMemory, false);
  assert.equal(rVeilLockedDef.result.rating.finalRating, rVeilFixed.result.rating.finalRating);

  const legacyExplicitDefMem =
    'hp1_' + Buffer.from('mp1=11.2,mp2=11.2,mp3=0,mf1=0,mf2=0,mf3=80', 'utf8').toString('base64url');
  const decLegacyDefMem = HifParamsCodec.decodeHifParams(legacyExplicitDefMem);
  assert.equal(decLegacyDefMem.ok, true);
  assert.equal(decLegacyDefMem.code, lockDefCode);
  assert.equal(decLegacyDefMem.solveOptions.autoMemory, false);

  // 7. 审查回归 #4 & #5：null 对齐自动回忆、畸形数组拒收、renderer 负数与脏值格式化
  const rNullMem = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    primaryMinSp: 1,
    memPct: null,
    memFlat: null,
    autoMemory: null,
  });
  assert.equal(rNullMem.ok, true);
  assert.equal(rNullMem.result.autoMemory, true);
  assert.equal(rNullMem.result.rating.finalRating, rVeilAuto.result.rating.finalRating);

  const rBadLen = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    memPct: [11.2, 11.2],
  });
  assert.equal(rBadLen.ok, false);
  assert.match(rBadLen.error, /长度 3/);

  const rBadNaN = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    memFlat: [0, NaN, 80],
  });
  assert.equal(rBadNaN.ok, false);

  const htmlEdge = Renderer.buildHifDeckHtml({
    ownerLabel: 'Producer_1234567890_ABCDEFGHIJKL',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: {
      ...rNullMem.result,
      memPct: [-5.5, 0.001, 11.2],
      memFlat: ['xyz', -0.001, -2500],
      autoMemory: false,
    },
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlEdge.includes('<span class="smb-k">指定回忆</span>'));
  assert.ok(htmlEdge.includes('指定回忆 红-5.5% / 黄0% / 蓝+11.2%/-2500固'));
  assert.ok(htmlEdge.includes('忆-5.5%') && htmlEdge.includes('忆0%') && htmlEdge.includes('忆+11.2%/-2500固'));
  assert.ok(htmlEdge.includes('overflow-wrap: anywhere'));

  // 8. C4 零遮挡卡槽饮料拆解规则：仅改 B39 时同样关闭默认 34 瓶拆解；默认 34 瓶时展示完整拆解
  const rCustomB39 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, {
    actionOverrides: { B39: 20 },
  });
  assert.equal(rCustomB39.ok, true);
  assert.equal(rCustomB39.result.isDefaultFlowDrinks, false);
  const htmlCustomB39 = Renderer.buildHifDeckHtml({
    ownerLabel: '改B39测试',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: rCustomB39.result,
    dataDir: PLUGIN_DIR,
  });
  assert.equal(htmlCustomB39.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), false);

  // 9. 新实装 S 卡 3-0119 导入黑话「发圈」正常展示，且无黑话卡仍回退日文名 + 卡号不重复显示
  const rFktnNew = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-018'], null, engine, supportByKey);
  assert.equal(rFktnNew.ok, true);
  assert.ok(rFktnNew.result.cards.some((c) => c.supportKey === '3-0119' && c.alias === '发圈'));
  const htmlFktnNew = Renderer.buildHifDeckHtml({
    ownerLabel: '新卡黑话测试',
    idol: cidolByKey['fktn-3-018'],
    characters,
    result: rFktnNew.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlFktnNew.includes('<span class="s-name">发圈</span>'));
  assert.ok(htmlFktnNew.includes('<div class="s-jp">いたずらチャンス♪</div>'));
  const mockNoAliasResult = {
    ...rFktnNew.result,
    cards: rFktnNew.result.cards.map((c) =>
      c.supportKey === '3-0119' ? { ...c, alias: '', rawName: 'いたずらチャンス♪' } : c
    ),
  };
  const htmlNoAlias = Renderer.buildHifDeckHtml({
    ownerLabel: '无黑话回退测试',
    idol: cidolByKey['fktn-3-018'],
    characters,
    result: mockNoAliasResult,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlNoAlias.includes('<span class="s-name">いたずらチャンス♪</span>'));
  assert.ok(htmlNoAlias.includes('<div class="s-jp">#3-0119</div>'));
});

test('理性流派默认不带小饮料(2-0007)，勾选 lmd=1(hp1_bG1kPTE) 才允许携带；感性与非凡不受影响', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  // 1. lmd 参数编解码校验
  const defaults = HifParamsCodec.getDefaultParams();
  assert.equal(defaults.lmd, 0);
  const lmdCode = HifParamsCodec.encodeHifParams({ ...defaults, lmd: 1 });
  assert.equal(lmdCode, 'hp1_bG1kPTE');
  const dec = HifParamsCodec.decodeHifParams(lmdCode);
  assert.equal(dec.ok, true);
  assert.equal(dec.summaryText, '理性带小饮料=开启');
  assert.equal(dec.solveOptions.allowLogicMiniDrink, true);
  assert.equal(
    HifParamsCodec.decodeHifParams(`hp1_${Buffer.from('lmd=2', 'utf8').toString('base64url')}`).ok,
    false
  );

  // 2. 真实 BOX 下理性流派 (fktn-3-000 / atbm-3-000)：默认不带小饮料，勾选 lmd=1 后携带小饮料并提分
  const decBox = Codec.decodeSupportBox(REAL_BOX_B64, supportByKey);
  assert.equal(decBox.ok, true);
  const fullBoxLbs = Object.fromEntries(supportCatalog.map((c) => [c.key, -1]));
  Object.assign(fullBoxLbs, decBox.map);

  for (const key of ['fktn-3-000', 'atbm-3-000']) {
    const rDef = HifPlanner.solveBestHifDeck(cidolByKey[key], fullBoxLbs, engine, supportByKey, {
      primaryMinSp: 1,
    });
    const rOptIn = HifPlanner.solveBestHifDeck(cidolByKey[key], fullBoxLbs, engine, supportByKey, {
      ...dec.solveOptions,
      primaryMinSp: 1,
    });
    assert.equal(rDef.ok, true);
    assert.equal(rOptIn.ok, true);
    assert.equal(rDef.result.miniDrinkBanned, true);
    assert.equal(rOptIn.result.miniDrinkBanned, false);
    assert.equal(rDef.result.cards.some((c) => c.isMiniDrink), false, `${key} 理性默认绝不能携带或借入小饮料`);
    assert.equal(rDef.result.miniDrinkActive, false);
    assert.equal(rOptIn.result.cards.some((c) => c.isMiniDrink), true, `${key} 勾选 lmd=1 后应允许并选用小饮料`);
    assert.equal(rOptIn.result.miniDrinkActive, true);
    assert.ok(rOptIn.result.rating.finalRating > rDef.result.rating.finalRating);
    // 仅开启 lmd=1 未改饮料数，仍保留默认 34 瓶流程拆解
    assert.equal(rOptIn.result.isDefaultFlowDrinks, true);
    const htmlOptIn = Renderer.buildHifDeckHtml({
      ownerLabel: '理性开小饮料',
      idol: cidolByKey[key],
      characters,
      result: rOptIn.result,
      dataDir: PLUGIN_DIR,
    });
    assert.ok(htmlOptIn.includes('理性带小饮料=开启'));
    assert.ok(htmlOptIn.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'));
  }

  // 3. 感性 (hrnm-3-017) 与非凡 (hmsz-3-016) 不受该设定影响，默认即可带小饮料且结果一致
  for (const key of ['hrnm-3-017', 'hmsz-3-016']) {
    const rDef = HifPlanner.solveBestHifDeck(cidolByKey[key], null, engine, supportByKey, { primaryMinSp: 1 });
    const rWithLmd = HifPlanner.solveBestHifDeck(cidolByKey[key], null, engine, supportByKey, {
      ...dec.solveOptions,
      primaryMinSp: 1,
    });
    assert.equal(rDef.ok, true);
    assert.equal(rWithLmd.ok, true);
    assert.equal(rDef.result.miniDrinkBanned, false);
    assert.equal(rDef.result.cards.some((c) => c.isMiniDrink), true, `${key} 非理性流派默认应正常带小饮料`);
    assert.equal(rDef.result.rating.finalRating, rWithLmd.result.rating.finalRating);
  }

  // 4. 边界：理性 5 卡 BOX 含 1 张小饮料时，默认排除小饮料后仅剩 4 张可用卡应快速报错；勾选 lmd=1 后可成队
  const fiveCardsWithMini = {
    '2-0007': 4, // 小饮料
    '3-0069': 4, // 马自立
    '3-0092': 4, // 理性黄
    '3-0105': 4, // 理性蓝
    '3-0094': 4, // 理性蓝
  };
  const rShort = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-000'], fiveCardsWithMini, engine, supportByKey);
  assert.equal(rShort.ok, false);
  assert.match(rShort.error, /数量不足/);
  const rOk = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-000'], fiveCardsWithMini, engine, supportByKey, {
    allowLogicMiniDrink: true,
  });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.result.cards.some((c) => c.isMiniDrink), true);
});

test('P 卡才能开花 3 花加成：全量 322 项 cidol.json 精确 potential3、特例卡 Yellow Big Bang 与网页 p3 开关校验', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  // 1. 双端 cidol.json 全量具备 potential3，且字节级完全一致
  const pluginCidolPath = path.join(PLUGIN_DIR, 'data', 'cidol.json');
  const webCidolPath = path.join(WEB_DATA_DIR, 'cidol.json');
  assert.equal(fs.readFileSync(pluginCidolPath, 'utf8'), fs.readFileSync(webCidolPath, 'utf8'));
  for (const item of cidolCatalog) {
    assert.ok(item.potential3 && typeof item.potential3 === 'object', `${item.key} 缺少 potential3`);
    assert.ok(
      Number.isFinite(item.potential3.voRate) &&
        Number.isFinite(item.potential3.daRate) &&
        Number.isFinite(item.potential3.viRate),
      `${item.key} potential3 数值非法`
    );
  }
  assert.deepEqual(HifPlanner.getIdolPotential3Bonus(cidolByKey['fktn-3-001']), { voRate: 5, daRate: 3, viRate: 0 });
  assert.deepEqual(HifPlanner.getIdolPotential3Bonus(cidolByKey['fktn-3-000']), { voRate: 0, daRate: 5, viRate: 3 });
  assert.deepEqual(HifPlanner.getIdolPotential3Bonus(cidolByKey['shro-3-000']), { voRate: 5, daRate: 5, viRate: 0 });
  assert.deepEqual(HifPlanner.getIdolPotential3Bonus(cidolByKey['jsna-3-000']), { voRate: 2, daRate: 0, viRate: 4 });
  assert.deepEqual(HifPlanner.getIdolPotential3Bonus({ character: 'hrnm' }), { voRate: 0, daRate: 3, viRate: 5 });

  // 2. p3 网页参数编解码往返
  const defaults = HifParamsCodec.getDefaultParams();
  assert.equal(defaults.p3, 0);
  const p3Code = HifParamsCodec.encodeHifParams({ ...defaults, p3: 1 });
  assert.equal(p3Code, 'hp1_cDM9MQ');
  const decP3 = HifParamsCodec.decodeHifParams(p3Code);
  assert.equal(decP3.ok, true);
  assert.equal(decP3.summaryText, 'P卡3花=开启');
  assert.equal(decP3.solveOptions.idolPotential3, true);

  // 3. 姬崎莉波 hrnm-3-017 与特例卡 Yellow Big Bang! fktn-3-001：3 花显著提分且摘要精准不重复
  const rHrnm0 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, { primaryMinSp: 1 });
  const rHrnm3 = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, {
    ...decP3.solveOptions,
    primaryMinSp: 1,
  });
  assert.equal(rHrnm0.ok, true);
  assert.equal(rHrnm3.ok, true);
  assert.equal(rHrnm0.result.idolPotential3, false);
  assert.equal(rHrnm3.result.idolPotential3, true);
  assert.ok(rHrnm3.result.rating.finalRating > rHrnm0.result.rating.finalRating);
  assert.ok(rHrnm3.result.customSummary.includes('P卡3花(黄+5%/蓝+3%)'));
  assert.equal(rHrnm3.result.customSummary.includes('P卡3花=开启'), false, '开启 p3 码时不应重复输出 P卡3花=开启');

  const rYbb0 = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-001'], null, engine, supportByKey, { primaryMinSp: 1 });
  const rYbb3 = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-001'], null, engine, supportByKey, {
    primaryMinSp: 1,
    idolPotential3: true,
  });
  assert.equal(rYbb3.ok, true);
  assert.ok(rYbb3.result.rating.finalRating > rYbb0.result.rating.finalRating);
  assert.ok(rYbb3.result.customSummary.includes('P卡3花(蓝+3%/红+5%)'), 'Yellow Big Bang 特例卡须按红+5%/蓝+3%计算');

  const htmlP3 = Renderer.buildHifDeckHtml({
    ownerLabel: '三花测试',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: rHrnm3.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlP3.includes('<span class="sb-p3-tag">3花</span>'));
  assert.ok(htmlP3.includes('P卡3花(黄+5%/蓝+3%)'));
  assert.ok(htmlP3.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'));
});

test('全图鉴 10 张产饮料 S 卡道具联动：土豆雷/大狗叫/化妆谷/三色老师触发、面板门槛、次数上限与 C4 渲染校验', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  assert.equal(HifPlanner.DRINK_ITEM_SPECS.length, 10);
  const specKeys = HifPlanner.DRINK_ITEM_SPECS.map((s) => s.supportKey).sort();
  assert.deepEqual(specKeys, [
    '2-0007',
    '2-0038',
    '2-0039',
    '2-0040',
    '2-0062',
    '2-0067',
    '3-0030',
    '3-0038',
    '3-0082',
    '3-0085',
  ]);

  // 1. 非凡 3-0082 土豆雷：秦谷美铃 VEIL 全满破自动携带 蓝饮料+16 与 土豆雷+2，总 S 卡饮料 18 瓶，且 C4 拼图两张均亮眉条
  const rVeilDef = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rVeilDef.ok, true);
  assert.equal(rVeilDef.result.itemDrinksTotal, 18);
  assert.deepEqual(rVeilDef.result.drinkBreakdown, [
    { supportKey: '2-0007', drinks: 16 },
    { supportKey: '3-0082', drinks: 2 },
  ]);
  const tudouCard = rVeilDef.result.cards.find((c) => c.supportKey === '3-0082');
  assert.ok(tudouCard && tudouCard.drinkBonus === 2);
  const miniCard = rVeilDef.result.cards.find((c) => c.supportKey === '2-0007');
  assert.ok(miniCard && miniCard.drinkBonus === 16);

  const htmlVeil = Renderer.buildHifDeckHtml({
    ownerLabel: '土豆雷联动验收',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: rVeilDef.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlVeil.includes('<span class="s-drink">饮料+16</span>'));
  assert.ok(htmlVeil.includes('<span class="s-drink">饮料+2</span>'));
  assert.ok(htmlVeil.includes('流程 33 + S卡 <span class="hi">18</span> = 51瓶'));
  assert.ok(htmlVeil.includes('流程：支给5+商店20+毛球娃包6+本战2'));
  assert.ok(htmlVeil.includes('蓝饮料+16 · 土豆雷+2'));

  // 1b. 非凡 3-0082 土豆雷面板门槛：rawDa < 700 时绝不假激活 +2 瓶
  const tudouLowDaBox = {
    '3-0082': 0, // 非凡蓝土豆雷
    '3-0062': 0, // 非凡蓝台灯（吃 B40）
    '3-0066': 0, // 通用红楼梯
    '3-0099': 0, // 通用黄本番前昼
    '3-0102': 0, // 通用红
  };
  const rTudouLowDa = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], tudouLowDaBox, engine, supportByKey, {
    memFlat: [0, 0, -3500],
  });
  assert.equal(rTudouLowDa.ok, true);
  assert.ok(rTudouLowDa.result.cards.some((c) => c.supportKey === '3-0082'));
  const hmszDaIdx = rTudouLowDa.result.slotAttrs.indexOf(2);
  assert.ok(rTudouLowDa.result.rawStats[hmszDaIdx] < 700);
  assert.equal(rTudouLowDa.result.drinkBreakdown.some((d) => d.supportKey === '3-0082'), false);
  assert.equal(rTudouLowDa.result.cards.find((c) => c.supportKey === '3-0082').drinkBonus, 0);

  // 2. 非凡 2-0067 大狗叫：抓温存 B26 控瓶数 (min(B26, 2))，B26=0 归零，且 rawDa < 700 不激活
  const dogBox = {
    '2-0067': 4, // 非凡蓝大狗叫
    '3-0062': 4, // 台灯（吃 B40）
    '3-0069': 4, // 马自立（吃 B40）
    '3-0066': 4, // 红楼梯
    '3-0099': 4, // 黄本番前昼
  };
  const rDog2 = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], dogBox, engine, supportByKey, {
    actionOverrides: { B26: 10 },
  });
  const rDog1 = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], dogBox, engine, supportByKey, {
    actionOverrides: { B26: 1 },
  });
  const rDog0 = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], dogBox, engine, supportByKey, {
    actionOverrides: { B26: 0 },
  });
  assert.equal(rDog2.ok && rDog1.ok && rDog0.ok, true);
  assert.equal(rDog2.result.cards.find((c) => c.supportKey === '2-0067').drinkBonus, 2);
  assert.equal(rDog1.result.cards.find((c) => c.supportKey === '2-0067').drinkBonus, 1);
  assert.equal(rDog0.result.cards.find((c) => c.supportKey === '2-0067').drinkBonus, 0);
  assert.ok(rDog2.result.rating.finalRating > rDog0.result.rating.finalRating);

  const rDogLowDa = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], dogBox, engine, supportByKey, {
    memFlat: [0, 0, -4500],
  });
  assert.equal(rDogLowDa.ok, true);
  assert.ok(rDogLowDa.result.rawStats[hmszDaIdx] < 700);
  assert.equal(rDogLowDa.result.cards.find((c) => c.supportKey === '2-0067').drinkBonus, 0);

  // 3. 感性 2-0062 化妆谷：抓好调 B25 控瓶数 (min(B25, 2))，B25=0 归零，且 rawDa < 700 不激活
  const makeBox = {
    '2-0062': 4, // 感性蓝化妆谷
    '3-0069': 4, // 马自立（吃 B40）
    '3-0064': 4, // 黄绝好调（吃 B40）
    '3-0107': 4, // 感性红
    '3-0099': 4, // 通用黄
  };
  const rMake2 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-000'], makeBox, engine, supportByKey, {
    actionOverrides: { B25: 5 },
  });
  const rMake1 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-000'], makeBox, engine, supportByKey, {
    actionOverrides: { B25: 1 },
  });
  const rMake0 = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-000'], makeBox, engine, supportByKey, {
    actionOverrides: { B25: 0 },
  });
  assert.equal(rMake2.ok && rMake1.ok && rMake0.ok, true);
  assert.equal(rMake2.result.cards.find((c) => c.supportKey === '2-0062').drinkBonus, 2);
  assert.equal(rMake1.result.cards.find((c) => c.supportKey === '2-0062').drinkBonus, 1);
  assert.equal(rMake0.result.cards.find((c) => c.supportKey === '2-0062').drinkBonus, 0);
  assert.ok(rMake2.result.rating.finalRating > rMake0.result.rating.finalRating);

  const rMakeLowDa = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-000'], makeBox, engine, supportByKey, {
    memFlat: [0, 0, -4500],
  });
  assert.equal(rMakeLowDa.ok, true);
  assert.ok(rMakeLowDa.result.rawStats[rMakeLowDa.result.slotAttrs.indexOf(2)] < 700);
  assert.equal(rMakeLowDa.result.cards.find((c) => c.supportKey === '2-0062').drinkBonus, 0);

  // 4. 三色老师卡（2-0038 蓝老师 / 2-0039 黄老师 / 2-0040 红老师）：无面板门槛，严格按 min(对应色 SP, 2) 瓶联动
  // 4a. 2-0038 蓝老师（理性默认禁小饮料，正好由蓝老师产 +2 瓶喂给马自立）
  const blueTeacherBox = {
    '2-0038': 4, // 蓝老师
    '3-0069': 4, // 马自立（吃 B40）
    '3-0119': 4, // 理性蓝
    '3-0092': 4, // 理性黄
    '3-0099': 4, // 通用黄
  };
  const rBlueT = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-018'], blueTeacherBox, engine, supportByKey);
  const rBlueTNoItem = HifPlanner.solveBestHifDeck(cidolByKey['fktn-3-018'], blueTeacherBox, engine, supportByKey, {
    calcItem: false,
  });
  assert.equal(rBlueT.ok && rBlueTNoItem.ok, true);
  assert.equal(rBlueT.result.cards.find((c) => c.supportKey === '2-0038').drinkBonus, 2);
  assert.equal(rBlueTNoItem.result.itemDrinksTotal, 0);
  assert.deepEqual(rBlueTNoItem.result.drinkBreakdown, []);
  assert.ok(rBlueT.result.rating.finalRating > rBlueTNoItem.result.rating.finalRating);

  // 4b. 2-0039 黄老师（感性莉波一属黄，黄 SP >= 2 时产 2 瓶喂给黄绝好调 + 马自立）
  const yellowTeacherBox = {
    '2-0039': 4, // 黄老师
    '3-0064': 4, // 黄绝好调（吃 B40）
    '3-0069': 4, // 马自立（吃 B40）
    '3-0099': 4, // 通用黄
    '3-0107': 4, // 感性红
  };
  const rYellowT = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], yellowTeacherBox, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rYellowT.ok, true);
  const viSlotHrnm = rYellowT.result.slotAttrs.indexOf(3);
  const viSpHrnm = rYellowT.result.spSeq.filter((s) => s === viSlotHrnm + 1).length;
  assert.equal(
    rYellowT.result.cards.find((c) => c.supportKey === '2-0039').drinkBonus,
    Math.min(viSpHrnm, 2)
  );

  // 4c. 2-0040 红老师（感性麻央一属红，红 SP >= 2 时产 2 瓶喂给马自立 + 黄绝好调）
  const redTeacherBox = {
    '2-0040': 4, // 红老师
    '3-0069': 4, // 马自立（吃 B40）
    '3-0064': 4, // 黄绝好调（吃 B40）
    '3-0107': 4, // 感性红
    '3-0122': 4, // 感性红
  };
  const rRedT = HifPlanner.solveBestHifDeck(cidolByKey['amao-3-000'], redTeacherBox, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rRedT.ok, true);
  const voSlotAmao = rRedT.result.slotAttrs.indexOf(1);
  const voSpAmao = rRedT.result.spSeq.filter((s) => s === voSlotAmao + 1).length;
  assert.equal(
    rRedT.result.cards.find((c) => c.supportKey === '2-0040').drinkBonus,
    Math.min(voSpAmao, 2)
  );
  assert.ok(rRedT.result.cards.find((c) => c.supportKey === '2-0040').drinkBonus > 0);
});

test('方案 B：非凡上阵红楼梯(3-0066)自动切 5日相谈 / B39=20 / B40=33，未上阵保留 5日外出 / 34 瓶，且兼容借红楼梯与 hp1_ 覆盖', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  // 1. 非凡全满破（hmsz-3-016）：上阵红楼梯 3-0066 -> 自动切 5日相谈 / B39=20 / B40=33 / 拆解 支给5+商店20+毛球娃包6+本战2
  const rVeil = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rVeil.ok, true);
  assert.equal(rVeil.result.redStairsRouteActive, true);
  assert.ok(rVeil.result.cards.some((c) => c.supportKey === '3-0066'));
  assert.equal(rVeil.result.actLabel, '4相谈/5支给/0外出/0特指');
  assert.equal(rVeil.result.actCounts.consult, 4);
  assert.equal(rVeil.result.actCounts.supply, 5);
  assert.equal(rVeil.result.actCounts.outing, 0);
  assert.ok(rVeil.result.actCounts.pathExample.includes('5日相谈'));
  assert.equal(rVeil.result.baseDrinks, 33);
  assert.equal(rVeil.result.isDefaultFlowDrinks, true);
  assert.equal(rVeil.result.flowDrinkDetail, '支给5+商店20+毛球娃包6+本战2');
  const rsCard = rVeil.result.cards.find((c) => c.supportKey === '3-0066');
  // 4破红楼梯：65 + 40 + 11*6(删卡) + 11*20(B39=20) + 17*5(支给5) = 476（比 B39=16 的 432 多 +44）
  assert.equal(rsCard.flat, 476);

  const htmlVeil = Renderer.buildHifDeckHtml({
    ownerLabel: '红楼梯路线验收',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: rVeil.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlVeil.includes('data-day="5日" data-kind="free" data-label="相谈"'), '26 日日历 5 日应自动切为相谈');
  assert.equal(htmlVeil.includes('class="c26-cell is-free is-outing'), false, '5 日改相谈后不应出现青框外出格子');
  assert.ok(htmlVeil.includes('4相谈 · 5支给'));
  assert.ok(htmlVeil.includes('流程：支给5+商店20+毛球娃包6+本战2'));
  assert.ok(htmlVeil.includes('data-pouch-kind="furball"'), '非凡红楼梯路线应展示鲜花毛球娃包');
  assert.ok(htmlVeil.includes('鲜花毛球娃包'));
  const veilPouchMatch = /class="pouch-thumb"><img src="(data:image\/webp;base64,[^"]+)"/.exec(htmlVeil);
  assert.ok(veilPouchMatch, '鲜花毛球娃包应内嵌高清 WebP data URI');

  // 2. 非凡 BOX 不含红楼梯，但借满破红楼梯更优 -> 自动借红楼梯并切 5日相谈 / B39=20 / B40=33
  const borrowRedStairsBox = {
    '3-0099': 4, // 黄本番前昼
    '3-0069': 4, // 蓝马自立
    '3-0062': 4, // 蓝台灯
    '3-0082': 4, // 蓝土豆雷
    '2-0007': 4, // 蓝饮料
  };
  const rBorrowRs = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], borrowRedStairsBox, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rBorrowRs.ok, true);
  assert.equal(rBorrowRs.result.redStairsRouteActive, true);
  const borrowedRs = rBorrowRs.result.cards.find((c) => c.supportKey === '3-0066');
  assert.ok(borrowedRs && borrowedRs.borrowed === true, '缺少红楼梯但其余 5 卡齐备时应自动借红楼梯并走 5 日相谈路线');
  assert.equal(rBorrowRs.result.baseDrinks, 33);
  assert.equal(rBorrowRs.result.actCounts.outing, 0);
  assert.equal(rBorrowRs.result.rating.finalRating, rVeil.result.rating.finalRating);

  // 3. 非凡未持有红楼梯且缺蓝卡（让借蓝卡更优） -> 落回普通路线 5日外出 / B39=16 / B40=34，且严格保持 redStairsRouteActive 与上阵一致
  const noRedStairsBox = {
    '3-0084': 4, // 非凡红卡（独奏会）
    '3-0099': 4, // 通用黄本番前昼
    '3-0069': 4, // 通用蓝马自立
    '3-0082': 4, // 非凡蓝土豆雷
    '3-0102': 4, // 非凡黄（热热吹吹）
  };
  const rNoRs = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], noRedStairsBox, engine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rNoRs.ok, true);
  const hasRsInNoRs = rNoRs.result.cards.some((c) => c.supportKey === '3-0066');
  assert.equal(rNoRs.result.redStairsRouteActive, hasRsInNoRs);
  if (!hasRsInNoRs) {
    assert.equal(rNoRs.result.actLabel, '3相谈/5支给/1外出/0特指');
    assert.equal(rNoRs.result.baseDrinks, 34);
    assert.equal(rNoRs.result.isDefaultFlowDrinks, true);
    assert.equal(rNoRs.result.flowDrinkDetail, '商店16+支给5+外出1+机器人娃包10瓶+本战2');
  }

  // 构造明确不上阵红楼梯的纯无红楼梯小卡池，强验证路线 1 的 5日外出 / 34 瓶 / 常规拆解
  const nonRsOnlyCards = engine.cards.filter((c) => c.supportKey !== '3-0066');
  const noRsEngine = HifPlanner.buildHifEngineFromData({ cards: nonRsOnlyCards }, 'no-red-stairs');
  const rPureNoRs = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, noRsEngine, supportByKey, {
    primaryMinSp: 1,
  });
  assert.equal(rPureNoRs.ok, true);
  assert.equal(rPureNoRs.result.redStairsRouteActive, false);
  assert.equal(rPureNoRs.result.actLabel, '3相谈/5支给/1外出/0特指');
  assert.equal(rPureNoRs.result.baseDrinks, 34);
  assert.equal(rPureNoRs.result.isDefaultFlowDrinks, true);
  assert.equal(rPureNoRs.result.flowDrinkDetail, '商店16+支给5+外出1+机器人娃包10瓶+本战2');
  assert.ok(rVeil.result.rating.finalRating > rPureNoRs.result.rating.finalRating);

  // 4. hp1_ 仅改非饮料参数（如 p3=1 开 3 花）时，baseDrinksExplicit === false，非凡带红楼梯仍自动用 33 瓶与新拆解
  const decP3 = HifParamsCodec.decodeHifParams('hp1_cDM9MQ');
  assert.equal(decP3.ok, true);
  assert.equal(decP3.solveOptions.baseDrinksExplicit, false);
  const rVeilP3 = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    ...decP3.solveOptions,
    primaryMinSp: 1,
  });
  assert.equal(rVeilP3.ok, true);
  assert.equal(rVeilP3.result.redStairsRouteActive, true);
  assert.equal(rVeilP3.result.baseDrinks, 33);
  assert.equal(rVeilP3.result.isDefaultFlowDrinks, true);
  assert.equal(rVeilP3.result.flowDrinkDetail, '支给5+商店20+毛球娃包6+本战2');

  // 5. hp1_ 手动覆盖 B39 或 B40 时，严格采用手填值并隐藏默认拆解文案
  const defaults = HifParamsCodec.getDefaultParams();
  const decCustomDrinks = HifParamsCodec.decodeHifParams(
    HifParamsCodec.encodeHifParams({ ...defaults, B39: 18, B40: 28 })
  );
  assert.equal(decCustomDrinks.ok, true);
  assert.equal(decCustomDrinks.solveOptions.baseDrinksExplicit, true);
  const rVeilCustom = HifPlanner.solveBestHifDeck(cidolByKey['hmsz-3-016'], null, engine, supportByKey, {
    ...decCustomDrinks.solveOptions,
    primaryMinSp: 1,
  });
  assert.equal(rVeilCustom.ok, true);
  assert.equal(rVeilCustom.result.baseDrinks, 28);
  assert.equal(rVeilCustom.result.isDefaultFlowDrinks, false);
  assert.equal(rVeilCustom.result.flowDrinkDetail, '');
  const htmlCustom = Renderer.buildHifDeckHtml({
    ownerLabel: '手改饮料测试',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: rVeilCustom.result,
    dataDir: PLUGIN_DIR,
  });
  assert.equal(htmlCustom.includes('支给5+商店20+毛球娃包6+本战2'), false);
  assert.equal(htmlCustom.includes('商店16+支给5+外出1+机器人娃包10瓶+本战2'), false);

  // 6. 感性与理性流派完全不受影响，且分流派对应展示各自包体颜色的鲜花机器人娃包图标
  const pouchUrisByPlan = new Map();
  for (const key of ['hrnm-3-017', 'fktn-3-018']) {
    const rOther = HifPlanner.solveBestHifDeck(cidolByKey[key], null, engine, supportByKey, { primaryMinSp: 1 });
    assert.equal(rOther.ok, true);
    assert.equal(rOther.result.redStairsRouteActive, false);
    assert.equal(rOther.result.actLabel, '3相谈/5支给/1外出/0特指');
    assert.equal(rOther.result.baseDrinks, 34);
    assert.equal(rOther.result.flowDrinkDetail, '商店16+支给5+外出1+机器人娃包10瓶+本战2');
    const htmlOther = Renderer.buildHifDeckHtml({
      ownerLabel: '娃包流派验收',
      idol: cidolByKey[key],
      characters,
      result: rOther.result,
      dataDir: PLUGIN_DIR,
    });
    assert.ok(htmlOther.includes('data-pouch-kind="robot"'));
    assert.ok(htmlOther.includes('鲜花机器人娃包'));
    const m = /class="pouch-thumb"><img src="(data:image\/webp;base64,[^"]+)"/.exec(htmlOther);
    assert.ok(m, `${key} 应内嵌高清鲜花机器人娃包图标`);
    pouchUrisByPlan.set(cidolByKey[key].plan, m[1]);
  }
  const htmlPureNoRs = Renderer.buildHifDeckHtml({
    ownerLabel: '非凡无红楼梯娃包验收',
    idol: cidolByKey['hmsz-3-016'],
    characters,
    result: rPureNoRs.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlPureNoRs.includes('data-pouch-kind="robot"'));
  assert.ok(htmlPureNoRs.includes('鲜花机器人娃包'));
  const mAnomRobot = /class="pouch-thumb"><img src="(data:image\/webp;base64,[^"]+)"/.exec(htmlPureNoRs);
  assert.ok(mAnomRobot);
  pouchUrisByPlan.set('Anomaly', mAnomRobot[1]);
  assert.equal(new Set(pouchUrisByPlan.values()).size, 3, '感性橙/理性银/非凡紫三流派娃包图标应互不相同');
  assert.notEqual(mAnomRobot[1], veilPouchMatch[1], '非凡机器人娃包与非凡毛球娃包图标应区分');
});

test('SP 副属性动态寻优与 C4 26 日行动日历主副双色标注', () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const Renderer = require(path.join(PLUGIN_DIR, 'renderer.js'));

  const cases = [
    { key: 'hmsz-3-016', expRating: 35518, expMain: [3, 3, 3, 3, 3, 3, 3, 3], expSub: [1, 1, 1, 1, 1, 1, 1, 1], mainAttr: 2, subAttr: 1, subCn: '红' },
    { key: 'jsna-3-000', expRating: 35564, expMain: [3, 3, 3, 3, 3, 3, 3, 3], expSub: [1, 1, 1, 1, 1, 1, 1, 1], mainAttr: 2, subAttr: 3, subCn: '黄' },
    { key: 'fktn-3-018', expRating: 35230, expMain: [3, 3, 3, 3, 3, 3, 3, 3], expSub: [1, 1, 1, 1, 1, 1, 1, 1], mainAttr: 1, subAttr: 2, subCn: '蓝' },
  ];

  for (const tc of cases) {
    const r = HifPlanner.solveBestHifDeck(cidolByKey[tc.key], null, engine, supportByKey, { primaryMinSp: 1 });
    assert.equal(r.ok, true);
    assert.equal(r.result.rating.finalRating, tc.expRating, `${tc.key} 总评应为 ${tc.expRating}`);
    assert.deepEqual(r.result.spSeq, tc.expMain);
    assert.deepEqual(r.result.spSubSeq, tc.expSub);
    for (let i = 0; i < 8; i += 1) {
      assert.ok([1, 2, 3].includes(r.result.spSubSeq[i]));
      assert.notEqual(r.result.spSubSeq[i], r.result.spSeq[i], 'SP 副属性不得与主属性同色');
    }
    const html = Renderer.buildHifDeckHtml({
      ownerLabel: 'SP副属性验收',
      idol: cidolByKey[tc.key],
      characters,
      result: r.result,
      dataDir: PLUGIN_DIR,
    });
    assert.ok(html.includes('SP训练(底标=副属)'));
    const reAttr = new RegExp(`data-sp-attr="${tc.mainAttr}" data-sp-sub-attr="${tc.subAttr}"`, 'g');
    assert.equal((html.match(reAttr) || []).length, 8, `${tc.key} 8 个 SP 格均应标明主副双色`);
    assert.equal((html.match(new RegExp(`>副\\+${tc.subCn}<\\/em>`, 'g')) || []).length, 8);
    assert.equal((html.match(/class="c26-sp-star" src="data:image\/webp;base64,/g) || []).length, 8, `${tc.key} 8 个 SP 格均应内嵌炫彩 SP 星徽`);
    assert.equal((html.match(/class="c26-ico exam-ico" src="data:image\/webp;base64,/g) || []).length, 3, `${tc.key} 3 次选拔均应内嵌 HIF 选拔徽记`);
  }

  // 混色 SP（姬崎莉波：7 蓝+黄 + 1 黄+蓝）与无 spSubSeq 历史结果兼容回退
  const rHrnm = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey, { primaryMinSp: 1 });
  assert.equal(rHrnm.ok, true);
  const htmlHrnm = Renderer.buildHifDeckHtml({
    ownerLabel: '混色SP副属性',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: rHrnm.result,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlHrnm.includes('alt="SP蓝"') && htmlHrnm.includes('>副+黄</em>'));
  assert.ok(htmlHrnm.includes('alt="SP黄"') && htmlHrnm.includes('>副+蓝</em>'));
  assert.ok(htmlHrnm.includes('data-day="5日" data-kind="free" data-label="外出"'));
  assert.ok(htmlHrnm.includes('alt="外出"') && htmlHrnm.includes('alt="支给"') && htmlHrnm.includes('alt="相谈"'));
  assert.equal((htmlHrnm.match(/class="c26-ico(?:\s+sp-main(?:\s+has-star)?|\s+exam-ico)?" src="data:image\/webp;base64,/g) || []).length, 26, '全部 26 个日历格均应内嵌官方 WebP 实机图标');

  // 自定义自由日含「特别指导 / 休息」时同样能正常归一化渲染对应官方图标
  const customFreeRes = {
    ...rHrnm.result,
    actCounts: {
      ...rHrnm.result.actCounts,
      pathExample: '1日支给/5日特别指导/8日休息/12日相谈/14日支给/16日支给/19日相谈/本战3日支给/本战6日相谈',
    },
  };
  const htmlCustomFree = Renderer.buildHifDeckHtml({
    ownerLabel: '特指休息测试',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: customFreeRes,
    dataDir: PLUGIN_DIR,
  });
  assert.ok(htmlCustomFree.includes('is-custom" data-day="5日" data-kind="free" data-label="特指"'));
  assert.ok(htmlCustomFree.includes('is-refresh" data-day="8日" data-kind="free" data-label="休息"'));
  assert.ok(htmlCustomFree.includes('alt="特指"') && htmlCustomFree.includes('alt="休息"'));

  // 异常主副属性输入防御：同色或非法值必须归一化且保持主副异色，不发生属性注入
  const badSubRes = {
    ...rHrnm.result,
    spSeq: [2, 2, 2, 2, 2, 2, 2, 2],
    spSubSeq: [2, 99, 'bad"x', 2, 2, 2, 2, 2],
  };
  const htmlBadSub = Renderer.buildHifDeckHtml({
    ownerLabel: '异常属性防御',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: badSubRes,
    dataDir: PLUGIN_DIR,
  });
  assert.equal(htmlBadSub.includes('bad"x'), false, '非法属性值不得直接拼入 DOM 属性');
  assert.equal(htmlBadSub.includes('data-sp-attr="2" data-sp-sub-attr="2"'), false, 'SP 副属性不得回退成与主属性同色');

  const legacyNoSub = { ...rHrnm.result };
  delete legacyNoSub.spSubSeq;
  const htmlFallback = Renderer.buildHifDeckHtml({
    ownerLabel: '旧结果回退',
    idol: cidolByKey['hrnm-3-017'],
    characters,
    result: legacyNoSub,
    dataDir: PLUGIN_DIR,
  });
  assert.equal((htmlFallback.match(/class="c26-sp-sub"/g) || []).length, 8);
});

test('审计回归：借卡截断不误切强力SP、显式 mm=0 自动择优、Worker 异步拒绝与负倍率拦截', async () => {
  const engine = HifPlanner.loadHifEngine(PLUGIN_DIR);
  const HifParamsCodec = require(path.join(PLUGIN_DIR, 'hif-params-codec.js'));

  // 1. P0-1：理性黄一属持 2 张黄 SP + 3 张蓝非 SP，primaryMinSp=3 必须借最强黄 SP(2-0031) 而非截断降级或假无解
  const klljLogic = cidolByKey['kllj-3-000'];
  const sparseLogicBox = {
    '3-0112': 4,
    '3-0007': 4,
    '3-0029': 4,
    '3-0036': 4,
    '3-0057': 4,
  };
  const rWithItem = HifPlanner.solveBestHifDeck(klljLogic, sparseLogicBox, engine, supportByKey, {
    primaryMinSp: 3,
    calcItem: true,
  });
  assert.equal(rWithItem.ok, true);
  assert.ok(rWithItem.result.effectiveTotal >= 6208, `应借最强未持有黄 SP 3-0110 达 >=6208，实得 ${rWithItem.result.effectiveTotal}`);
  assert.ok(rWithItem.result.cards.some((c) => c.supportKey === '3-0110' && c.borrowed === true));

  const rNoItem = HifPlanner.solveBestHifDeck(klljLogic, sparseLogicBox, engine, supportByKey, {
    primaryMinSp: 3,
    calcItem: false,
  });
  assert.equal(rNoItem.ok, true, 'calcItem=false 不得因截断产生假无解');

  // 2. P1-3：显式 mm=0,mp1=15 解码保持自动择优；normalizeValue 拒绝数组和十六进制串
  const explicitAutoCode = `hp1_${Buffer.from('mm=0,mp1=15').toString('base64url')}`;
  const decAuto = HifParamsCodec.decodeHifParams(explicitAutoCode);
  assert.equal(decAuto.ok, true);
  assert.equal(decAuto.solveOptions.autoMemory, undefined, '显式 mm=0 不应锁定手动回忆');
  assert.equal(HifParamsCodec.normalizeValue(HifParamsCodec.PARAM_SPECS.B40, []).ok, false);
  assert.equal(HifParamsCodec.normalizeValue(HifParamsCodec.PARAM_SPECS.B40, '0x10').ok, false);
  assert.equal(HifParamsCodec.normalizeValue(HifParamsCodec.PARAM_SPECS.B40, '1e1').ok, false);

  // 3. P1-10：memPct < -100 破坏剪枝单调性必须拒绝；常规负偏移（如 -5%）仍允许
  const rBadPct = HifPlanner.solveBestHifDeck(klljLogic, null, engine, supportByKey, {
    memPct: [-120, 0, 0],
    memFlat: [0, 0, 80],
  });
  assert.equal(rBadPct.ok, false);

  // 4. P1-6：HifWorker 关闭后 solve() 返回 rejected Promise 而非同步抛出
  const { HifWorker } = require(path.join(PLUGIN_DIR, 'hif-worker.js'));
  const w = new HifWorker();
  w.close();
  let syncThrew = false;
  let promise;
  try {
    promise = w.solve(klljLogic, null, engine, supportByKey, { primaryMinSp: 1 });
  } catch (_) {
    syncThrew = true;
  }
  assert.equal(syncThrew, false, 'solve() 不得在 Promise 之外同步抛错');
  await assert.rejects(promise, /disposed/);
});
