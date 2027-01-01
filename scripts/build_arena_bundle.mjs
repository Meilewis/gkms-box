#!/usr/bin/env node
/**
 * 从 gakumas-tools 上游源码构建浏览器端共享核心包 core.bundle.js、
 * Web Worker engine.bundle.js，以及 catalog.json / meta.json。
 *
 * 用法：
 *   node scripts/build_arena_bundle.mjs <gakumas-tools-repo-dir>
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ARENA_DIR = path.join(ROOT, 'web', 'public', 'arena');

export const S58_ANCHOR_MAX_ID = 220;
export const LOCAL_VERIFIED_S58_STAGES = Object.freeze([
  Object.freeze({
    id: 221,
    name: 'シーズン58 ステージ1',
    season: 58,
    stage: 1,
    plan: 'sense',
    criteria: '0.35,0.45,0.2',
    turnCounts: '4,6,2',
    firstTurns: '0,1,0',
    effects: 'at:cardUsed { if:cardSourceType==pIdol { setConcentrationBuff(0.5,3) }; limit:4 }',
  }),
  Object.freeze({
    id: 222,
    name: 'シーズン58 ステージ2',
    season: 58,
    stage: 2,
    plan: 'logic',
    criteria: '0.2,0.45,0.35',
    turnCounts: '2,4,2',
    firstTurns: '0,1,0',
    effects: 'at:cardUsed { if:cardSourceType==pIdol & motivation>=12 { motivation+=7 }; limit:4 }',
  }),
  Object.freeze({
    id: 223,
    name: 'シーズン58 ステージ3',
    season: 58,
    stage: 3,
    plan: 'anomaly',
    criteria: '0.2,0.45,0.35',
    turnCounts: '2,6,4',
    firstTurns: '0,1,0',
    effects:
      'at:stanceChanged { if:isFullPower & fullPowerTimes>=2 { setScoreBuff(0.8,2); nullifyGenkiTurns+=1; target:effect(fullPowerCharge) { g.score+=20 }; limit:4 } }',
  }),
]);

/**
 * 向解析后的 stages.csv 记录安全注入第 58 赛季手工补丁舞台：
 * - 若上游已原生收录 season === 58 的竞技场舞台，则自动跳过补丁不重复注入；
 * - 显式固定 ID 为 221/222/223，并严格校验上游最大 ID 锚点（220）及无 ID 冲突。
 */
export function injectVerifiedStagePatches(rawRecords, { expectedAnchorMaxId = S58_ANCHOR_MAX_ID } = {}) {
  const records = Array.isArray(rawRecords) ? rawRecords.map((r) => ({ ...r })) : [];
  const hasNativeS58 = records.some((r) => r.type === 'contest' && Number(r.season) === 58);
  if (hasNativeS58) {
    return { records, injected: false, reason: 'upstream_has_s58' };
  }

  const existingIds = new Set(records.map((r) => Number(r.id)).filter((n) => Number.isFinite(n) && n > 0));
  const maxUpstreamId = existingIds.size ? Math.max(...existingIds) : 0;

  for (const st of LOCAL_VERIFIED_S58_STAGES) {
    if (existingIds.has(st.id)) {
      const conflict = records.find((r) => Number(r.id) === st.id);
      throw new Error(
        `S58 补丁舞台固定 ID ${st.id} 与上游已有记录冲突（type=${conflict?.type}, name=${conflict?.name}），请核对上游 stages.csv 与 stage-environments.js`
      );
    }
  }

  if (expectedAnchorMaxId != null && maxUpstreamId !== expectedAnchorMaxId) {
    throw new Error(
      `上游 stages.csv 最大 ID 已变更为 ${maxUpstreamId}（预期 S58 补丁前置锚点为 ${expectedAnchorMaxId}），但尚未收录 S58；请人工核对新舞台 ID 后再更新补丁`
    );
  }

  for (const st of LOCAL_VERIFIED_S58_STAGES) {
    records.push({
      id: st.id,
      name: st.name,
      type: 'contest',
      preview: false,
      season: st.season,
      stage: st.stage,
      round: null,
      plan: st.plan,
      criteria: st.criteria,
      turnCounts: st.turnCounts,
      firstTurns: st.firstTurns,
      effects: st.effects,
      linkTurnCounts: null,
    });
  }

  return { records, injected: true, reason: 'injected_s58' };
}

// 加载或通过临时目录安装 esbuild（仅构建期使用，不污染仓库）
async function loadEsbuild() {
  const candidates = [
    path.join(os.tmpdir(), 'gkms-esbuild-tool', 'node_modules', 'esbuild'),
    path.join(ROOT, 'node_modules', 'esbuild'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      const req = createRequire(path.join(dir, 'package.json'));
      return req(dir);
    }
  }
  const toolDir = path.join(os.tmpdir(), 'gkms-esbuild-tool');
  fs.mkdirSync(toolDir, { recursive: true });
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  console.log('正在临时目录安装 esbuild（仅用于打包）…');
  execFileSync(npmCmd, ['install', '--no-save', '--prefix', toolDir, 'esbuild@0.25.1'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const req = createRequire(path.join(toolDir, 'node_modules', 'esbuild', 'package.json'));
  return req(path.join(toolDir, 'node_modules', 'esbuild'));
}

function getUpstreamRevision(dir) {
  for (const commitFile of [
    path.join(dir, 'upstream-commit.txt'),
    path.join(dir, '..', 'upstream-commit.txt'),
  ]) {
    if (fs.existsSync(commitFile)) {
      const sha = fs.readFileSync(commitFile, 'utf8').trim();
      if (/^[a-f0-9]{7,40}$/i.test(sha)) return sha.slice(0, 7).toLowerCase();
    }
  }
  try {
    const gitBin = process.platform === 'win32' && fs.existsSync('C:\\Program Files\\Git\\cmd\\git.exe')
      ? 'C:\\Program Files\\Git\\cmd\\git.exe'
      : 'git';
    return execFileSync(gitBin, ['-C', dir, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    const meta = JSON.parse(fs.readFileSync(path.join(ARENA_DIR, 'meta.json'), 'utf8'));
    return meta.revision || 'f157c85';
  }
}

export async function buildArenaBundle(upstreamDirArg) {
  const upstreamDir = upstreamDirArg ? path.resolve(upstreamDirArg) : '';
  if (!upstreamDir || !fs.existsSync(path.join(upstreamDir, 'packages', 'gakumas-data'))) {
    console.error('用法: node scripts/build_arena_bundle.mjs <gakumas-tools-dir>');
    process.exit(1);
  }

  const { parseCsvRecords } = await import(
    pathToFileURL(path.join(upstreamDir, 'packages', 'gakumas-data', 'utils', 'csv.js')).href
  );

  const revision = getUpstreamRevision(upstreamDir);
  const esbuild = await loadEsbuild();

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gkms-arena-build-'));
  try {
  const entryPath = path.join(workDir, 'core-entry.js');
  const entrySource = `
export * from 'gakumas-data';
export * from 'gakumas-engine';
export * from 'gakumas-loadout';
export {
  createSimulation,
  simulate,
  scorePDrinkOptions,
} from '@/simulator/index.js';
export {
  bucketScores,
  getMedianScore,
  formatRun,
  mergeResults,
  accumulateCardUsage,
  accumulateScoreStats,
  createGraphAverage,
  mergeGraphDatas,
  getIndications,
  structureLogs,
  cardStatId,
} from '@/utils/simulator.js';
export { findOptimalParams } from '@/utils/paramOptimizer.js';
export { suggestPlays, DEFAULT_PLAYOUTS } from '@/utils/playSuggestions.js';
export {
  COST_RANGES,
  COST_RANGES_BY_RANK,
  calculateContestPower,
  calculateContestPowerBreakdown,
  calculateSkillCardCost,
} from '@/utils/contestPower.js';
export {
  getMemoryParamContribution,
  getLoadoutStaminaContributions,
} from '@/utils/stamina.js';
export { synchronizeLinkLoadouts } from '@/utils/linkLoadouts.js';
export { combineTurn, combineTotal, runVariantUses, sumTurnMeta } from '@/components/SimulatorStats/helpers.js';
export const REVISION = ${JSON.stringify(revision)};
`;
  fs.writeFileSync(entryPath, entrySource, 'utf8');

  const packagesDir = path.join(upstreamDir, 'packages');
  const appDir = path.join(upstreamDir, 'gakumas-tools');

  const resolvePlugin = {
    name: 'gakumas-resolve-and-csv',
    setup(build) {
      build.onResolve({ filter: /^gakumas-(data|engine|loadout)(\/.*)?$/ }, (args) => {
        const [, pkg, subpath] = args.path.match(/^gakumas-(data|engine|loadout)(\/.*)?$/);
        const base = path.join(packagesDir, 'gakumas-' + pkg);
        let target = subpath ? path.join(base, subpath) : path.join(base, 'index.js');
        if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
          target = path.join(target, 'index.js');
        } else if (!fs.existsSync(target) && fs.existsSync(target + '.js')) {
          target += '.js';
        }
        return { path: target };
      });
      build.onResolve({ filter: /^@\// }, (args) => {
        let target = path.join(appDir, args.path.slice(2));
        if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
          target = path.join(target, 'index.js');
        } else if (!fs.existsSync(target) && fs.existsSync(target + '.js')) {
          target += '.js';
        }
        return { path: target };
      });
      build.onLoad({ filter: /\.csv$/ }, (args) => {
        const raw = fs.readFileSync(args.path, 'utf8');
        let records = parseCsvRecords(raw);
        if (path.basename(args.path) === 'stages.csv') {
          records = injectVerifiedStagePatches(records).records;
        }
        return { contents: 'export default ' + JSON.stringify(records) + ';', loader: 'js' };
      });
    },
  };

  const coreOut = path.join(ARENA_DIR, 'core.bundle.js');
  await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    target: ['es2022'],
    minify: true,
    outfile: coreOut,
    plugins: [resolvePlugin],
    legalComments: 'none',
  });

  const i18nPath = path.join(ARENA_DIR, 'arena-i18n.js');
  const i18nSrc = fs.readFileSync(i18nPath, 'utf8');
  const verMatch = i18nSrc.match(/export const ASSET_VER = ['"](\d{8}-v\d+)['"]/);
  if (!verMatch) {
    throw new Error(`无法从 ${i18nPath} 读取 ASSET_VER`);
  }
  const assetVer = verMatch[1];

  // 写入轻量级 Web Worker，直接共享 core.bundle.js，支持单编成、Link 3阶段、P饮料自动规划、单局日志/统计与手动推荐
  const workerSource = `import * as Core from './core.bundle.js?v=${assetVer}';

function buildConfig(stage, loadout) {
  return new Core.IdolStageConfig(
    new Core.IdolConfig(loadout),
    new Core.StageConfig(stage),
    Boolean(loadout.enterPercents)
  );
}

function summarizeBins(scores) {
  const sorted = [...scores].sort((a, b) => a - b);
  const runs = sorted.length;
  const min = sorted[0] || 0;
  const max = sorted[runs - 1] || 0;
  const width = Math.max(1, Math.ceil((max - min + 1) / 12));
  const bins = Array(12).fill(0);
  for (const s of sorted) bins[Math.min(11, Math.floor((s - min) / width))]++;
  const mean = Math.round(sorted.reduce((a, b) => a + b, 0) / Math.max(1, runs));
  const median = runs ? Math.round((sorted[(runs - 1) >> 1] + sorted[runs >> 1]) / 2) : 0;
  return { min, max, width, bins, mean, median, runs };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'suggestPlays') {
      const stage = data.stage || Core.getStage(data.loadout.stageId, data.loadout.customStage);
      const config = buildConfig(stage, data.loadout);
      const linkConfigs = data.linkLoadouts ? data.linkLoadouts.map((ld) => buildConfig(stage, ld)) : null;
      const suggestion = Core.suggestPlays(config, linkConfigs, data.state, {
        playouts: data.playouts || 120,
        seed: data.seed || 1,
      });
      self.postMessage({ type: 'suggestPlays', requestId: data.requestId, suggestion });
      return;
    }

    const { loadout, linkLoadouts, customStage, runs: rawRuns = 500, seed = 56003, detailed = true } = data;
    const runs = Math.max(1, Math.min(10000, Math.round(Number(rawRuns) || 500)));
    const stage = Core.getStage(loadout.stageId, customStage || loadout.customStage);
    const config = buildConfig(stage, loadout);
    const linkConfigs = stage.type === 'linkContest' && Array.isArray(linkLoadouts)
      ? linkLoadouts.map((ld) => buildConfig(stage, ld))
      : null;

    let plannedPDrinkTurns = null;
    if (stage.type === 'produceExam' && config.idol.pDrinkIds?.length) {
      const planEngine = new Core.StageEngine(config, linkConfigs);
      const planStrategy = new Core.STRATEGIES.HeuristicStrategy(planEngine);
      planEngine.strategy = planStrategy;
      plannedPDrinkTurns = await Core.planPDrinkTurns(planEngine, planStrategy);
    }

    const effectiveConfig = plannedPDrinkTurns
      ? { ...config, idol: { ...config.idol, pDrinkTurns: plannedPDrinkTurns } }
      : config;

    const engine = new Core.StageEngine(effectiveConfig, linkConfigs);
    const strategy = new Core.STRATEGIES.HeuristicStrategy(engine);
    engine.strategy = strategy;

    const step = Math.max(1, Math.floor(runs / 25));
    const scores = [];
    let totalScore = 0;
    let minRun = null;
    let maxRun = null;
    let averageRun = null;
    const graph = Core.createGraphAverage();
    const cardUsage = { numRuns: 0, turns: [] };
    const scoreStats = { numRuns: 0, turns: [] };

    for (let i = 0; i < runs; i++) {
      Core.resetRand((seed + i) >>> 0);
      const played = await new Core.StagePlayer(engine, strategy).play();
      scores.push(played.score);
      totalScore += played.score;
      const runningAvg = Math.round(totalScore / scores.length);
      if (!minRun || played.score < minRun.score) minRun = played;
      if (!maxRun || played.score > maxRun.score) maxRun = played;
      if (!averageRun || Math.abs(played.score - runningAvg) < Math.abs(averageRun.score - runningAvg)) {
        averageRun = played;
      }
      if (detailed) {
        if (played.graphData) graph.add(played.graphData);
        Core.accumulateCardUsage(played.logs, cardUsage);
        Core.accumulateScoreStats(played.logs, scoreStats);
      }
      if ((i + 1) % step === 0 || i === runs - 1) {
        self.postMessage({ completed: i + 1 });
      }
    }

    const summary = summarizeBins(scores);
    const result = { ...summary, seed, revision: Core.REVISION };
    const payload = { result, plannedPDrinkTurns };
    if (detailed) {
      payload.scores = scores;
      payload.minRun = Core.formatRun(minRun);
      payload.averageRun = Core.formatRun(averageRun);
      payload.maxRun = Core.formatRun(maxRun);
      payload.cardUsage = cardUsage;
      payload.scoreStats = scoreStats;
      payload.graph = graph.result();
    }
    self.postMessage(payload);
  } catch (error) {
    self.postMessage({
      type: data?.type,
      requestId: data?.requestId,
      error: error?.message || String(error),
    });
  }
};
`;
  fs.writeFileSync(path.join(ARENA_DIR, 'engine.bundle.js'), workerSource, 'utf8');

  // 同步更新 meta.json 与许可证
  const Core = await import(pathToFileURL(coreOut).href);
  const contestStages = Core.Stages.getAll().filter((s) => s.type === 'contest');
  const currentSeason = Math.max(...contestStages.map((s) => Number(s.season) || 0));
  fs.writeFileSync(
    path.join(ARENA_DIR, 'meta.json'),
    JSON.stringify({ currentSeason, revision }) + '\n',
    'utf8'
  );
  const licenseSrc = path.join(upstreamDir, 'LICENSE');
  if (fs.existsSync(licenseSrc)) {
    fs.copyFileSync(licenseSrc, path.join(ARENA_DIR, 'LICENSE.txt'));
  }

  console.log('Build OK:', {
    revision,
    currentSeason,
    coreBytes: fs.statSync(coreOut).size,
    workerBytes: fs.statSync(path.join(ARENA_DIR, 'engine.bundle.js')).size,
    stages: Core.Stages.getAll().length,
    produceExams: Core.ProduceExams.getAll().length,
    skillCards: Core.SkillCards.getAll().length,
    pItems: Core.PItems.getAll().length,
    pDrinks: Core.PDrinks.getAll().length,
    idols: Core.Idols.getAll().length,
    pIdols: Core.PIdols.getAll().length,
  });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  await buildArenaBundle(process.argv[2]);
}
