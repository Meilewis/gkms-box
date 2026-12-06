import * as Core from './core.bundle.js?v=20261206-v13';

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
