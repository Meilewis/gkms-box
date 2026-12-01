// 与 koishi-plugin/arena-snapshot.js 保持一致的纯 ESM 校验模块（供 Cloudflare Pages Functions 在 web/ 根目录内独立打包）。

export const CODE_PATTERN = /^a[0-9a-f]{10}$/;
export const MAX_SNAPSHOT_BYTES = 16_384;
const RUN_COUNTS = [100, 500, 1000, 2000, 4000, 10000];
const P_ITEM_SLOTS = 4;
const VALID_CARD_SLOTS = [5, 6];
const MAX_CUSTOMIZATION_LEVEL_SUM = 3;
const isInt = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const tuple = (value, length, validate) => Array.isArray(value) && value.length === length && value.every(validate);
const safeName = (name) => typeof name === 'string' && name.length <= 100 && !/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name);

function normalizeCustomizationSlot(raw, cardId) {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length > MAX_CUSTOMIZATION_LEVEL_SUM) return null;
  const sorted = [];
  let sum = 0;
  for (const [k, v] of entries) {
    if (!/^[1-9]\d{0,4}$/.test(k)) return null;
    const id = Number(k);
    if (!isInt(id, 1, 10000) || !isInt(v, 0, MAX_CUSTOMIZATION_LEVEL_SUM)) return null;
    if (v === 0) continue;
    if (!cardId) return null;
    sum += v;
    if (sum > MAX_CUSTOMIZATION_LEVEL_SUM) return null;
    sorted.push([String(id), v]);
  }
  sorted.sort((a, b) => Number(a[0]) - Number(b[0]));
  const out = {};
  for (const [k, v] of sorted) out[k] = v;
  return out;
}

function normalizeCustomizationGroups(raw, skillCardIdGroups) {
  if (raw == null) return { ok: true, groups: null };
  if (!Array.isArray(raw) || raw.length !== skillCardIdGroups.length) return { ok: false, groups: null };
  let hasAny = false;
  const normalized = [];
  for (let i = 0; i < skillCardIdGroups.length; i++) {
    const row = raw[i];
    if (!Array.isArray(row) || row.length !== skillCardIdGroups[i].length) return { ok: false, groups: null };
    const outRow = [];
    for (let j = 0; j < row.length; j++) {
      const slot = normalizeCustomizationSlot(row[j], skillCardIdGroups[i][j]);
      if (!slot) return { ok: false, groups: null };
      if (Object.keys(slot).length > 0) hasAny = true;
      outRow.push(slot);
    }
    normalized.push(outRow);
  }
  return { ok: true, groups: hasAny ? normalized : null };
}

export function countCustomizations(slot) {
  if (!slot || typeof slot !== 'object') return 0;
  let total = 0;
  for (const v of Object.values(slot)) {
    if (Number.isSafeInteger(v) && v > 0) total += v;
  }
  return total;
}

export function normalizeSnapshot(input) {
  const { version, loadout, result, stage, names } = input || {};
  if (version !== 1 || !loadout || !result || !stage) return null;
  const { stageId, params, supportBonus, pItemIds, skillCardIdGroups, customizationGroups } = loadout;
  if (!isInt(stageId, 1, 100000) || !tuple(params, 4, (n, i) => i === 3 ? isInt(n, 1, 999) : isInt(n, 0, 99999)) ||
      !Number.isFinite(supportBonus) || supportBonus < 0 || supportBonus > 2 ||
      !isInt(stage.season, 1, 999) || !isInt(stage.stage, 1, 20)) return null;
  const normSupportBonus = Math.round(supportBonus * 1000) / 1000 || 0;
  if (!Array.isArray(skillCardIdGroups) || skillCardIdGroups.length !== 2 || !Array.isArray(skillCardIdGroups[0])) return null;
  const cardSlots = skillCardIdGroups[0].length;
  if (!VALID_CARD_SLOTS.includes(cardSlots)) return null;
  const slotCounts = [P_ITEM_SLOTS, cardSlots, cardSlots];
  const groups = [pItemIds, ...skillCardIdGroups];
  if (!tuple(groups, 3, (group, i) => tuple(group, slotCounts[i], n => isInt(n, 0, 100000))) ||
      !tuple(names, 3, (group, i) => tuple(group, slotCounts[i], (name, j) => safeName(name) && Boolean(name.trim()) === Boolean(groups[i][j])))) return null;
  const normCust = normalizeCustomizationGroups(customizationGroups, skillCardIdGroups);
  if (!normCust.ok) return null;
  const { min, max, width, bins, mean, median, runs, seed, revision } = result;
  if (!isInt(min, 0, 1e10) || !isInt(max, min, 1e10) || width !== Math.ceil((max - min + 1) / 12) ||
      !isInt(mean, min, max) || !isInt(median, min, max) || !RUN_COUNTS.includes(runs) ||
      !isInt(seed, 0, 0xffffffff) || typeof revision !== 'string' || !/^[a-f0-9]{7,40}$/.test(revision) ||
      !tuple(bins, 12, n => isInt(n, 0, runs)) || bins.reduce((sum, n) => sum + n, 0) !== runs) return null;
  const maxBin = Math.floor((max - min) / width);
  if (!bins[0] || !bins[maxBin] || bins.slice(maxBin + 1).some(Boolean)) return null;
  const normalizedLoadout = { stageId, params, supportBonus: normSupportBonus, pItemIds, skillCardIdGroups };
  if (normCust.groups) normalizedLoadout.customizationGroups = normCust.groups;
  return {
    version, stage: { season: stage.season, stage: stage.stage },
    loadout: normalizedLoadout, names,
    result: { min, max, width, bins, mean, median, runs, seed, revision },
  };
}
