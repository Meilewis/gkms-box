import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import * as Core from '../web/public/arena/core.bundle.js';
import {
  formatRuntimeCardName,
  formatStageShort,
  formatStageTitle,
  showArenaToast,
} from '../web/public/arena/arena-i18n.js';
import {
  MANUAL_STANDARD_MAX_HAND,
  computeStaminaSummary,
  getManualSetHandLimit,
  resolveStaminaMemories,
} from '../web/public/arena/arena-modals.js';
import {
  sanitizeCustomStage,
  sanitizeDeckEntry,
  sanitizeLoadout,
} from '../web/public/arena/arena-results.js';
import {
  buildExampleLoadoutsForStage,
  buildSimulatorShareUrl,
  formatDrinkPlanNote,
  isValidCustomStageObj,
  parseSimulatorUrlParams,
  resolveSnapshotContestStage,
  syncEnterPercentsForStage,
} from '../web/public/arena/arena.js';
import {
  LOCAL_VERIFIED_S58_STAGES,
  S58_ANCHOR_MAX_ID,
  injectVerifiedStagePatches,
} from '../scripts/build_arena_bundle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARENA_DIR = path.resolve(__dirname, '..', 'web', 'public', 'arena');

test('#4 体力计算器：副回忆无第 2 张固有卡时自动继承同角色 P 偶像并算出双回忆合计体力', () => {
  const allPIdols = Core.PIdols.getAll();
  const s58Stage3 = Core.Stages.getById(223);
  const { loadout } = buildExampleLoadoutsForStage(s58Stage3, Core);

  const idolCfg = new Core.IdolConfig(loadout);
  const rawSlots = loadout.skillCardIdGroups.slice(0, 2).map((ids, idx) => ({
    index: idx,
    multiplier: idx ? 0.2 : 1,
    pIdolId: idolCfg.inferPIdolId(idx ? [] : loadout.pItemIds, ids),
    hasCards: ids.some(Boolean),
  }));

  // 确认默认示例编成符合 95% 真实配卡：主回忆有固有卡/道具，副回忆全为通用卡（原始推断 pIdolId 为 null）
  assert.ok(rawSlots[0].pIdolId, '主回忆应能识别出 P 偶像');
  assert.equal(rawSlots[1].pIdolId, null, '副回忆仅含通用技能卡时原始 inferPIdolId 应为 null');
  assert.equal(rawSlots[1].hasCards, true);

  const resolved = resolveStaminaMemories(
    rawSlots,
    allPIdols,
    s58Stage3.plan,
    Core.getAvailableTrueEndScenarios
  );
  assert.equal(resolved.lockedIdol, true);
  assert.equal(resolved.memories.length, 2);
  assert.ok(resolved.memories[1].pIdol, '副回忆必须自动匹配到有效的同角色 P 偶像');
  assert.equal(
    resolved.memories[1].pIdol.idolId,
    resolved.memories[0].pIdol.idolId,
    '副回忆自动继承的 P 偶像必须与主回忆属于同一角色'
  );
  assert.equal(resolved.memories[1].autoAssigned, true);

  const summary = computeStaminaSummary(resolved.memories, Core);
  assert.equal(summary.contribs.length, 2);
  assert.ok(summary.contribs.every((v) => Number.isInteger(v) && v > 0));
  assert.ok(Number.isInteger(summary.total) && summary.total > summary.contribs[0], '双回忆合计体力不得为 null 且应包含副回忆 20% 贡献');

  // 切换副回忆为同角色的 R 卡并下调特训阶段时，合计体力应动态变化且保持合法整数
  const sameIdolRCard = allPIdols.find(
    (p) => p.idolId === resolved.idolId && p.rarity === 'R'
  );
  if (sameIdolRCard) {
    resolved.memories[1].pIdol = sameIdolRCard;
    resolved.memories[1].pIdolId = sameIdolRCard.id;
    resolved.memories[1].settings.trainingRank = 0;
    resolved.memories[1].settings.awakeningRank = 0;
    resolved.memories[1].settings.senseiLevels = [0, 0];
    const updatedSummary = computeStaminaSummary(resolved.memories, Core);
    assert.ok(Number.isInteger(updatedSummary.total) && updatedSummary.total < summary.total);
  }
});

test('#4 体力计算器：主副回忆均未放专属道具/固有卡时仍提供默认候选角色，不陷入死胡同', () => {
  const allPIdols = Core.PIdols.getAll();
  const emptySlots = [
    { index: 0, multiplier: 1, pIdolId: null, hasCards: false },
    { index: 1, multiplier: 0.2, pIdolId: null, hasCards: true },
  ];
  const resolved = resolveStaminaMemories(
    emptySlots,
    allPIdols,
    'sense',
    Core.getAvailableTrueEndScenarios
  );
  assert.equal(resolved.lockedIdol, false);
  assert.ok(resolved.idolId > 0);
  assert.ok(resolved.memories[0].pIdol);
  assert.ok(resolved.memories[1].pIdol);
  assert.equal(resolved.memories[0].pIdol.idolId, resolved.memories[1].pIdol.idolId);

  const summary = computeStaminaSummary(resolved.memories, Core);
  assert.ok(Number.isInteger(summary.total) && summary.total > 40);

  // 即使玩家手动选择了上游尚未录入静态体力表的最新 SSR PIdol（如 id: 170），也应按同角色/同档模板兜底算出合法合计体力
  const latestUnindexedPIdol = allPIdols.find((p) => !p.preview && !Core.getMemoryStaminaBreakdown({ pIdol: p }));
  if (latestUnindexedPIdol) {
    const resNew = resolveStaminaMemories(
      [
        { index: 0, multiplier: 1, pIdolId: latestUnindexedPIdol.id, hasCards: true },
        { index: 1, multiplier: 0.2, pIdolId: null, hasCards: true },
      ],
      allPIdols,
      latestUnindexedPIdol.plan,
      Core.getAvailableTrueEndScenarios,
      Core.getMemoryStaminaBreakdown
    );
    const sumNew = computeStaminaSummary(resNew.memories, Core);
    assert.ok(Number.isInteger(sumNew.total) && sumNew.total > 40, '新实装未录体力表 P 偶像不得导致合计体力变 null');
    assert.equal(sumNew.breakdowns[0]?.estimated, true);
  }
});

test('#5 自定义舞台存档清洗：完整保留 firstTurns/type/season/linkTurnCounts/effects，且旧残缺存档可无损复活跑分', async () => {
  const parsedEffects = Core.deserializeEffectSequence('at:cardUsed { score+=15; limit:3 }');
  const fullCustomStage = {
    id: 'custom',
    type: 'event',
    plan: 'sense',
    season: 58,
    turnCounts: { vocal: 3, dance: 4, visual: 5 },
    firstTurns: { vocal: 0.1, dance: 0.7, visual: 0.2 },
    criteria: { vocal: 0.25, dance: 0.4, visual: 0.35 },
    linkTurnCounts: [],
    effects: parsedEffects,
  };

  const savedEntry = sanitizeDeckEntry(
    {
      id: 'sv-custom-full',
      name: '自定义活动测试',
      plan: 'sense',
      loadout: {
        stageId: 'custom',
        enterPercents: true,
        customStage: fullCustomStage,
        supportBonus: 0.1,
        params: [2400, 2700, 2000, 55],
        pItemIds: [0, 0, 0, 0],
        skillCardIdGroups: [[2, 4, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
        customizationGroups: [[{}, {}, {}, {}, {}, {}], [{}, {}, {}, {}, {}, {}]],
      },
    },
    'sv',
    { deserializeEffectSequence: Core.deserializeEffectSequence }
  );

  assert.ok(savedEntry);
  const cs = savedEntry.loadout.customStage;
  assert.equal(cs.id, 'custom');
  assert.equal(cs.type, 'event');
  assert.equal(cs.plan, 'sense');
  assert.equal(cs.season, 58);
  assert.deepEqual(cs.turnCounts, { vocal: 3, dance: 4, visual: 5 });
  assert.deepEqual(cs.firstTurns, { vocal: 0.1, dance: 0.7, visual: 0.2 });
  assert.deepEqual(cs.criteria, { vocal: 0.25, dance: 0.4, visual: 0.35 });
  assert.ok(Array.isArray(cs.effects) && cs.effects.length === 1);

  // 模拟旧版本地存储里被洗丢 firstTurns、type、season 的残缺记录，验证自动补齐并可直接在真实 StageEngine 中跑分不崩溃
  const legacyBrokenLoadout = sanitizeLoadout(
    {
      stageId: 'custom',
      enterPercents: false,
      customStage: {
        plan: 'logic',
        turnCounts: { vocal: 2, dance: 6, visual: 4 },
        criteria: { vocal: 0.2, dance: 0.5, visual: 0.3 },
        firstTurn: 'Da', // 旧版错误单数字段
        stageEffects: 'at:cardUsed { score+=10; limit:2 }', // 字符串效果与别名字段兼容
      },
      params: [2000, 2700, 1500, 50],
      supportBonus: 0.1,
      pItemIds: [0, 0, 0, 0],
      skillCardIdGroups: [[2, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
    },
    { deserializeEffectSequence: Core.deserializeEffectSequence }
  );

  assert.ok(legacyBrokenLoadout);
  assert.ok(isValidCustomStageObj(legacyBrokenLoadout.customStage));
  assert.equal(legacyBrokenLoadout.customStage.id, 'custom');
  assert.equal(legacyBrokenLoadout.customStage.type, 'contest');
  assert.equal(legacyBrokenLoadout.customStage.season, 58);
  assert.deepEqual(legacyBrokenLoadout.customStage.firstTurns, { vocal: 0, dance: 1, visual: 0 });
  assert.ok(Array.isArray(legacyBrokenLoadout.customStage.effects) && legacyBrokenLoadout.customStage.effects.length === 1);

  // 连旧单数 firstTurn 都没有的极端旧存档，也应按 turnCounts 比例自动补齐非零 firstTurns 并成功跑完引擎模拟
  const legacyNoFirstTurnCs = sanitizeCustomStage({
    turnCounts: { vocal: 0, dance: 4, visual: 4 },
    criteria: { vocal: 0.1, dance: 0.45, visual: 0.45 },
  });
  assert.equal(legacyNoFirstTurnCs.firstTurns.vocal, 0);
  assert.ok(legacyNoFirstTurnCs.firstTurns.dance > 0 && legacyNoFirstTurnCs.firstTurns.visual > 0);

  const stageForEngine = Core.getStage('custom', legacyBrokenLoadout.customStage);
  const idolStageCfg = new Core.IdolStageConfig(
    new Core.IdolConfig(legacyBrokenLoadout),
    new Core.StageConfig(stageForEngine),
    legacyBrokenLoadout.enterPercents
  );
  const engine = new Core.StageEngine(idolStageCfg, null);
  const strategy = new Core.STRATEGIES.HeuristicStrategy(engine);
  engine.strategy = strategy;
  Core.resetRand(56003);
  const played = await new Core.StagePlayer(engine, strategy).play();
  assert.ok(Number.isFinite(played.score) && played.score > 0, '修复后的旧自定义舞台记录应能正常跑分不崩溃');
});

test('#5 自定义舞台 URL 复制与解析闭环：绝不抛 TypeError，且支持单阶段与 Link 三阶段自定义舞台往返还原', () => {
  const customContest = {
    id: 'custom',
    type: 'contest',
    plan: 'anomaly',
    season: 58,
    turnCounts: { vocal: 2, dance: 6, visual: 4 },
    firstTurns: { vocal: 0, dance: 1, visual: 0 },
    criteria: { vocal: 0.2, dance: 0.45, visual: 0.35 },
    linkTurnCounts: [],
    effects: Core.deserializeEffectSequence('at:cardUsed { score+=20; limit:2 }'),
  };
  const baseEx = buildExampleLoadoutsForStage(customContest, Core).loadout;
  baseEx.customizationGroups[0][1] = { '1': 1 };

  const shareRes = buildSimulatorShareUrl({
    loadout: baseEx,
    linkLoadouts: [],
    origin: 'https://box.example',
    pathname: '/arena/',
    previewStage: null,
    defaultStageId: 223,
    Core,
  });
  assert.equal(shareRes.reason, null);
  assert.ok(shareRes.url && shareRes.url.startsWith('https://box.example/arena/?'));

  const parsedUrl = new URL(shareRes.url);
  assert.equal(parsedUrl.searchParams.get('stage'), 'custom');
  assert.ok(parsedUrl.searchParams.get('custom_stage'));

  const restored = parseSimulatorUrlParams(parsedUrl.searchParams, { defaultStageId: 223, Core });
  assert.equal(restored?.kind, 'single');
  assert.equal(restored.loadout.stageId, 'custom');
  assert.equal(restored.loadout.customStage.plan, 'anomaly');
  assert.deepEqual(restored.loadout.customStage.turnCounts, { vocal: 2, dance: 6, visual: 4 });
  assert.deepEqual(restored.loadout.customStage.firstTurns, { vocal: 0, dance: 1, visual: 0 });
  assert.equal(restored.loadout.customStage.effects.length, 1);
  assert.deepEqual(restored.loadout.skillCardIdGroups, baseEx.skillCardIdGroups);

  // 自定义 Link 三阶段舞台 URL 往返测试
  const customLink = {
    id: 'custom',
    type: 'linkContest',
    plan: 'sense',
    season: 58,
    turnCounts: { vocal: 4, dance: 4, visual: 4 },
    firstTurns: { vocal: 0.34, dance: 0.33, visual: 0.33 },
    criteria: { vocal: 0.4, dance: 0.3, visual: 0.3 },
    linkTurnCounts: [4, 4, 4],
    effects: [],
  };
  const linkEx = buildExampleLoadoutsForStage(customLink, Core);
  const linkUrlRes = buildSimulatorShareUrl({
    loadout: linkEx.loadout,
    linkLoadouts: linkEx.linkLoadouts,
    origin: 'https://box.example',
    pathname: '/arena/',
    defaultStageId: 223,
    Core,
  });
  assert.ok(linkUrlRes.url);
  const restoredLink = parseSimulatorUrlParams(new URL(linkUrlRes.url).searchParams, { defaultStageId: 223, Core });
  assert.equal(restoredLink?.kind, 'link');
  assert.equal(restoredLink.linkLoadouts.length, 3);
  assert.deepEqual(restoredLink.linkLoadouts[0].customStage.linkTurnCounts, [4, 4, 4]);

  // 预览舞台与 getSimulatorUrl 返回 null 时的防御（绝不抛 TypeError）
  const previewRes = buildSimulatorShareUrl({
    loadout: baseEx,
    previewStage: { id: 'pv-1', preview: true },
    Core,
  });
  assert.equal(previewRes.url, null);
  assert.match(previewRes.reason, /预览舞台/);

  const nullCoreRes = buildSimulatorShareUrl({
    loadout: { ...baseEx, stageId: 999999 },
    Core: { ...Core, getSimulatorUrl: () => null },
  });
  assert.equal(nullCoreRes.url, null);
  assert.ok(nullCoreRes.reason);
});

test('#6 舞台切换 enterPercents 双向复位：非 contest 为 true，切回标准竞技场自动恢复 false', () => {
  const s58Contest = Core.Stages.getById(223);
  const eventStage = Core.Stages.getAll().find((s) => s.type === 'event');
  const linkStage = Core.Stages.getAll().find((s) => s.type === 'linkContest');
  const examStage = Core.getProduceExamStage(Core.ProduceExams.getAll()[0].id);

  let enterPercents = syncEnterPercentsForStage(s58Contest);
  assert.equal(enterPercents, false, '标准竞技场初始应为 # 属性数值模式');

  enterPercents = syncEnterPercentsForStage(eventStage);
  assert.equal(enterPercents, true, '切换到活动舞台应进入 % 直接倍率模式');

  enterPercents = syncEnterPercentsForStage(s58Contest);
  assert.equal(enterPercents, false, '从活动舞台切回 S58 标准竞技场必须自动复位为 # 属性数值模式');

  enterPercents = syncEnterPercentsForStage(linkStage);
  assert.equal(enterPercents, true);
  enterPercents = syncEnterPercentsForStage(examStage);
  assert.equal(enterPercents, true);
  enterPercents = syncEnterPercentsForStage(s58Contest);
  assert.equal(enterPercents, false, '从 Link / 培育考试切回 S58 标准竞技场必须自动复位为 false');
});

test('#20-① 构建脚本 S58 舞台注入：锚点固定 ID 221/222/223、冲突断言与上游原生收录自动跳过', () => {
  const baseUpstream = [
    { id: 219, type: 'contest', season: 57, stage: 2, name: 'S57-2' },
    { id: S58_ANCHOR_MAX_ID, type: 'contest', season: 57, stage: 3, name: 'S57-3' },
  ];

  // 1. 上游停在锚点 220 且无 S58 -> 注入固定 221/222/223
  const patched = injectVerifiedStagePatches(baseUpstream);
  assert.equal(patched.injected, true);
  assert.equal(patched.records.length, baseUpstream.length + LOCAL_VERIFIED_S58_STAGES.length);
  assert.deepEqual(
    patched.records.slice(-3).map((r) => [r.id, r.season, r.stage]),
    [[221, 58, 1], [222, 58, 2], [223, 58, 3]]
  );

  // 2. 上游未来原生收录 season === 58（即使 ID 不同，如 225/226/227）-> 自动跳过补丁不重复注入
  const upstreamWithNativeS58 = [
    ...baseUpstream,
    { id: 224, type: 'event', season: 12, stage: 'A', name: 'Event' },
    { id: 225, type: 'contest', season: 58, stage: 1, name: 'Native S58-1' },
    { id: 226, type: 'contest', season: 58, stage: 2, name: 'Native S58-2' },
    { id: 227, type: 'contest', season: 58, stage: 3, name: 'Native S58-3' },
  ];
  const skipped = injectVerifiedStagePatches(upstreamWithNativeS58);
  assert.equal(skipped.injected, false);
  assert.equal(skipped.reason, 'upstream_has_s58');
  assert.equal(skipped.records.length, upstreamWithNativeS58.length);

  // 3. 固定 ID 221 被上游非 S58 舞台占用 -> 抛冲突错误
  assert.throws(
    () => injectVerifiedStagePatches([
      ...baseUpstream,
      { id: 221, type: 'event', season: 12, stage: 'A', name: 'Conflict Event' },
    ]),
    /冲突/
  );

  // 4. 上游最大 ID 已偏离预期锚点 220 且尚未合入 S58 -> 抛锚点偏移错误
  assert.throws(
    () => injectVerifiedStagePatches([
      ...baseUpstream,
      { id: 224, type: 'linkContest', season: 3, stage: 'A', name: 'New Link' },
    ]),
    /锚点/
  );
});

test('#20-① 短码导入舞台匹配：核对 (season, stage)、ID 错位自动回退、未收录新赛季保护及标题格式化', () => {
  const mockStages = [
    { id: 220, type: 'contest', season: 57, stage: 3, plan: 'anomaly' },
    // 模拟上游更新后 221 变成了活动舞台，真正的 S58-1 移到了 225
    { id: 221, type: 'event', season: 10, stage: 'A', plan: 'sense', name: '某活动舞台' },
    { id: 225, type: 'contest', season: 58, stage: 1, plan: 'sense' },
    { id: 226, type: 'contest', season: 58, stage: 2, plan: 'logic' },
  ];

  // 1. stageId 与 (season, stage) 完全一致 -> 按 ID 直接命中
  const exact = resolveSnapshotContestStage(
    { stage: { season: 58, stage: 2 }, loadout: { stageId: 226 } },
    mockStages
  );
  assert.equal(exact.matchedBy, 'id');
  assert.equal(exact.matchedStage?.id, 226);

  // 2. stageId=221 指向了错误的活动舞台，自动按 (contest, 58, 1) 回退命中 id=225
  const fallbackByMeta = resolveSnapshotContestStage(
    { stage: { season: 58, stage: 1 }, loadout: { stageId: 221 } },
    mockStages
  );
  assert.equal(fallbackByMeta.matchedBy, 'season_stage');
  assert.equal(fallbackByMeta.matchedStage?.id, 225);

  // 3. 本地尚未收录的全新第 99 赛季 -> 不乱塞旧默认舞台，且 formatStageTitle 精确格式化
  const unknownSeason = resolveSnapshotContestStage(
    { stage: { season: 99, stage: 3 }, loadout: { stageId: 999 } },
    mockStages
  );
  assert.equal(unknownSeason.matchedStage, null);
  assert.equal(unknownSeason.missingSeason, true);
  assert.equal(formatStageTitle(unknownSeason.fallbackStageObj), '第 99 赛季 · 第 3 舞台');
  assert.equal(formatStageTitle({ season: 99, stage: 3 }), '第 99 赛季 · 第 3 舞台');
  assert.equal(formatStageShort({ season: 99, stage: 3 }), 'S99-3');
  assert.equal(formatStageTitle({ id: 'custom', type: 'event' }), '自定义 · 活动');
});

test('#21-③ 示例编成：感性 / 理性 / 非凡 / 自由 / Link 三阶段舞台全流派零冲突适配', () => {
  const senseStage = Core.Stages.getAll().find((s) => s.type === 'contest' && s.plan === 'sense');
  const logicStage = Core.Stages.getAll().find((s) => s.type === 'contest' && s.plan === 'logic');
  const anomalyStage = Core.Stages.getAll().find((s) => s.type === 'contest' && s.plan === 'anomaly');
  const linkStage = Core.Stages.getAll().find((s) => s.type === 'linkContest');

  for (const st of [senseStage, logicStage, anomalyStage]) {
    assert.ok(st);
    const { loadout, linkLoadouts } = buildExampleLoadoutsForStage(st, Core);
    assert.equal(linkLoadouts, null);
    assert.equal(loadout.enterPercents, false);

    const cfg = new Core.IdolStageConfig(
      new Core.IdolConfig(loadout),
      new Core.StageConfig(st),
      loadout.enterPercents
    );
    assert.ok(cfg.idol.pIdolId, `${st.plan} 示例编成必须包含可识别的角色固有卡/道具`);
    assert.equal(cfg.idol.plan, st.plan);

    const indications = Core.getIndications(cfg, loadout);
    const itemWarns = indications.pItemIndications.filter((x) => x && Object.values(x).some(Boolean));
    const cardWarns = indications.skillCardIndicationGroups.flat().filter((x) => x && Object.values(x).some(Boolean));
    assert.equal(itemWarns.length, 0, `${st.plan} 示例 P 道具不应有任何流派或角色冲突`);
    assert.equal(cardWarns.length, 0, `${st.plan} 示例技能卡不应有任何流派、角色或重复唯一卡冲突`);
  }

  // Link 三阶段舞台初始化验证
  assert.ok(linkStage);
  const linkBuilt = buildExampleLoadoutsForStage(linkStage, Core);
  const expectedPhases = linkStage.linkTurnCounts?.length || 3;
  assert.equal(linkBuilt.linkLoadouts?.length, expectedPhases);

  const phaseIdolIds = [];
  for (const phaseLd of linkBuilt.linkLoadouts) {
    assert.equal(phaseLd.enterPercents, true);
    const cfg = new Core.IdolStageConfig(
      new Core.IdolConfig(phaseLd),
      new Core.StageConfig(linkStage),
      true
    );
    assert.ok(cfg.idol.idolId > 0);
    phaseIdolIds.push(cfg.idol.idolId);
    const ind = Core.getIndications(cfg, phaseLd);
    assert.equal(ind.pItemIndications.filter((x) => x && Object.values(x).some(Boolean)).length, 0);
    assert.equal(ind.skillCardIndicationGroups.flat().filter((x) => x && Object.values(x).some(Boolean)).length, 0);
  }
  assert.equal(new Set(phaseIdolIds).size, expectedPhases, 'Link 各阶段示例应分配不同偶像');
});

test('#21-② & ④ Top Layer Toast、手动推演手牌上限 0..5、局内强化 + 标记、培育饮料文案与状态清理校验', () => {
  // 1. HTML + CSS Top Layer Popover Toast 结构校验 + 运行时 showPopover 调用测试
  const html = fs.readFileSync(path.join(ARENA_DIR, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ARENA_DIR, 'arena.css'), 'utf8');
  assert.match(html, /id="arenaToast"[^>]*popover="manual"/);
  assert.match(css, /\.arena-toast\s*\{[\s\S]*?inset:\s*auto;[\s\S]*?margin:\s*0;/);

  const calls = [];
  const fakeToast = {
    textContent: '',
    hidden: true,
    offsetWidth: 100,
    classList: {
      set: new Set(),
      add(...cls) { cls.forEach((c) => this.set.add(c)); },
      remove(...cls) { cls.forEach((c) => this.set.delete(c)); },
    },
    hidePopover() { calls.push('hidePopover'); },
    showPopover() { calls.push('showPopover'); },
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: (id) => (id === 'arenaToast' ? fakeToast : null),
  };
  try {
    showArenaToast('弹窗上方可见提示', { tone: 'warn', duration: 900 });
    assert.equal(fakeToast.hidden, false);
    assert.equal(fakeToast.textContent, '弹窗上方可见提示');
    assert.ok(fakeToast.classList.set.has('is-warn'));
    assert.ok(fakeToast.classList.set.has('is-open'));
    assert.deepEqual(calls, ['hidePopover', 'showPopover'], '应先 hidePopover 再 showPopover 以跃升至打开的 <dialog> 顶层');
  } finally {
    globalThis.document = prevDoc;
  }

  // 2. 手动推演「设为游戏中手牌」上限固定为标准 5 张（0..5，且不超过卡组总可用牌数）
  const S = Core.S;
  const stateWith2InHand = {
    [S.handCards]: [0, 1],
    [S.deckCards]: [2, 3, 4, 5, 6],
    [S.discardedCards]: [7, 8],
  };
  assert.equal(MANUAL_STANDARD_MAX_HAND, 5);
  assert.equal(getManualSetHandLimit(stateWith2InHand, S), 5, '当前手牌仅剩 2 张时仍应允许选择最多 5 张');

  const tinyDeckState = {
    [S.handCards]: [0],
    [S.deckCards]: [1],
    [S.discardedCards]: [2],
  };
  assert.equal(getManualSetHandLimit(tinyDeckState, S), 3, '总可用牌不足 5 张时上限收敛为总可用牌数');

  // 3. 局内强化技能卡名称 `+` 与 `++` 标记
  const baseUnupgraded = Core.SkillCards.getAll().find((c) => !c.upgraded && !c.name.endsWith('+'));
  const baseUpgraded = Core.SkillCards.getAll().find((c) => c.upgraded && c.name.endsWith('+'));
  assert.ok(baseUnupgraded && baseUpgraded);

  assert.equal(
    formatRuntimeCardName({ id: baseUnupgraded.id, upgradedInStage: true }, Core.SkillCards),
    `${baseUnupgraded.name}+`,
    '局内强化的未带 + 技能卡应补上 +'
  );
  assert.equal(
    formatRuntimeCardName({ id: baseUpgraded.id, level: 2 }, Core.SkillCards),
    `${baseUpgraded.name}+`,
    '局内强化至 level=2 的 + 技能卡应正确显示 ++'
  );

  // 4. 培育/考试舞台饮料回合提示文案：全手动不误报“自动规划”
  const validDrinkId = Core.PDrinks.getAll()[0].id;
  const manualDrinksNote = formatDrinkPlanNote(
    { pDrinkIds: [validDrinkId, validDrinkId, 0], pDrinkTurns: [3, 8, 0] },
    [3, 8],
    Core.PDrinks
  );
  assert.equal(manualDrinksNote, '（按预设回合饮用饮料：第3回合 / 第8回合）');
  assert.ok(!manualDrinksNote.includes('自动规划'));

  const autoDrinksNote = formatDrinkPlanNote(
    { pDrinkIds: [validDrinkId, validDrinkId, 0], pDrinkTurns: [0, 0, 0] },
    [2, 9],
    Core.PDrinks
  );
  assert.equal(autoDrinksNote, '（自动规划饮料回合：第2回合 / 第9回合）');

  const mixedDrinksNote = formatDrinkPlanNote(
    { pDrinkIds: [validDrinkId, validDrinkId, 0], pDrinkTurns: [4, 0, 0] },
    [4, 10],
    Core.PDrinks
  );
  assert.equal(mixedDrinksNote, '（饮料饮用回合：第4回合[预设] / 第10回合[自动]）');

  // 5. 手动推演横幅去重与切回自动模拟状态清理静态守卫
  const arenaJsSrc = fs.readFileSync(path.join(ARENA_DIR, 'arena.js'), 'utf8');
  assert.match(arenaJsSrc, /clearManualResumeBanners\(\)/);
  assert.match(arenaJsSrc, /manual-resume-banner/);
  assert.match(arenaJsSrc, /abortManualPlay\(\{\s*resetPanel:\s*true\s*\}\)/);
});
