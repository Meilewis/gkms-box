// 中文摘要对应 Gakumas Tools d7c32fb 的 stages.csv。
const focusBonus = '剩余 5 回合以内，每回合第 2、4、6…次用卡时，集中 +4、集中强化 +15%。整场最多触发 5 次。';
const impressionBonus = '每第 4 次由直接效果增加好印象时，额外获得好印象 +7，且好印象效果次数 +1（持续 1 回合）。整场最多触发 4 次。';
const senseDelayBonus = '使用精神技能卡后，若好调至少剩余 8 回合，集中 +6，并在触发后第 4、5 回合各追加 10 点基础得分。整场最多触发 3 次。';
const anomalyStrengthBonus = [
  '使用带「强气」效果的技能卡时，全力值 +5。整场最多触发 2 次。',
  '上述技能卡使用后，该卡的「强气」相关效果基础得分 +25，得分次数 +1。整场最多触发 2 次。',
];

export const stageEnvironments = {
  187: { turns: [3, 2, 5], first: 'Vi', effects: [focusBonus] },
  188: { turns: [2, 4, 6], first: 'Vi', effects: [
    '体力达到上限的 80% 时，使用主动技能卡获得元气 +6、干劲 +8。整场最多触发 3 次。',
  ] },
  189: { turns: [2, 4, 2], first: 'Da', effects: [
    '累计全力值达到 10 后，使用带「强气」效果的卡时，获得热气加成 +5（持续 1 回合），下回合抽 2 张卡。整场最多触发 3 次。',
  ] },
  190: { turns: [3, 2, 5], first: 'Vi', effects: [focusBonus] },
  191: { turns: [6, 2, 4], first: 'Vo', effects: [impressionBonus] },
  192: { turns: [2, 6, 4], first: 'Da', effects: [
    '累计全力值达到 10 后，每回合内每第 5 次符合条件的用卡，卡牌中增加全力值的效果追加基础得分 20、得分次数 +1，上限为 3 次。每回合重新计数。',
  ] },
  193: { turns: [4, 2, 6], first: 'Vi', effects: [senseDelayBonus] },
  194: { turns: [6, 2, 4], first: 'Vo', effects: [impressionBonus] },
  195: { turns: [6, 2, 4], first: 'Vo', effects: anomalyStrengthBonus },
  218: { turns: [4, 2, 6], first: 'Vi', effects: [senseDelayBonus] },
  219: { turns: [6, 2, 4], first: 'Vo', effects: [
    '连续使用主动技能卡时，下一张符合条件的主动技能卡（非 L 稀有度）效果额外发动 1 次（持续 1 回合）。',
    '同时获得元气 +2，干劲倍率按 2.5 倍计。整场最多触发 1 次。',
  ] },
  220: { turns: [6, 2, 4], first: 'Vo', effects: anomalyStrengthBonus },
};

// PvpRateConfig.yaml / ProduceItem.yaml, gakumasu-diff 0ba551c6.
// 在模拟器上游分配正式舞台 ID 与各属性回合分配前，使用独立 ID 命名空间提供第 58 赛季预览。
export const previewStages = [
  {
    id: 's58-preview-1',
    type: 'contest',
    preview: true,
    season: 58,
    stage: 1,
    plan: 'sense',
    criteria: '0.35,0.45,0.20',
    totalTurns: 12,
    item: '初星オブジェ（銀）',
    effects: ['使用偶像固有技能卡时，集中强化 +50%（持续 3 回合）。整场最多触发 4 次。'],
  },
  {
    id: 's58-preview-2',
    type: 'contest',
    preview: true,
    season: 58,
    stage: 2,
    plan: 'logic',
    criteria: '0.20,0.45,0.35',
    totalTurns: 8,
    item: '初星ライト（紫）',
    effects: ['使用偶像固有技能卡时，若干劲至少为 12，获得干劲 +7。整场最多触发 4 次。'],
  },
  {
    id: 's58-preview-3',
    type: 'contest',
    preview: true,
    season: 58,
    stage: 3,
    plan: 'anomaly',
    criteria: '0.20,0.45,0.35',
    totalTurns: 12,
    item: '初星フラッグ（紫）',
    effects: [
      '进入全力状态时，若累计进入全力达到 2 次，获得得分上升量增加 80%（持续 2 回合）、元气增加无效 1 回合。',
      '同时使牌组中带「全力」效果的技能卡基础得分 +20。整场最多触发 4 次。',
    ],
  },
];
