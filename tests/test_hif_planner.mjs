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

  // 0. 校验新默认参数（相谈买饮料 B39=16、基础饮料 B40=30）默认求解生效
  const rDefault = HifPlanner.solveBestHifDeck(cidolByKey['hrnm-3-017'], null, engine, supportByKey);
  assert.equal(rDefault.ok, true);
  assert.equal(rDefault.result.rating.finalRating, 35488);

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
  assert.equal(rBigDefault.result.itemDrinksTotal, 20);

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

  // 1. 全默认编码为空字符串，且默认三属回忆固值为 80 (4×20)，B39 为 16，B40 为 30，B41/B46 为 0
  const defaults = HifParamsCodec.getDefaultParams();
  assert.equal(defaults.mf3, 80);
  assert.equal(defaults.B39, 16);
  assert.equal(defaults.B40, 30);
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
  const rBorrowNoSpBias = HifPlanner.solveBestHifDeck(
    cidolByKey['hrnm-3-017'],
    synthOwnedBox,
    synthEngine,
    supportByKey,
    { primaryMinSp: 1 }
  );
  assert.equal(rBorrowNoSpBias.ok, false, '借卡不应优先刻意去借排在综合分前列的低分 SP 卡');
  assert.match(rBorrowNoSpBias.error, /主练属性至少 1 张 SP 卡/);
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
  assert.equal(rVeil.result.rating.finalRating, 35422);
  assert.equal(rVeil.result.ratio, '1 / 1 / 4');
  assert.deepEqual(rVeil.result.spSeq, [3, 3, 3, 3, 3, 3, 3, 3]);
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
    assert.equal(result.result.rating.finalRating, 35488);
    assert.ok(ticks >= 2);
    assert.equal((await second).ok, false);
    const broken = solver.solve(idol, null, { cards: [] }, {}, {});
    const queued = solver.solve(idol, null, engine, supportByKey, {});
    const [brokenRes, queuedRes] = await Promise.allSettled([broken, queued]);
    assert.equal(brokenRes.status, 'rejected', '坏卡表任务应精准失败');
    assert.equal(queuedRes.status, 'fulfilled', '单任务异常隔离，不得误杀队列中的后续正常任务');
    assert.equal(queuedRes.value.result.rating.finalRating, 35488);
    const recovered = await solver.solve(idol, null, engine, supportByKey, {});
    assert.equal(recovered.result.rating.finalRating, 35488);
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
  // 旧参数码恰好包含与当前默认值相同的 B39=16,B40=30，应平滑解码为默认配置
  const sameAsDefaultCode = 'hp1_' + Buffer.from('B39=16,B40=30').toString('base64url');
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
  assert.deepEqual(HifPlanner.idolAttrOrder(HifPlanner.getIdolRealStats(cidolByKey['kllj-3-018'])), [2, 3, 1]);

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
