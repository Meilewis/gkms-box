'use strict';

const CODE_PATTERN = /^a[0-9a-f]{10}$/;
const MAX_SNAPSHOT_BYTES = 16_384;
const RUN_COUNTS = [100, 500, 1000, 2000, 4000];
const SLOT_COUNTS = [4, 5, 5];
const isInt = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const tuple = (value, length, validate) => Array.isArray(value) && value.length === length && value.every(validate);
const safeName = (name) => typeof name === 'string' && name.length <= 100 && !/[\u0000-\u001f\u007f]/.test(name);

function normalizeSnapshot(input) {
  const { version, loadout, result, stage, names } = input || {};
  if (version !== 1 || !loadout || !result || !stage) return null;
  const { stageId, params, supportBonus, pItemIds, skillCardIdGroups } = loadout;
  if (!isInt(stageId, 1, 100000) || !tuple(params, 4, (n, i) => i === 3 ? isInt(n, 1, 999) : isInt(n, 0, 99999)) ||
      !Number.isFinite(supportBonus) || supportBonus < 0 || supportBonus > 1 ||
      !isInt(stage.season, 1, 1000) || !isInt(stage.stage, 1, 20)) return null;
  const groups = [pItemIds, ...(Array.isArray(skillCardIdGroups) ? skillCardIdGroups : [])];
  if (!tuple(groups, 3, (group, i) => tuple(group, SLOT_COUNTS[i], n => isInt(n, 0, 100000))) ||
      !tuple(names, 3, (group, i) => tuple(group, SLOT_COUNTS[i], (name, j) => safeName(name) && Boolean(name) === Boolean(groups[i][j])))) return null;
  const { min, max, width, bins, mean, median, runs, seed, revision } = result;
  if (!isInt(min, 0, 1e10) || !isInt(max, min, 1e10) || width !== Math.ceil((max - min + 1) / 12) ||
      !isInt(mean, min, max) || !isInt(median, min, max) || !RUN_COUNTS.includes(runs) ||
      !isInt(seed, 0, 0xffffffff) || typeof revision !== 'string' || !/^[a-f0-9]{7,40}$/.test(revision) ||
      !tuple(bins, 12, n => isInt(n, 0, runs)) || bins.reduce((sum, n) => sum + n, 0) !== runs) return null;
  const maxBin = Math.floor((max - min) / width);
  if (!bins[0] || !bins[maxBin] || bins.slice(maxBin + 1).some(Boolean)) return null;
  return {
    version, stage: { season: stage.season, stage: stage.stage },
    loadout: { stageId, params, supportBonus, pItemIds, skillCardIdGroups }, names,
    result: { min, max, width, bins, mean, median, runs, seed, revision },
  };
}

module.exports = { CODE_PATTERN, MAX_SNAPSHOT_BYTES, normalizeSnapshot };
