#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
HIF 支援卡配卡与路线规划本地原型工具（纯标准库，精准版 v2）。

核心机制：
1. 内置 14 位角色实测初始三维与成长率（SSR 裸卡 + 全剧本 True End + ✦6 满特训，暂不计才能开花变动），同一角色 P 卡共享；
2. 自由日路线约束：严格遵守每日可选图标，且除一选前(5日)允许外出外，二选后尽量避免外出、优先支给；
3. 8 次 SP 训练具体日期(2/4/9/11/15/18/本战2/本战5)自由分配与排序寻优；
4. 选拔 1/2/3 固定全属(20/80/100) + 可分配(80/200/220) 自由控分到任意属性吃百分比；
5. 8 次 SP + 3 次选拔共 11 次蓝字事件按 (角色%+回忆%+支援卡%) 逐次 floor 舍去小数；
   S 卡固值与 6 次营业红字(900)不受百分比影响；3200 单属性溢出记为 0 收益。
"""

import argparse
import ast
import itertools
import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BASE_DIR = Path(__file__).resolve().parent
CARDS_JSON = BASE_DIR / "cards_data.json"
CIDOL_JSON = BASE_DIR.parent / "web" / "public" / "data" / "cidol.json"

ATTR_NAMES = {1: "红(Vo)", 2: "蓝(Da)", 3: "黄(Vi)"}
ATTR_SHORT = {1: "红", 2: "蓝", 3: "黄"}
ATTR_KEYS = {1: "vo", 2: "da", 3: "vi"}
PLAN_NAMES = {0: "通用", 1: "感性", 2: "理性", 3: "非凡"}
PLAN_MAP = {"Sense": 1, "Logic": 2, "Anomaly": 3}

STAT_CAP = 3200
HIF_EXAM_LINES_MONO = (1960, 1307, 1089)
HIF_EXAM_LINES_BALANCED = (1871, 1392, 1088)
HIF_EXAM_LINES = HIF_EXAM_LINES_MONO
HIF_GLOBAL_PCT_BONUS = 10.0
HIF_GLOBAL_FLAT_BONUS = 100
DEFAULT_AUTO_MEMORY_PRESETS = (
    ((11.2, 11.2, 0.0), (0, 0, 80)),
    ((11.2, 0.0, 11.2), (0, 80, 0)),
    ((0.0, 11.2, 11.2), (80, 0, 0)),
)

CHAR_ATTR_PROFILE = {
    "hski": {"tendency": "balanced", "order": (3, 2, 1)},  # 花海咲季：均衡 黄>蓝>红
    "ttmr": {"tendency": "mono",     "order": (1, 2, 3)},  # 月村手毬：单极 红>蓝>黄
    "fktn": {"tendency": "mono",     "order": (2, 3, 1)},  # 藤田琴音：单极 蓝>黄>红
    "atbm": {"tendency": "mono",     "order": (2, 1, 3)},  # 雨夜燕：  单极 蓝>红>黄
    "amao": {"tendency": "mono",     "order": (1, 3, 2)},  # 有村麻央：单极 红>黄>蓝
    "kllj": {"tendency": "balanced", "order": (3, 2, 1)},  # 葛城莉莉娅：均衡 黄>蓝>红
    "kcna": {"tendency": "mono",     "order": (2, 3, 1)},  # 仓本千奈：单极 蓝>黄>红
    "ssmk": {"tendency": "mono",     "order": (2, 3, 1)},  # 紫云清夏：单极 蓝>黄>红
    "shro": {"tendency": "balanced", "order": (1, 2, 3)},  # 篠泽广：  均衡 红>蓝>黄
    "jsna": {"tendency": "balanced", "order": (3, 1, 2)},  # 十王星南：均衡 黄>红>蓝
    "hmsz": {"tendency": "mono",     "order": (1, 3, 2)},  # 秦谷美铃：单极 红>黄>蓝
    "hume": {"tendency": "balanced", "order": (2, 1, 3)},  # 花海佑芽：均衡 蓝>红>黄
    "hrnm": {"tendency": "balanced", "order": (3, 2, 1)},  # 姬崎莉波：均衡 黄>蓝>红
    "hkne": {"tendency": "mono",     "order": (3, 1, 2)},  # 冰渡香名江：单极 黄>红>蓝
}

TRIFOLD_SUPPORT_KEY = "3-0085"
BIG_DRINK_SUPPORT_KEY = "3-0030"
LOGIC_BIG_DRINK_SUPPORT_KEY = "3-0038"
RED_STAIRS_SUPPORT_KEY = "3-0066"

DEFAULT_FLOW_DRINK_DETAIL = "商店16+支给5+外出1+机器人娃包10瓶+本战2"
RED_STAIRS_FLOW_DRINK_DETAIL = "支给5+商店20+毛球娃包6+本战2"
RED_STAIRS_CONSULT_DRINKS = 20
RED_STAIRS_BASE_DRINKS = 33
RED_STAIRS_ACTION_COUNT = {
    "consult": 4,
    "supply": 5,
    "outing": 0,
    "special": 0,
    "path_example": "1日支给/5日相谈/8日支给/12日相谈/14日支给/16日支给/19日相谈/本战3日支给/本战6日相谈",
}

# 全图鉴官方解包确认的全部 10 张产饮料 S 卡 P 道具规范（与 JS DRINK_ITEM_SPECS 完全一致）
DRINK_ITEM_SPECS = (
    {
        "supportKey": "2-0007",
        "label": "小饮料",
        "plan": 0,
        "attr": 2,
        "kind": "sp",
        "spAttr": 2,
        "perTrigger": 2,
        "maxTriggers": None,
        "minStatAttr": 0,
        "minStatVal": 0,
        "legacyRole": "mini",
        "priority": 100,
    },
    {
        "supportKey": "3-0030",
        "label": "大饮料",
        "plan": 1,
        "attr": 2,
        "kind": "action",
        "actionKey": "B25",
        "perTrigger": 1,
        "maxTriggers": 4,
        "minStatAttr": 2,
        "minStatVal": 200,
        "legacyRole": "big",
        "priority": 85,
    },
    {
        "supportKey": "3-0038",
        "label": "准备万端",
        "plan": 2,
        "attr": 3,
        "kind": "action",
        "actionKey": "B43",
        "perTrigger": 1,
        "maxTriggers": 4,
        "minStatAttr": 3,
        "minStatVal": 200,
        "legacyRole": "big",
        "priority": 85,
    },
    {
        "supportKey": "3-0085",
        "label": "三折叠",
        "plan": 1,
        "attr": 2,
        "kind": "fixed",
        "fixedDrinks": 2,
        "minStatAttr": 2,
        "minStatVal": 700,
        "legacyRole": "trifold",
        "priority": 80,
    },
    {
        "supportKey": "3-0082",
        "label": "土豆雷",
        "plan": 3,
        "attr": 2,
        "kind": "fixed",
        "fixedDrinks": 2,
        "minStatAttr": 2,
        "minStatVal": 700,
        "legacyRole": None,
        "priority": 80,
    },
    {
        "supportKey": "2-0062",
        "label": "化妆谷",
        "plan": 1,
        "attr": 2,
        "kind": "action",
        "actionKey": "B25",
        "perTrigger": 1,
        "maxTriggers": 2,
        "minStatAttr": 2,
        "minStatVal": 700,
        "legacyRole": None,
        "priority": 40,
    },
    {
        "supportKey": "2-0067",
        "label": "大狗叫",
        "plan": 3,
        "attr": 2,
        "kind": "action",
        "actionKey": "B26",
        "perTrigger": 1,
        "maxTriggers": 2,
        "minStatAttr": 2,
        "minStatVal": 700,
        "legacyRole": None,
        "priority": 40,
    },
    {
        "supportKey": "2-0038",
        "label": "蓝老师",
        "plan": 0,
        "attr": 2,
        "kind": "sp",
        "spAttr": 2,
        "perTrigger": 1,
        "maxTriggers": 2,
        "minStatAttr": 0,
        "minStatVal": 0,
        "legacyRole": None,
        "priority": 20,
    },
    {
        "supportKey": "2-0039",
        "label": "黄老师",
        "plan": 0,
        "attr": 3,
        "kind": "sp",
        "spAttr": 3,
        "perTrigger": 1,
        "maxTriggers": 2,
        "minStatAttr": 0,
        "minStatVal": 0,
        "legacyRole": None,
        "priority": 20,
    },
    {
        "supportKey": "2-0040",
        "label": "红老师",
        "plan": 0,
        "attr": 1,
        "kind": "sp",
        "spAttr": 1,
        "perTrigger": 1,
        "maxTriggers": 2,
        "minStatAttr": 0,
        "minStatVal": 0,
        "legacyRole": None,
        "priority": 20,
    },
)
DRINK_SPEC_BY_KEY = {s["supportKey"]: s for s in DRINK_ITEM_SPECS}


ALLOWED_ACTION_OVERRIDE_KEYS = frozenset({
    "B23", "B24", "B25", "B26", "B27", "B28", "B29", "B32", "B35", "B36", "B37", "B38", "B39",
    "B41", "B42", "B43", "B44", "B45", "B46", "B47", "B49", "B50",
})


def calc_drink_spec_yield(spec: dict, sp_counts_by_attr: Dict[int, int], eff_actions: Dict[str, int]) -> int:
    kind = spec["kind"]
    if kind == "sp":
        triggers = int(sp_counts_by_attr.get(spec["spAttr"], 0))
        if spec["maxTriggers"] is not None:
            triggers = min(triggers, int(spec["maxTriggers"]))
        return triggers * int(spec["perTrigger"]) if triggers > 0 else 0
    if kind == "action":
        act_key = spec["actionKey"]
        raw_v = eff_actions.get(act_key)
        if (
            raw_v is not None
            and not isinstance(raw_v, bool)
            and isinstance(raw_v, (int, float))
            and math.isfinite(raw_v)
            and raw_v >= 0
        ):
            raw = int(raw_v)
        else:
            raw = int(BASE_HIF_ACTIONS.get(act_key, 0))
        triggers = min(raw, int(spec["maxTriggers"])) if spec["maxTriggers"] is not None else raw
        return triggers * int(spec["perTrigger"]) if triggers > 0 else 0
    return max(0, int(spec.get("fixedDrinks", 0)))

CHAR_TRUE_END_BONUS = {
    "amao": {"vo": 25, "da": 0,  "vi": 35, "voRate": 1.0, "daRate": 5.0, "viRate": 6.0},
    "atbm": {"vo": 20, "da": 35, "vi": 25, "voRate": 4.0, "daRate": 6.0, "viRate": 4.0},
    "fktn": {"vo": 5,  "da": 25, "vi": 35, "voRate": 5.0, "daRate": 6.5, "viRate": 0.5},
    "hkne": {"vo": 10, "da": 10, "vi": 15, "voRate": 1.0, "daRate": 0.0, "viRate": 2.0},
    "hmsz": {"vo": 10, "da": 35, "vi": 40, "voRate": 5.0, "daRate": 3.0, "viRate": 4.0},
    "hrnm": {"vo": 0,  "da": 25, "vi": 45, "voRate": 2.0, "daRate": 2.5, "viRate": 4.5},
    "hski": {"vo": 20, "da": 25, "vi": 30, "voRate": 4.5, "daRate": 4.5, "viRate": 5.5},
    "hume": {"vo": 40, "da": 35, "vi": 40, "voRate": 3.0, "daRate": 3.0, "viRate": 6.0},
    "jsna": {"vo": 20, "da": 0,  "vi": 10, "voRate": 5.0, "daRate": 7.0, "viRate": 5.5},
    "kcna": {"vo": 20, "da": 50, "vi": 55, "voRate": 3.0, "daRate": 1.0, "viRate": 2.5},
    "kllj": {"vo": 20, "da": 25, "vi": 35, "voRate": 4.0, "daRate": 7.0, "viRate": 3.0},
    "shro": {"vo": 55, "da": 50, "vi": 15, "voRate": 3.0, "daRate": 1.5, "viRate": 3.0},
    "ssmk": {"vo": 15, "da": 35, "vi": 5,  "voRate": 3.0, "daRate": 5.0, "viRate": 4.0},
    "ttmr": {"vo": 20, "da": 10, "vi": 0,  "voRate": 3.0, "daRate": 6.5, "viRate": 5.5},
}

TRAIN_20_CHARS = {"hmsz", "kcna", "kllj", "shro"}

CHAR_POTENTIAL3_BONUS = {
    "amao": {"voRate": 3.0, "daRate": 0.0, "viRate": 5.0},
    "atbm": {"voRate": 2.0, "daRate": 4.0, "viRate": 0.0},
    "fktn": {"voRate": 0.0, "daRate": 5.0, "viRate": 3.0},
    "hkne": {"voRate": 3.0, "daRate": 0.0, "viRate": 5.0},
    "hmsz": {"voRate": 4.0, "daRate": 0.0, "viRate": 2.0},
    "hrnm": {"voRate": 0.0, "daRate": 3.0, "viRate": 5.0},
    "hski": {"voRate": 3.0, "daRate": 3.0, "viRate": 2.0},
    "hume": {"voRate": 3.0, "daRate": 5.0, "viRate": 0.0},
    "jsna": {"voRate": 2.0, "daRate": 0.0, "viRate": 4.0},
    "kcna": {"voRate": 0.0, "daRate": 5.0, "viRate": 3.0},
    "kllj": {"voRate": 0.0, "daRate": 5.0, "viRate": 3.0},
    "shro": {"voRate": 5.0, "daRate": 5.0, "viRate": 0.0},
    "ssmk": {"voRate": 0.0, "daRate": 5.0, "viRate": 3.0},
    "ttmr": {"voRate": 3.0, "daRate": 5.0, "viRate": 0.0},
}

CHAR_BASE_STATS = {
    "hume": {"vo": 115, "da": 120, "vi": 125, "voRate": 20.0, "daRate": 23.0, "viRate": 18.0},
    "hmsz": {"vo": 95,  "da": 125, "vi": 140, "voRate": 27.0, "daRate": 13.0, "viRate": 20.0},
    "hski": {"vo": 120, "da": 125, "vi": 135, "voRate": 16.5, "daRate": 16.5, "viRate": 20.5},
    "ttmr": {"vo": 120, "da": 100, "vi": 80,  "voRate": 27.0, "daRate": 22.5, "viRate": 11.5},
    "fktn": {"vo": 95,  "da": 105, "vi": 135, "voRate": 11.0, "daRate": 24.5, "viRate": 22.5},
    "atbm": {"vo": 125, "da": 150, "vi": 120, "voRate": 18.0, "daRate": 23.0, "viRate": 16.0},
    "amao": {"vo": 125, "da": 90,  "vi": 115, "voRate": 23.0, "daRate": 11.0, "viRate": 24.0},
    "kllj": {"vo": 95,  "da": 100, "vi": 120, "voRate": 18.0, "daRate": 23.0, "viRate": 21.0},
    "kcna": {"vo": 95,  "da": 125, "vi": 135, "voRate": 13.0, "daRate": 24.0, "viRate": 21.5},
    "ssmk": {"vo": 105, "da": 115, "vi": 95,  "voRate": 12.0, "daRate": 25.0, "viRate": 24.0},
    "shro": {"vo": 130, "da": 125, "vi": 95,  "voRate": 25.0, "daRate": 19.5, "viRate": 13.0},
    "jsna": {"vo": 175, "da": 125, "vi": 140, "voRate": 16.0, "daRate": 13.0, "viRate": 22.5},
    "hrnm": {"vo": 85,  "da": 120, "vi": 125, "voRate": 13.0, "daRate": 21.5, "viRate": 25.5},
    "hkne": {"vo": 95,  "da": 95,  "vi": 105, "voRate": 19.0, "daRate": 12.0, "viRate": 20.0},
}

CHAR_ALIASES = {
    "amao": ["amao", "有村麻央", "有村", "麻央", "まお"],
    "atbm": ["atbm", "雨夜燕", "雨夜", "燕", "つばめ"],
    "fktn": ["fktn", "藤田琴音", "藤田ことね", "藤田", "琴音", "ことね"],
    "hkne": ["hkne", "冰渡香名江", "氷渡香名江", "冰渡", "氷渡", "香名江", "かなえ"],
    "hmsz": ["hmsz", "秦谷美铃", "秦谷美鈴", "秦谷", "美铃", "美鈴", "みすず"],
    "hrnm": ["hrnm", "姬崎莉波", "姫崎莉波", "姬崎", "姫崎", "莉波", "りなみ"],
    "hski": ["hski", "花海咲季", "咲季", "大佑芽", "さき"],
    "hume": ["hume", "花海佑芽", "佑芽", "うめ"],
    "jsna": ["jsna", "十王星南", "十王", "星南", "会长", "會長", "せな"],
    "kcna": ["kcna", "仓本千奈", "倉本千奈", "仓本", "倉本", "千奈", "ちな"],
    "kllj": ["kllj", "葛城莉莉娅", "葛城莉莉亚", "葛城リーリヤ", "葛城", "莉莉娅", "莉莉亚", "リーリヤ"],
    "shro": ["shro", "筱泽广", "篠澤広", "篠泽广", "筱泽", "篠泽", "广", "広", "ひろ", "hiro"],
    "ssmk": ["ssmk", "紫云清夏", "紫雲清夏", "紫云", "紫雲", "清夏", "すみか"],
    "ttmr": ["ttmr", "月村手毬", "月村", "手毬", "手球", "てまり"],
}

PLAN_KEYWORDS = {
    "Sense": ["感性", "sense"],
    "Logic": ["理性", "logic"],
    "Anomaly": ["非凡", "异常", "anomaly"],
}

ROLE_CHAR_VARIANTS = {
    "篠": "筱",
    "澤": "泽",
    "広": "广",
    "廣": "广",
    "姫": "姬",
    "倉": "仓",
    "雲": "云",
    "鈴": "铃",
    "亞": "娅",
    "婭": "娅",
    "亚": "娅",
    "會": "会",
    "長": "长",
    "氷": "冰",
    "毬": "毬",
}

# 全量生成所有 28 种 6 卡配比 (n1+n2+n3=6)
DECK_RATIOS: List[Tuple[str, Tuple[int, int, int]]] = [
    (f"{n1} / {n2}" if n3 == 0 else f"{n1} / {n2} / {n3}", (n1, n2, n3))
    for n3 in range(7)
    for n1 in range(6 - n3, -1, -1)
    for n2 in [6 - n3 - n1]
]

# 严格实战日程树（默认）：能支就支，第 5 日固定外出（1 瓶外出饮料），其余商店日固定相谈不特指
HIF_ACTION_NODES_STRICT: List[Tuple[str, Tuple[str, ...]]] = [
    ("1日", ("支给",)),
    ("5日", ("外出",)),
    ("8日", ("支给",)),
    ("12日", ("相谈",)),
    ("14日", ("支给",)),
    ("16日", ("支给",)),
    ("19日", ("相谈",)),
    ("本战3日", ("支给",)),
    ("本战6日", ("相谈",)),
]

# 仅避二选后外出日程树（可通过 --route-mode no-late-outing 开启）
HIF_ACTION_NODES_NO_LATE_OUTING: List[Tuple[str, Tuple[str, ...]]] = [
    ("1日", ("相谈", "支给", "特别指导")),
    ("5日", ("外出", "相谈")),
    ("8日", ("支给",)),
    ("12日", ("相谈", "特别指导")),
    ("14日", ("支给",)),
    ("16日", ("相谈", "支给")),
    ("19日", ("相谈", "特别指导")),
    ("本战3日", ("支给",)),
    ("本战6日", ("相谈",)),
]

# 全量日程树（可通过 --route-mode full 或 --allow-late-outing 开启）
HIF_ACTION_NODES_FULL: List[Tuple[str, Tuple[str, ...]]] = [
    ("1日", ("相谈", "支给", "特别指导")),
    ("5日", ("外出", "相谈")),
    ("8日", ("外出", "支给")),
    ("12日", ("相谈", "特别指导")),
    ("14日", ("外出", "支给")),
    ("16日", ("外出", "相谈", "支给")),
    ("19日", ("相谈", "特别指导")),
    ("本战3日", ("外出", "支给")),
    ("本战6日", ("相谈",)),
]

SP_DAYS = ["2日", "4日", "9日", "11日", "15日", "18日", "本战2日", "本战5日"]
SP_PRIMARY_BONUS = [60, 80, 80, 100, 100, 120, 120, 140]
SP_OTHER_BONUS = [20, 50, 20, 60, 20, 70, 20, 80]

EXAM_FIXED = (20, 80, 100)
EXAM_ALLOC_VALS = (80, 200, 220)

BIZ_DAYS = ["3日", "6日", "10日", "17日", "本战1日", "本战4日"]
BIZ_VALUES = [120, 120, 150, 150, 180, 180]  # 合计 900

ROUND1_SEGMENTS = [(30, 70, 100), (70, 100, 30), (100, 120, 20), (120, 140, 10)]
ROUND2_SEGMENTS = [(60, 90, 40), (90, 150, 80), (150, 200, 20), (200, 240, 10)]

BASE_HIF_ACTIONS = {
    "B23": 6,   # 抓a卡
    "B24": 12,  # 抓m卡
    "B25": 10,  # 抓好调卡
    "B26": 10,  # 抓温存卡
    "B27": 12,  # 抓好印象卡
    "B28": 2,   # a强化
    "B29": 2,   # m强化
    "B30": 6,   # 营业（固定6次）
    "B31": 2,   # 外出
    "B32": 0,   # 休息
    "B33": 2,   # 相谈
    "B34": 4,   # 支给
    "B35": 6,   # 删卡
    "B36": 3,   # 删m卡
    "B37": 3,   # 删a卡
    "B38": 3,   # 变卡
    "B39": 16,  # 相谈饮料（默认16，可选）
    "B40": 34,  # 饮料（基础获取，常规34瓶，叠加产饮料S卡道具）
    "B41": 0,   # 指导（联动特别指导）
    "B42": 10,  # 抓集中卡
    "B43": 12,  # 抓元气卡
    "B44": 10,  # 抓彩卡(SSR卡，默认按10张)
    "B45": 12,  # 抓干劲卡
    "B46": 0,   # 进特别指导
    "B47": 6,   # 道具获得
    "B48": 2,   # 试验结束
    "B49": 4,   # 20sp（默认吃满4次）
    "B50": 5,   # 买卡
}


def _precompute_biz_splits():
    splits: Dict[Tuple[int, int, int], Tuple[int, ...]] = {}
    for choices in itertools.product((0, 1, 2), repeat=len(BIZ_VALUES)):
        sums = [0, 0, 0]
        for day_i, slot_i in enumerate(choices):
            sums[slot_i] += BIZ_VALUES[day_i]
        key = tuple(sums)
        if key not in splits:
            splits[key] = choices
    return list(splits.items())


# HIF 默认副属性偏好顺序（第 0 项为传统归属，第 1 项为另一合法副槽；每日副属性可任选除主属性外的两色之一）
SP_SECONDARY_SLOT = (1, 0, 1)
SP_SUB_CANDIDATES = (
    (1, 2),
    (0, 2),
    (1, 0),
)


def build_sub_patterns_for_seq(seq0: Tuple[int, ...]) -> List[dict]:
    """与 JS buildSubPatternsForSeq 100% 同构：折叠同主槽星耀 SP(+20)，保留默认副槽优先顺序并按副事件去重。"""
    buckets: List[dict] = []
    star_by_main: Dict[int, dict] = {}
    for w in range(8):
        p = seq0[w]
        if SP_OTHER_BONUS[w] == 20:
            b = star_by_main.get(p)
            if b is None:
                b = {"p": p, "days": []}
                star_by_main[p] = b
                buckets.append(b)
            b["days"].append(w)
        else:
            buckets.append({"p": p, "days": [w]})

    seen = set()
    patterns: List[dict] = []
    cur_sub = [0] * 8

    def dfs(bi: int):
        if bi == len(buckets):
            sub_days = ([], [], [])
            sub_ev_sorted = ([], [], [])
            for w in range(8):
                q = cur_sub[w]
                sub_days[q].append(w)
                sub_ev_sorted[q].append(SP_OTHER_BONUS[w])
            key = (
                tuple(sorted(sub_ev_sorted[0])),
                tuple(sorted(sub_ev_sorted[1])),
                tuple(sorted(sub_ev_sorted[2])),
            )
            if key not in seen:
                seen.add(key)
                patterns.append({
                    "sub_seq": tuple(s + 1 for s in cur_sub),
                    "sub_days": (tuple(sub_days[0]), tuple(sub_days[1]), tuple(sub_days[2])),
                })
            return
        b = buckets[bi]
        s_def, s_alt = SP_SUB_CANDIDATES[b["p"]]
        days = b["days"]
        n = len(days)
        for k in range(n + 1):
            for i in range(n):
                cur_sub[days[i]] = s_def if i < n - k else s_alt
            dfs(bi + 1)

    dfs(0)
    return patterns


def get_sub_patterns_for_variant(variant: dict) -> List[dict]:
    pats = variant.get("sub_patterns")
    if pats is None:
        pats = build_sub_patterns_for_seq(variant["seq0"])
        variant["sub_patterns"] = pats
    return pats


def _precompute_sp_groups():
    """对齐 JS precomputeSpGroups：枚举三对双属组合的 2^8 主序列去重分组，副属性按需懒生成并动态寻优。"""
    groups_map: Dict[str, dict] = {}
    pairs = ((0, 1), (0, 2), (1, 2))
    for sA, sB in pairs:
        for mask in range(256):
            seq_list = []
            seq0_list = []
            counts = [0, 0, 0]
            main_ev = ([], [], [])
            def_ev = ([], [], [])
            for w in range(8):
                s = sA if ((mask >> (7 - w)) & 1) == 0 else sB
                seq_list.append(s + 1)
                seq0_list.append(s)
                counts[s] += 1
                main_ev[s].append(SP_PRIMARY_BONUS[w])
                def_ev[s].append(SP_PRIMARY_BONUS[w])
                def_ev[SP_SECONDARY_SLOT[s]].append(SP_OTHER_BONUS[w])
            counts_t = tuple(counts)
            g_key = f"{counts[0]},{counts[1]},{counts[2]}"
            if g_key not in groups_map:
                groups_map[g_key] = {
                    "key": g_key,
                    "counts": counts_t,
                    "pair": (sA, sB),
                    "seen": set(),
                    "variants": [],
                }
            grp = groups_map[g_key]
            seq0_t = tuple(seq0_list)
            if seq0_t not in grp["seen"]:
                grp["seen"].add(seq0_t)
                grp["variants"].append({
                    "seq": tuple(seq_list),
                    "seq0": seq0_t,
                    "seq_key": ",".join(str(x) for x in seq0_t),
                    "counts": counts_t,
                    "main_events": (tuple(main_ev[0]), tuple(main_ev[1]), tuple(main_ev[2])),
                    "events": (tuple(sorted(def_ev[0])), tuple(sorted(def_ev[1])), tuple(sorted(def_ev[2]))),
                    "sub_patterns": None,
                })
    result = [
        {"key": g["key"], "counts": g["counts"], "pair": g["pair"], "variants": g["variants"]}
        for g in groups_map.values()
    ]
    result.sort(key=lambda g: (0 if 8 in g["counts"] else 1, 1 if g["counts"][2] > 0 else 0))
    return result


def _precompute_exam_allocs():
    """枚举选拔 1(80) / 选拔 2(200) / 选拔 3(220) 各自整场控分给一/二/三属的全部 27 种分配。"""
    cands = []
    for c1, c2, c3 in itertools.product((0, 1, 2), repeat=3):
        ev = [[20, 80, 100], [20, 80, 100], [20, 80, 100]]
        ev[c1][0] += 80
        ev[c2][1] += 200
        ev[c3][2] += 220
        cands.append({
            "targets": (c1, c2, c3),
            "events": (tuple(ev[0]), tuple(ev[1]), tuple(ev[2])),
        })
    return cands


UNIQUE_BIZ_SPLITS = _precompute_biz_splits()
UNIQUE_SP_GROUPS = _precompute_sp_groups()
EXAM_ALLOC_CANDIDATES = _precompute_exam_allocs()


def enumerate_valid_hif_action_counts(route_mode: str = "strict") -> List[dict]:
    if route_mode == "full":
        nodes = HIF_ACTION_NODES_FULL
    elif route_mode == "no-late-outing":
        nodes = HIF_ACTION_NODES_NO_LATE_OUTING
    else:
        nodes = HIF_ACTION_NODES_STRICT
    seen = {}
    node_names = [n for n, _ in nodes]
    node_opts = [opts for _, opts in nodes]
    for combo in itertools.product(*node_opts):
        consult = sum(1 for x in combo if x == "相谈")
        supply = sum(1 for x in combo if x == "支给")
        outing = sum(1 for x in combo if x == "外出")
        special = sum(1 for x in combo if x == "特别指导")
        key = (consult, supply, outing, special)
        if key not in seen:
            path_str = "/".join(f"{day}{act}" for day, act in zip(node_names, combo))
            seen[key] = {
                "consult": consult,
                "supply": supply,
                "outing": outing,
                "special": special,
                "path_example": path_str,
            }
    return list(seen.values())


def calc_segmented_score(score_wan: float, segments: list) -> float:
    if score_wan <= 0:
        return 0.0
    total = 0.0
    for mn, mx, rate in segments:
        if score_wan <= mn:
            break
        overlap = round(min(score_wan, mx) - mn, 6)
        if overlap > 0:
            total = round(total + round(overlap * rate, 6), 6)
    return total


def calc_hif_rating(effective_stat_sum: int, round1_wan: float, round2_wan: float, star: int = 1335) -> dict:
    stat_score = effective_stat_sum * 2
    star_score = round(star * 7.5, 6)
    r1_score = calc_segmented_score(round1_wan, ROUND1_SEGMENTS)
    r2_score = calc_segmented_score(round2_wan, ROUND2_SEGMENTS)
    raw = round(stat_score + star_score + r1_score + r2_score - 2000, 6)
    return {
        "finalRating": math.floor(raw),
        "statScore": stat_score,
        "starScore": star_score,
        "round1Score": r1_score,
        "round2Score": r2_score,
    }


_BIZ_CACHE: Dict[Tuple[Tuple[int, int, int], Tuple[int, int, int]], dict] = {}
_BLUE_GAIN_CACHE: Dict[tuple, int] = {}


def allocate_business_stats(
    pre_stats: Tuple[int, int, int],
    exam_lines: Tuple[int, int, int] = HIF_EXAM_LINES_MONO,
    biz_cache: Optional[dict] = None,
) -> dict:
    p0, p1, p2 = pre_stats
    cache_key = (
        (p0, p1, p2, type(p0), type(p1), type(p2)),
        exam_lines,
    )
    target_cache = biz_cache if biz_cache is not None else _BIZ_CACHE
    cached = target_cache.get(cache_key)
    if cached is not None:
        return cached
    best_key = None
    best_split = (0, 0, 0)
    best_choices = (0, 0, 0, 0, 0, 0)
    best_capped = (0, 0, 0)
    best_raw = (0, 0, 0)
    best_shortfall = 0

    for (b0, b1, b2), choices in UNIQUE_BIZ_SPLITS:
        r0, r1, r2 = p0 + b0, p1 + b1, p2 + b2
        c0 = STAT_CAP if r0 > STAT_CAP else r0
        c1 = STAT_CAP if r1 > STAT_CAP else r1
        c2 = STAT_CAP if r2 > STAT_CAP else r2
        eff_sum = c0 + c1 + c2
        overflow = (r0 - c0) + (r1 - c1) + (r2 - c2)
        shortfall = (
            max(0, exam_lines[0] - c0)
            + max(0, exam_lines[1] - c1)
            + max(0, exam_lines[2] - c2)
        )
        exam_passed = 1 if shortfall == 0 else 0
        rank_key = (exam_passed, eff_sum, -shortfall, -overflow, c0, c1, c2)
        if best_key is None or rank_key > best_key:
            best_key = rank_key
            best_split = (b0, b1, b2)
            best_choices = choices
            best_capped = (c0, c1, c2)
            best_raw = (r0, r1, r2)
            best_shortfall = shortfall

    res = {
        "biz_split": best_split,
        "biz_choices": best_choices,
        "capped_stats": best_capped,
        "raw_stats": best_raw,
        "effective_total": sum(best_capped),
        "overflow_loss": sum(best_raw[i] - best_capped[i] for i in range(3)),
        "shortfall": best_shortfall,
        "exam_passed": best_shortfall == 0,
    }
    if biz_cache is not None or len(_BIZ_CACHE) < 16384:
        target_cache[cache_key] = res
    return res


def allocate_business_stats_with_thresholds(
    pre_stats: Tuple[int, int, int],
    exam_lines: Tuple[int, int, int],
    threshold_checks: List[Tuple[int, int, bool]],
) -> Optional[dict]:
    p0, p1, p2 = pre_stats
    best_key = None
    best_res = None
    for (b0, b1, b2), choices in UNIQUE_BIZ_SPLITS:
        r0, r1, r2 = p0 + b0, p1 + b1, p2 + b2
        raw_st = (r0, r1, r2)
        ok = True
        for t_slot, t_min, t_forced in threshold_checks:
            if (raw_st[t_slot] >= t_min) != t_forced:
                ok = False
                break
        if not ok:
            continue
        c0 = STAT_CAP if r0 > STAT_CAP else r0
        c1 = STAT_CAP if r1 > STAT_CAP else r1
        c2 = STAT_CAP if r2 > STAT_CAP else r2
        eff_sum = c0 + c1 + c2
        overflow = (r0 - c0) + (r1 - c1) + (r2 - c2)
        shortfall = (
            max(0, exam_lines[0] - c0)
            + max(0, exam_lines[1] - c1)
            + max(0, exam_lines[2] - c2)
        )
        exam_passed = 1 if shortfall == 0 else 0
        rank_key = (exam_passed, eff_sum, -shortfall, -overflow, c0, c1, c2)
        if best_key is None or rank_key > best_key:
            best_key = rank_key
            best_res = {
                "biz_split": (b0, b1, b2),
                "biz_choices": choices,
                "capped_stats": (c0, c1, c2),
                "raw_stats": raw_st,
                "effective_total": eff_sum,
                "overflow_loss": overflow,
                "shortfall": shortfall,
                "exam_passed": shortfall == 0,
            }
    return best_res


def compile_and_verify_cards(cards: list):
    """预编译全部卡片公式，提取各破数百分比 pct 并验证对 B11/B12/B13 为纯线性关系。"""
    compiled = {}
    pct_table = {}
    rv_zero = {f"B{i}": (4 if i == 49 else 10) for i in range(11, 51)}
    rv_zero["B11"] = rv_zero["B12"] = rv_zero["B13"] = 0
    rv_1000 = dict(rv_zero)
    rv_1000["B11"] = rv_1000["B12"] = rv_1000["B13"] = 1000

    verified = 0
    total = 0
    for c in cards:
        cid = c["id"]
        compiled[cid] = {}
        pct_table[cid] = {}
        for mode in ("noItem", "withItem"):
            compiled[cid][mode] = {}
            for lb in range(5):
                codes = [
                    compile(expr, f"<card_{cid}_{mode}_{lb}_s{i}>", "eval")
                    for i, expr in enumerate(c["exprs"][mode][str(lb)])
                ]
                compiled[cid][mode][lb] = codes
                if mode == "noItem":
                    pcts = []
                    for si, expr in enumerate(c["exprs"]["noItem"][str(lb)]):
                        m = re.search(r"([0-9.]+)\s*\*\s*R\['B1[123]'\]", expr)
                        pct = round(float(m.group(1)) * 100.0, 4) if m else 0.0
                        pcts.append(pct)
                        # 验证线性性
                        env0 = {"R": rv_zero, "calc_seika": False, "calc_item": False, "math": math}
                        env1 = {"R": rv_1000, "calc_seika": False, "calc_item": False, "math": math}
                        v0 = int(eval(codes[si], {"__builtins__": {}}, env0))
                        v1 = int(eval(codes[si], {"__builtins__": {}}, env1))
                        total += 1
                        if abs((v1 - v0) - round(pct * 10.0)) <= 1:
                            verified += 1
                        else:
                            raise ValueError(f"卡片百分比非线性校验失败: {c['rawName']} lb={lb} slot={si+1}: diff={v1-v0}, pct={pct}")
                    pct_table[cid][lb] = tuple(pcts)
    return compiled, pct_table, verified, total


@dataclass
class HIFRouteConfig:
    name: str
    slot_attrs: Tuple[int, int, int]
    idol_plan: int
    sp_seq: Tuple[int, ...] = (1, 1, 1, 1, 1, 1, 2, 2)
    exam_targets: Tuple[int, int, int] = (0, 0, 0)  # (选拔1, 选拔2, 选拔3) 分配给 0/1/2 属
    exam1_ratio: Optional[Tuple[float, float, float]] = None
    exam2_ratio: Optional[Tuple[float, float, float]] = None
    exam3_ratio: Optional[Tuple[float, float, float]] = None
    normal_trains: Tuple[int, int, int] = (0, 0, 0)
    ssr_pick: int = 10
    consult_count: int = 3
    supply_count: int = 2
    outing_count: int = 3
    special_count: int = 1
    business_count: int = 6
    delete_count: int = 6
    rest_count: int = 0
    consult_drinks: int = 16
    sp20_count: int = 4
    base_drinks: int = 34
    calc_item: bool = True
    calc_seika: bool = False
    path_example: str = ""
    extra_actions: Dict[str, int] = field(default_factory=dict)

    def build_base_route_vars(self, extra_drinks: int = 0, b11: float = 0, b12: float = 0, b13: float = 0) -> Dict[str, float]:
        r = dict(BASE_HIF_ACTIONS)
        r["B44"] = self.ssr_pick
        r["B33"] = self.consult_count
        r["B34"] = self.supply_count
        r["B31"] = self.outing_count
        r["B46"] = self.special_count
        r["B41"] = self.special_count * 4
        r["B35"] = self.delete_count
        r["B32"] = self.rest_count
        r["B39"] = self.consult_drinks
        r["B49"] = self.sp20_count
        for k, v in self.extra_actions.items():
            if (
                k in ALLOWED_ACTION_OVERRIDE_KEYS
                and not isinstance(v, bool)
                and isinstance(v, (int, float))
                and math.isfinite(v)
                and v >= 0
            ):
                r[k] = v
        r["B30"] = self.business_count
        r["B40"] = self.base_drinks + extra_drinks

        r["B11"], r["B12"], r["B13"] = b11, b12, b13
        sp1 = sum(1 for x in self.sp_seq[:8] if x == 1)
        sp2 = sum(1 for x in self.sp_seq[:8] if x == 2)
        sp3 = sum(1 for x in self.sp_seq[:8] if x == 3)
        n1, n2, n3 = self.normal_trains
        r["B15"], r["B16"], r["B14"] = sp1, n1, sp1 + n1
        r["B18"], r["B19"], r["B17"] = sp2, n2, sp2 + n2
        r["B21"], r["B22"], r["B20"] = sp3, n3, sp3 + n3
        return r


def get_exam_events_from_cfg(cfg: HIFRouteConfig) -> Tuple[Tuple[int, ...], Tuple[int, ...], Tuple[int, ...]]:
    """构造选拔 1/2/3 对三属的 3 次蓝字事件列表。"""
    ev = [[20, 80, 100], [20, 80, 100], [20, 80, 100]]
    ratios = [cfg.exam1_ratio, cfg.exam2_ratio, cfg.exam3_ratio]
    for idx in range(3):
        alloc_val = EXAM_ALLOC_VALS[idx]
        if ratios[idx] is not None:
            for s in range(3):
                ev[s][idx] += math.floor(alloc_val * ratios[idx][s] / 100.0)
        else:
            t = cfg.exam_targets[idx]
            ev[t][idx] += alloc_val
    return (tuple(ev[0]), tuple(ev[1]), tuple(ev[2]))


def get_sp_events_from_seq(sp_seq: Tuple[int, ...]) -> Tuple[Tuple[int, ...], Tuple[int, ...], Tuple[int, ...]]:
    ev = [[], [], []]
    for w, pick in enumerate(sp_seq[:8]):
        pri, sec = SP_PRIMARY_BONUS[w], SP_OTHER_BONUS[w]
        if pick == 1:
            ev[0].append(pri)
            ev[1].append(sec)
        elif pick == 2:
            ev[1].append(pri)
            ev[0].append(sec)
        else:
            ev[2].append(pri)
            ev[1].append(sec)
    return (tuple(ev[0]), tuple(ev[1]), tuple(ev[2]))


def estimate_final_stats_exact(
    real_stats: dict,
    slot_attrs: Tuple[int, int, int],
    sp_events: Tuple[Tuple[int, ...], Tuple[int, ...], Tuple[int, ...]],
    exam_events: Tuple[Tuple[int, ...], Tuple[int, ...], Tuple[int, ...]],
    sup_pct_sum: Tuple[float, float, float],
    sup_flat_sum: Tuple[int, int, int],
    round1_wan: float,
    round2_wan: float,
    star: int,
    mem_pct: Tuple[float, float, float],
    mem_flat: Tuple[int, int, int],
    min_eff_prune: int = -1,
    hif_global_pct: float = HIF_GLOBAL_PCT_BONUS,
    hif_global_flat: int = HIF_GLOBAL_FLAT_BONUS,
    exam_lines: Tuple[int, int, int] = HIF_EXAM_LINES_MONO,
    require_pass_prune: bool = False,
) -> Optional[dict]:
    """
    11 次蓝字事件（8 次 SP + 3 次选拔）逐次 floor 舍去小数结算 + 营业 900 红字精确分配 + 3200 截断。
    当预估最大可能有效三维 < min_eff_prune 时提前剪枝返回 None。
    """
    pre_list = [0, 0, 0]
    blue_gain_list = [0, 0, 0]
    total_pct_list = [0.0, 0.0, 0.0]

    for s in range(3):
        attr = slot_attrs[s]
        k = ATTR_KEYS[attr]
        total_pct = round(real_stats[f"{k}Rate"] + hif_global_pct + mem_pct[s] + sup_pct_sum[s], 4)
        total_pct_list[s] = round(total_pct, 2)
        cache_key = (exam_events[s], sp_events[s], total_pct)
        bg = _BLUE_GAIN_CACHE.get(cache_key)
        if bg is None:
            mult = 1.0 + total_pct / 100.0
            bg = 0
            for ev in exam_events[s]:
                if ev > 0:
                    bg += math.floor(ev * mult + 1e-9)
            for ev in sp_events[s]:
                if ev > 0:
                    bg += math.floor(ev * mult + 1e-9)
            _BLUE_GAIN_CACHE[cache_key] = bg
        blue_gain_list[s] = bg
        pre_list[s] = real_stats[k] + hif_global_flat + mem_flat[s] + bg + sup_flat_sum[s]

    pre_stats = tuple(pre_list)
    c0 = STAT_CAP if pre_stats[0] > STAT_CAP else pre_stats[0]
    c1 = STAT_CAP if pre_stats[1] > STAT_CAP else pre_stats[1]
    c2 = STAT_CAP if pre_stats[2] > STAT_CAP else pre_stats[2]
    min_gap_before_biz = (
        max(0, exam_lines[0] - c0)
        + max(0, exam_lines[1] - c1)
        + max(0, exam_lines[2] - c2)
    )
    if require_pass_prune and min_eff_prune > 0:
        if min_gap_before_biz > 900:
            return None
        rem_cap = (STAT_CAP - c0) + (STAT_CAP - c1) + (STAT_CAP - c2)
        upper_bound = c0 + c1 + c2 + (900 if rem_cap >= 900 else rem_cap)
        if upper_bound < min_eff_prune:
            return None
    elif (not require_pass_prune) and min_eff_prune > 0 and min_gap_before_biz > 900:
        rem_cap = (STAT_CAP - c0) + (STAT_CAP - c1) + (STAT_CAP - c2)
        upper_bound = c0 + c1 + c2 + (900 if rem_cap >= 900 else rem_cap)
        if upper_bound < min_eff_prune:
            return None

    biz = allocate_business_stats(pre_stats, exam_lines=exam_lines)
    rating = calc_hif_rating(biz["effective_total"], round1_wan, round2_wan, star)
    return {
        "pre_stats": pre_stats,
        "blue_gain": tuple(blue_gain_list),
        "total_pct": tuple(total_pct_list),
        "sup_pct_sum": sup_pct_sum,
        "sup_flat_sum": sup_flat_sum,
        "biz_split": biz["biz_split"],
        "biz_choices": biz["biz_choices"],
        "raw_stats": biz["raw_stats"],
        "capped_stats": biz["capped_stats"],
        "effective_total": biz["effective_total"],
        "overflow_loss": biz["overflow_loss"],
        "shortfall": biz["shortfall"],
        "exam_passed": biz["exam_passed"],
        "rating": rating,
    }


def eval_cards_flat_and_pct(
    cards: list,
    compiled,
    pct_table,
    cfg: HIFRouteConfig,
    box_lbs: Optional[Dict[str, int]],
    no_pollution: bool,
    locked_ids: set,
    banned_ids: set,
    extra_drinks: int,
    b40_dep_ids: Optional[set] = None,
):
    """在固定 (行动组合, sp1_count, extra_drinks) 下预计算每张卡不受 B11..B13 影响的纯固值 flat_score 与 pct。"""
    rv_zero = cfg.build_base_route_vars(extra_drinks=extra_drinks, b11=0, b12=0, b13=0)
    by_attr_pool: Dict[int, List[dict]] = {1: [], 2: [], 3: []}
    attr_has_b40: Dict[int, bool] = {1: False, 2: False, 3: False}
    attr_all_owned_max: Dict[int, bool] = {1: True, 2: True, 3: True}
    attr_to_slot = {cfg.slot_attrs[s]: s for s in range(3)}

    for c in cards:
        if c["id"] in banned_ids:
            continue
        if c["plan"] != 0 and c["plan"] != cfg.idol_plan:
            continue
        if no_pollution and c["pollution"] == 1 and c["id"] not in locked_ids:
            continue
        s_idx = attr_to_slot[c["attr"]]
        if box_lbs is None:
            lb = 4
        else:
            raw_lb = box_lbs.get(c["supportKey"], -1)
            lb = raw_lb if (isinstance(raw_lb, int) and not isinstance(raw_lb, bool) and 0 <= raw_lb <= 4) else -1
        use_item = False if c["isMiniDrink"] else cfg.calc_item
        mode = "withItem" if use_item else "noItem"
        depends_b40 = (c["id"] in b40_dep_ids) if b40_dep_ids is not None else ("B40" in (c.get("deps") or ()))
        if depends_b40:
            attr_has_b40[c["attr"]] = True
        if lb < 4:
            attr_all_owned_max[c["attr"]] = False

        env_zero = {"R": rv_zero, "calc_seika": cfg.calc_seika, "calc_item": use_item, "math": math}
        self_flat = int(eval(compiled[c["id"]][mode][lb][s_idx], {"__builtins__": {}}, env_zero)) if lb >= 0 else 0
        max_flat = int(eval(compiled[c["id"]][mode][4][s_idx], {"__builtins__": {}}, env_zero))
        self_pct = pct_table[c["id"]][lb][s_idx] if lb >= 0 else 0.0
        max_pct = pct_table[c["id"]][4][s_idx]

        by_attr_pool[c["attr"]].append({
            "card": c,
            "lb": lb,
            "use_item": use_item,
            "mode": mode,
            "s_idx": s_idx,
            "depends_b40": depends_b40,
            "owned": lb >= 0,
            "is_sp": c["isSp"] == 1,
            "locked": c["id"] in locked_ids,
            "self_flat": self_flat,
            "max_flat": max_flat,
            "self_pct": self_pct,
            "max_pct": max_pct,
        })
    return rv_zero, by_attr_pool, attr_has_b40, attr_all_owned_max


def clone_pool_with_updated_b40(
    compiled,
    base_pool: Dict[int, List[dict]],
    attr_has_b40: Dict[int, bool],
    cfg: HIFRouteConfig,
    extra_drinks: int,
):
    rv_zero = cfg.build_base_route_vars(extra_drinks=extra_drinks, b11=0, b12=0, b13=0)
    next_pool: Dict[int, List[dict]] = {1: base_pool[1], 2: base_pool[2], 3: base_pool[3]}
    for attr in (1, 2, 3):
        if not attr_has_b40[attr]:
            continue
        out = []
        for it in base_pool[attr]:
            if not it["depends_b40"]:
                out.append(it)
            else:
                cid = it["card"]["id"]
                mode = it["mode"]
                lb = it["lb"]
                s_idx = it["s_idx"]
                env_zero = {"R": rv_zero, "calc_seika": cfg.calc_seika, "calc_item": it["use_item"], "math": math}
                self_flat = int(eval(compiled[cid][mode][lb][s_idx], {"__builtins__": {}}, env_zero)) if lb >= 0 else 0
                max_flat = int(eval(compiled[cid][mode][4][s_idx], {"__builtins__": {}}, env_zero))
                out.append({**it, "self_flat": self_flat, "max_flat": max_flat})
        next_pool[attr] = out
    return rv_zero, next_pool


def pick_best_color_at_blue(
    pool: List[dict],
    need: int,
    min_sp: int,
    allow_borrow: bool,
    extra_must_ids: set,
    blue_approx: float,
    sorted_by_max: Optional[List[dict]] = None,
):
    if need < min_sp:
        return None
    if need == 0:
        return [] if not extra_must_ids else None
    locked_items = [x for x in pool if x["locked"]]
    extra_must_items = [x for x in pool if x["card"]["id"] in extra_must_ids]
    if len(extra_must_items) != len(extra_must_ids):
        return None
    required_ids = {x["card"]["id"] for x in locked_items} | set(extra_must_ids)

    best_total = -float("inf")
    best_picks = None

    borrow_candidates: List[Optional[int]] = [None]
    if allow_borrow:
        ordered = (
            sorted_by_max
            if sorted_by_max is not None
            else sorted(pool, key=lambda x: x["max_flat"] + blue_approx * x["max_pct"] / 100.0, reverse=True)
        )
        non_max_limit = need + 6
        borrow_ids: set = set()
        non_max_cnt = 0
        for x in ordered:
            if non_max_cnt >= non_max_limit:
                break
            if x["lb"] < 4:
                borrow_ids.add(x["card"]["id"])
                non_max_cnt += 1
        if min_sp > 0:
            sp_limit = min_sp + 3
            sp_cnt = 0
            for x in ordered:
                if sp_cnt >= sp_limit:
                    break
                if x["is_sp"] and x["lb"] < 4:
                    borrow_ids.add(x["card"]["id"])
                    sp_cnt += 1
        borrow_ids |= {x["card"]["id"] for x in locked_items} | set(extra_must_ids)
        if not borrow_ids:
            borrow_ids = {x["card"]["id"] for x in ordered[:non_max_limit]}
        borrow_candidates = sorted(borrow_ids)

    for b_id in borrow_candidates:
        entries = []
        for x in pool:
            is_b = (x["card"]["id"] == b_id)
            if not is_b and not x["owned"]:
                continue
            fl = x["max_flat"] if is_b else x["self_flat"]
            pc = x["max_pct"] if is_b else x["self_pct"]
            approx_val = fl + blue_approx * pc / 100.0
            must = x["locked"] or (x["card"]["id"] in extra_must_ids)
            entries.append((approx_val, fl, pc, x["is_sp"], must, x, is_b))

        must_list = [e for e in entries if e[4]]
        if {e[5]["card"]["id"] for e in must_list} != required_ids or len(must_list) > need:
            continue
        rem_need = need - len(must_list)
        must_sp = sum(1 for e in must_list if e[3])
        need_more_sp = max(0, min_sp - must_sp)
        if need_more_sp > rem_need:
            continue

        opt_sp = sorted([e for e in entries if not e[4] and e[3]], key=lambda z: z[0], reverse=True)
        opt_non = sorted([e for e in entries if not e[4] and not e[3]], key=lambda z: z[0], reverse=True)

        if len(opt_sp) < need_more_sp or len(opt_sp) + len(opt_non) < rem_need:
            continue

        chosen = list(must_list) + opt_sp[:need_more_sp]
        rest_pool = sorted(opt_sp[need_more_sp:] + opt_non, key=lambda z: z[0], reverse=True)
        chosen.extend(rest_pool[: (rem_need - need_more_sp)])

        if b_id is not None and not any(e[6] for e in chosen):
            continue

        total = sum(e[0] for e in chosen)
        if total > best_total:
            best_total = total
            best_picks = chosen

    return best_picks


BASE_PAIR_PROBES = (
    (450.0, 1200.0, 200.0),
    (850.0, 850.0, 200.0),
    (1350.0, 550.0, 200.0),
    (1750.0, 350.0, 420.0),
)


def get_blue_probes_for_pair(pair: Tuple[int, int]):
    sA, sB = pair if pair else (0, 1)
    if sA == 0 and sB == 1:
        return BASE_PAIR_PROBES
    sC = 3 - sA - sB
    probes = []
    for a, b, c in BASE_PAIR_PROBES:
        arr = [0.0, 0.0, 0.0]
        arr[sA] = a
        arr[sB] = b
        arr[sC] = max(c, 420.0) if sC == 1 else c
        probes.append(tuple(arr))
    return tuple(probes)


def generate_candidate_decks_for_ratio(
    cfg: HIFRouteConfig,
    ratio_name: str,
    slot_counts: Tuple[int, int, int],
    by_attr_pool: Dict[int, List[dict]],
    forced_drink_specs: list,
    min_sp_by_slot: Tuple[int, int, int],
    banned_ids: set,
    color_pick_cache_by_attr: Optional[Dict[int, dict]] = None,
    sorted_max_cache_by_attr: Optional[Dict[int, dict]] = None,
    attr_all_owned_max: Optional[Dict[int, bool]] = None,
    blue_probes=BASE_PAIR_PROBES,
    forced_extra_cards: Optional[list] = None,
):
    """在多个蓝字基准档位提取不重复的最优候选卡组，覆盖高百分比与高固值权衡。"""
    extra_must_by_attr: Dict[int, set] = {1: set(), 2: set(), 3: set()}
    for item in forced_drink_specs:
        card = item.get("card")
        attr = card["attr"] if card else 0
        if (
            not card
            or card["id"] in banned_ids
            or not any(x["card"]["id"] == card["id"] for x in by_attr_pool.get(attr, []))
        ):
            return []
        extra_must_by_attr[attr].add(card["id"])
    for card in (forced_extra_cards or ()):
        attr = card["attr"] if card else 0
        if (
            not card
            or card["id"] in banned_ids
            or not any(x["card"]["id"] == card["id"] for x in by_attr_pool.get(attr, []))
        ):
            return []
        extra_must_by_attr[attr].add(card["id"])

    for s_idx, cnt in enumerate(slot_counts):
        attr = cfg.slot_attrs[s_idx]
        if cnt < len(extra_must_by_attr[attr]) or cnt < min_sp_by_slot[s_idx]:
            return []
        if sum(1 for item in by_attr_pool[attr] if item["locked"]) > cnt:
            return []

    borrow_attr_choices: List[Optional[int]] = [None] + [
        cfg.slot_attrs[s]
        for s in range(3)
        if slot_counts[s] > 0 and not (attr_all_owned_max and attr_all_owned_max.get(cfg.slot_attrs[s]))
    ]
    seen_decks = {}

    for blues in blue_probes:
        for b_attr in borrow_attr_choices:
            slot_results = []
            sup_pct = [0.0, 0.0, 0.0]
            sup_flat = [0, 0, 0]
            borrowed_info = None
            ok = True

            for s_idx, cnt in enumerate(slot_counts):
                attr = cfg.slot_attrs[s_idx]
                ex_must = extra_must_by_attr[attr]
                allow_b = b_attr == attr
                ckey = (s_idx, cnt, min_sp_by_slot[s_idx], allow_b, frozenset(ex_must), blues[s_idx])
                attr_cache = color_pick_cache_by_attr[attr] if color_pick_cache_by_attr is not None else None
                if attr_cache is not None and ckey in attr_cache:
                    picks = attr_cache[ckey]
                else:
                    sorted_max = None
                    if allow_b and sorted_max_cache_by_attr is not None:
                        s_cache = sorted_max_cache_by_attr[attr]
                        sorted_max = s_cache.get(blues[s_idx])
                        if sorted_max is None:
                            sorted_max = sorted(
                                by_attr_pool[attr],
                                key=lambda x: x["max_flat"] + blues[s_idx] * x["max_pct"] / 100.0,
                                reverse=True,
                            )
                            s_cache[blues[s_idx]] = sorted_max
                    picks = pick_best_color_at_blue(
                        pool=by_attr_pool[attr],
                        need=cnt,
                        min_sp=min_sp_by_slot[s_idx],
                        allow_borrow=allow_b,
                        extra_must_ids=ex_must,
                        blue_approx=blues[s_idx],
                        sorted_by_max=sorted_max,
                    )
                    if attr_cache is not None:
                        attr_cache[ckey] = picks
                if picks is None:
                    ok = False
                    break
                for _, fl, pc, is_sp, _, x, is_b in picks:
                    sup_flat[s_idx] += fl
                    sup_pct[s_idx] = round(sup_pct[s_idx] + pc, 4)
                    sk = x["card"].get("supportKey")
                    slot_results.append({
                        "id": x["card"]["id"],
                        "supportKey": sk,
                        "slot": s_idx + 1,
                        "attr": attr,
                        "rawName": x["card"]["rawName"],
                        "jpName": x["card"]["jpName"],
                        "isSp": is_sp,
                        "lb": 4 if is_b else x["lb"],
                        "use_item": x["use_item"],
                        "flat": fl,
                        "pct": pc,
                        "borrowed": is_b,
                        "isMiniDrink": x["card"]["isMiniDrink"],
                        "isTrifold": sk == TRIFOLD_SUPPORT_KEY,
                        "isBigDrink": sk in (BIG_DRINK_SUPPORT_KEY, LOGIC_BIG_DRINK_SUPPORT_KEY),
                        "isDrinkItemCard": sk in DRINK_SPEC_BY_KEY,
                        "itemNote": x["card"]["itemNote"],
                    })
                    if is_b:
                        borrowed_info = f"【借】{x['card']['rawName']} (放{ATTR_SHORT[attr]}/第{s_idx+1}属)"
            if not ok:
                continue

            deck_key = tuple(sorted((it["slot"], it["id"], it["borrowed"]) for it in slot_results))
            if deck_key not in seen_decks:
                seen_decks[deck_key] = {
                    "ratio": ratio_name,
                    "slot_counts": slot_counts,
                    "cards": slot_results,
                    "sup_pct": tuple(sup_pct),
                    "sup_flat": tuple(sup_flat),
                    "borrowed": borrowed_info or "无(自持最优)",
                }
    return list(seen_decks.values())


def get_base_idol_key(idol: dict) -> str:
    if not isinstance(idol, dict):
        return ""
    raw = (
        idol.get("baseIdolKey")
        or (str(idol["idolCardId"]).removeprefix("i_card-") if idol.get("idolCardId") else "")
        or idol.get("key")
        or ""
    )
    clean = str(raw).strip().lower()
    m = re.match(r"^([a-z0-9]+-[123]-\d{3})", clean)
    return m.group(1) if m else clean


def get_train_bonus(idol: dict) -> int:
    base_key = get_base_idol_key(idol)
    if base_key == "hrnm-3-002":
        return 20
    if base_key == "kllj-3-005":
        return 25
    ch = idol.get("character", "") if isinstance(idol, dict) else ""
    return 20 if ch in TRAIN_20_CHARS else 25


def get_idol_potential3_bonus(idol: dict) -> dict:
    if isinstance(idol, dict):
        p3 = idol.get("potential3")
        if (
            isinstance(p3, dict)
            and isinstance(p3.get("voRate"), (int, float))
            and isinstance(p3.get("daRate"), (int, float))
            and isinstance(p3.get("viRate"), (int, float))
        ):
            return {
                "voRate": round(max(0.0, float(p3["voRate"])), 1),
                "daRate": round(max(0.0, float(p3["daRate"])), 1),
                "viRate": round(max(0.0, float(p3["viRate"])), 1),
            }
        ch = idol.get("character", "")
        if ch in CHAR_POTENTIAL3_BONUS:
            return dict(CHAR_POTENTIAL3_BONUS[ch])
    return {"voRate": 0.0, "daRate": 0.0, "viRate": 0.0}


def get_idol_real_stats(idol: dict, potential3: bool = False) -> dict:
    if not isinstance(idol, dict):
        base = {"vo": 100, "da": 100, "vi": 100, "voRate": 15.0, "daRate": 15.0, "viRate": 15.0}
    else:
        ch = idol.get("character", "")
        st = idol.get("stats")
        if (
            isinstance(st, dict)
            and isinstance(st.get("vo"), (int, float))
            and isinstance(st.get("da"), (int, float))
            and isinstance(st.get("vi"), (int, float))
            and ch in CHAR_TRUE_END_BONUS
        ):
            te = CHAR_TRUE_END_BONUS[ch]
            train = get_train_bonus(idol)
            base = {
                "vo": int(st["vo"]) + te["vo"] + train,
                "da": int(st["da"]) + te["da"] + train,
                "vi": int(st["vi"]) + te["vi"] + train,
                "voRate": round(float(st.get("voRate") or 0.0) + te["voRate"], 1),
                "daRate": round(float(st.get("daRate") or 0.0) + te["daRate"], 1),
                "viRate": round(float(st.get("viRate") or 0.0) + te["viRate"], 1),
            }
        elif ch in CHAR_BASE_STATS:
            base = dict(CHAR_BASE_STATS[ch])
        elif isinstance(st, dict):
            base = dict(st)
        else:
            base = {"vo": 100, "da": 100, "vi": 100, "voRate": 15.0, "daRate": 15.0, "viRate": 15.0}
    if potential3:
        p3 = get_idol_potential3_bonus(idol)
        base = dict(base)
        base["voRate"] = round(float(base["voRate"]) + p3["voRate"], 1)
        base["daRate"] = round(float(base["daRate"]) + p3["daRate"], 1)
        base["viRate"] = round(float(base["viRate"]) + p3["viRate"], 1)
    return base


def norm_text(s: str) -> str:
    chars = []
    for ch in str(s or ""):
        code = ord(ch)
        if 0xFF01 <= code <= 0xFF5E:
            chars.append(chr(code - 0xFEE0))
        else:
            chars.append(ch)
    half = "".join(chars).lower()
    return re.sub(r"[\s\u3000！!？?・･·「」『』()（）♪♡♥★☆↑↓.,、。~～\-_:：/\\]+", "", half)


def norm_role_text(s: str) -> str:
    t = norm_text(s)
    return "".join(ROLE_CHAR_VARIANTS.get(ch, ch) for ch in t)


def _extract_role_and_plan_from_query(raw_query: str):
    alias_entries = []
    seen = set()
    for code, aliases in CHAR_ALIASES.items():
        for a in aliases:
            na = norm_role_text(a)
            if not na or (code, na) in seen:
                continue
            seen.add((code, na))
            alias_entries.append((code, na, len(na) <= 1))
    alias_entries.sort(key=lambda x: len(x[1]), reverse=True)

    plan_word_map = {}
    for plan, words in PLAN_KEYWORDS.items():
        for w in words:
            plan_word_map[norm_text(w)] = plan

    matched_char = None
    matched_plan = None
    remain_parts = []

    for tk in str(raw_query or "").strip().split():
        nt = norm_text(tk)
        if not nt:
            continue
        rt = norm_role_text(tk)
        if matched_plan is None and nt in plan_word_map:
            matched_plan = plan_word_map[nt]
            continue
        exact_char = next((c for c, na, _ in alias_entries if na == rt), None)
        if matched_char is None and exact_char is not None:
            matched_char = exact_char
            continue

        rest = nt
        role_rest = rt
        changed = True
        while changed:
            changed = False
            if matched_char is None:
                for c, na, is_single in alias_entries:
                    if is_single:
                        continue
                    if role_rest.startswith(na):
                        matched_char = c
                        rest = rest[len(na):]
                        role_rest = role_rest[len(na):]
                        changed = True
                        break
                    if role_rest.endswith(na):
                        matched_char = c
                        rest = rest[:-len(na)]
                        role_rest = role_rest[:-len(na)]
                        changed = True
                        break
                if changed:
                    continue
            if matched_plan is None:
                for pw, p_val in plan_word_map.items():
                    if rest.startswith(pw):
                        matched_plan = p_val
                        rest = rest[len(pw):]
                        role_rest = role_rest[len(pw):]
                        changed = True
                        break
                    if rest.endswith(pw):
                        matched_plan = p_val
                        rest = rest[:-len(pw)]
                        role_rest = role_rest[:-len(pw)]
                        changed = True
                        break
        if rest:
            remain_parts.append(rest)

    return matched_char, matched_plan, "".join(remain_parts)


def resolve_idol(cidol_items: list, query: str, pick_idx: Optional[int] = None):
    clean = str(query or "").strip()
    if not clean:
        raise SystemExit("未指定目标 P 卡或角色。")
    low_key = clean.lower()
    by_key = {it["key"].lower(): it for it in cidol_items if isinstance(it, dict) and it.get("key")}
    if low_key in by_key:
        hit = by_key[low_key]
        if hit.get("isSkinVariant"):
            base = next(
                (x for x in cidol_items if not x.get("isSkinVariant") and x.get("idolCardId") == hit.get("idolCardId")),
                hit,
            )
            return base, [base]
        return hit, [hit]

    matched_char, matched_plan, card_norm = _extract_role_and_plan_from_query(clean)

    def filter_pool(include_skins: bool):
        out = []
        for it in cidol_items:
            if not include_skins and it.get("isSkinVariant"):
                continue
            if matched_char and it.get("character") != matched_char:
                continue
            if matched_plan and it.get("plan") != matched_plan:
                continue
            out.append(it)
        return out

    if card_norm:
        hits = []
        for inc_skin in (False, True):
            pool = filter_pool(inc_skin)
            exact = [
                x for x in pool
                if norm_text(x.get("name", "")) == card_norm or norm_text(x.get("baseName", "")) == card_norm
            ]
            if exact:
                hits = exact
                break
            partial = [
                x for x in pool
                if card_norm in norm_text(x.get("name", "")) or card_norm in norm_text(x.get("baseName", ""))
            ]
            if partial:
                hits = partial
                break
        if not hits:
            raise SystemExit(f"未在 cidol.json 中找到匹配 '{query}' 的 P 卡。")
        if pick_idx is not None:
            return hits[pick_idx], hits
        ssr_hits = [x for x in hits if str(x.get("rarity")) == "3"]
        chosen = ssr_hits[-1] if ssr_hits else hits[-1]
        return chosen, hits

    if matched_char:
        hits = filter_pool(False)
        if not hits and matched_plan:
            pseudo = {
                "key": f"{matched_char}-generic-{matched_plan.lower()}",
                "name": f"{matched_char.upper()} ({matched_plan})",
                "character": matched_char,
                "plan": matched_plan,
                "rarity": "3",
            }
            return pseudo, [pseudo]
        if not hits:
            raise SystemExit(f"未在 cidol.json 中找到匹配 '{query}' 的 P 卡。")
        if pick_idx is not None:
            return hits[pick_idx], hits
        ssr_hits = [
            x for x in hits
            if str(x.get("rarity")) == "3" and get_base_idol_key(x) not in ("hrnm-3-002", "kllj-3-005")
        ] or [x for x in hits if str(x.get("rarity")) == "3"]
        chosen = ssr_hits[-1] if ssr_hits else hits[-1]
        return chosen, hits

    raise SystemExit(f"未在 cidol.json 中找到匹配 '{query}' 的 P 卡。")


def get_idol_attr_profile(idol_or_char) -> Optional[dict]:
    ch = idol_or_char.get("character", "") if isinstance(idol_or_char, dict) else str(idol_or_char or "")
    return CHAR_ATTR_PROFILE.get(ch)


def get_idol_tendency(idol_or_char) -> str:
    prof = get_idol_attr_profile(idol_or_char)
    return prof["tendency"] if prof else "mono"


def get_idol_exam_lines(idol_or_char) -> Tuple[int, int, int]:
    return HIF_EXAM_LINES_BALANCED if get_idol_tendency(idol_or_char) == "balanced" else HIF_EXAM_LINES_MONO


def idol_attr_order(stats_or_idol: dict) -> Tuple[int, int, int]:
    prof = get_idol_attr_profile(stats_or_idol)
    if prof:
        return prof["order"]
    stats = get_idol_real_stats(stats_or_idol) if isinstance(stats_or_idol, dict) and "stats" in stats_or_idol else stats_or_idol
    pairs = [
        (stats["voRate"], stats["vo"], 1),
        (stats["daRate"], stats["da"], 2),
        (stats["viRate"], stats["vi"], 3),
    ]
    pairs.sort(key=lambda x: (x[0], x[1]), reverse=True)
    return tuple(p[2] for p in pairs)


def get_idol_attr_order(idol: dict, real_stats: Optional[dict] = None) -> Tuple[int, int, int]:
    prof = get_idol_attr_profile(idol)
    if prof:
        return prof["order"]
    return idol_attr_order(real_stats or get_idol_real_stats(idol))


VAR_LABELS = {
    "B14": "一属训练", "B15": "一属SP", "B16": "一属通常",
    "B17": "二属训练", "B18": "二属SP", "B19": "二属通常",
    "B20": "三属训练", "B21": "三属SP", "B22": "三属通常",
    "B23": "抓A卡", "B24": "抓M卡", "B25": "抓好调卡", "B26": "抓温存卡", "B27": "抓好印象卡",
    "B28": "A强化", "B29": "M强化", "B30": "营业", "B31": "外出", "B32": "休息",
    "B33": "相谈", "B34": "支给", "B35": "删卡", "B36": "删M卡", "B37": "删A卡",
    "B38": "变卡", "B39": "相谈饮料", "B40": "饮料", "B41": "指导",
    "B42": "抓集中卡", "B43": "抓元气卡", "B44": "抓SSR", "B45": "抓干劲卡",
    "B46": "进特指", "B47": "道具获得", "B48": "试验结束", "B49": "20SP", "B50": "买卡",
}


def explain_card_flat_breakdown(card: dict, lb: int, slot_idx: int, use_item: bool, calc_seika: bool, rv_zero: dict) -> str:
    """利用 AST 拆解卡片不含百分比时的纯固值词条组成 + 卡片百分比。"""
    try:
        env = {"R": rv_zero, "calc_seika": calc_seika, "calc_item": use_item, "math": math}
        ex_no = card["exprs"]["noItem"][str(lb)][slot_idx]
        ex_yes = card["exprs"]["withItem"][str(lb)][slot_idx]
        v_no = int(eval(ex_no, {"__builtins__": {}}, env))
        v_yes = int(eval(ex_yes, {"__builtins__": {}}, env)) if use_item else v_no
        item_delta = v_yes - v_no

        def collect_add_terms(node):
            if isinstance(node, ast.IfExp):
                cond_val = eval(ast.unparse(node.test), {"__builtins__": {}}, env)
                return collect_add_terms(node.body if cond_val else node.orelse)
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "floor":
                return collect_add_terms(node.args[0])
            if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
                r_str = ast.unparse(node.right).strip()
                if r_str in ("1e-09", "1e-9"):
                    return collect_add_terms(node.left)
                return collect_add_terms(node.left) + collect_add_terms(node.right)
            return [node]

        tree = ast.parse(ex_no, mode="eval").body
        terms = collect_add_terms(tree)
        parts = []
        const_vals = []
        pct_str = None
        for t in terms:
            src = ast.unparse(t)
            b_keys = sorted(set(re.findall(r"R\['(B\d+)'\]", src)))
            if any(k in ("B11", "B12", "B13") for k in b_keys):
                m = re.search(r"([0-9.]+)\s*\*\s*R\['B1[123]'\]", src)
                if m:
                    pct_str = f"吃蓝字+{round(float(m.group(1))*100, 2)}%"
                continue
            val = float(eval(src, {"__builtins__": {}}, env))
            if abs(val) < 1e-9:
                continue
            if not b_keys:
                const_vals.append(val)
            else:
                label = "+".join(f"{VAR_LABELS.get(k, k)}({rv_zero[k]})" for k in b_keys)
                parts.append(f"{label}={int(val) if val.is_integer() else round(val, 1)}")
        if len(const_vals) >= 2:
            parts.insert(0, f"基础={int(const_vals[0])}")
            for cv in const_vals[1:]:
                parts.append(f"事件/固定={int(cv)}")
        elif len(const_vals) == 1:
            parts.append(f"事件/基础={int(const_vals[0])}")
        if item_delta:
            parts.append(f"道具=+{item_delta}")
        elif card["isMiniDrink"]:
            parts.append("道具=Da SP后+2饮料")
        if pct_str:
            parts.append(pct_str)
        return " | ".join(parts)
    except Exception:
        return ""


def format_slot_ratio(slot_attrs: Tuple[int, int, int], slot_counts: Tuple[int, int, int]) -> str:
    parts = [f"{slot_counts[i]}{ATTR_SHORT[slot_attrs[i]]}" for i in range(3) if slot_counts[i] > 0]
    return " / ".join(parts)


def build_exam_variants(
    cfg: HIFRouteConfig,
    scan_routes: bool = True,
    exam_attr_locks: Optional[Tuple[int, int, int]] = None,
) -> List[dict]:
    """支持单锁某一次或多次选拔（按比例或按颜色），其余未锁定选拔在 scan_routes 时保持自由寻优。"""
    ratios = [cfg.exam1_ratio, cfg.exam2_ratio, cfg.exam3_ratio]
    per_exam_options = []
    for idx in range(3):
        alloc_val = EXAM_ALLOC_VALS[idx]
        r_tuple = ratios[idx]
        if r_tuple is not None:
            adds = tuple(math.floor(alloc_val * r_tuple[s] / 100.0) for s in range(3))
            # 若恰好 100% 全给某一槽位则标记该槽位，否则记 -1 表示混合比例
            tgt = next((s for s in range(3) if r_tuple[s] == 100.0 and sum(r_tuple) == 100.0), -1)
            per_exam_options.append([(tgt, adds)])
            continue
        locked_attr = exam_attr_locks[idx] if exam_attr_locks and idx < len(exam_attr_locks) else 0
        if locked_attr in (1, 2, 3):
            s_lock = cfg.slot_attrs.index(locked_attr)
            adds = tuple(alloc_val if s == s_lock else 0 for s in range(3))
            per_exam_options.append([(s_lock, adds)])
            continue
        if scan_routes:
            opts = []
            for s_pick in (0, 1, 2):
                adds = tuple(alloc_val if s == s_pick else 0 for s in range(3))
                opts.append((s_pick, adds))
            per_exam_options.append(opts)
        else:
            t_def = cfg.exam_targets[idx]
            adds = tuple(alloc_val if s == t_def else 0 for s in range(3))
            per_exam_options.append([(t_def, adds)])

    variants = []
    for opt0, opt1, opt2 in itertools.product(per_exam_options[0], per_exam_options[1], per_exam_options[2]):
        ev0 = (EXAM_FIXED[0] + opt0[1][0], EXAM_FIXED[1] + opt1[1][0], EXAM_FIXED[2] + opt2[1][0])
        ev1 = (EXAM_FIXED[0] + opt0[1][1], EXAM_FIXED[1] + opt1[1][1], EXAM_FIXED[2] + opt2[1][1])
        ev2 = (EXAM_FIXED[0] + opt0[1][2], EXAM_FIXED[1] + opt1[1][2], EXAM_FIXED[2] + opt2[1][2])
        variants.append({
            "targets": (opt0[0], opt1[0], opt2[0]),
            "events": (ev0, ev1, ev2),
        })
    return variants


def print_solution(
    idx: int,
    sol: dict,
    real_stats: dict,
    slot_attrs: Tuple[int, int, int],
    mem_pct: Tuple[float, float, float],
    cards_by_id: dict,
    calc_seika: bool,
    show_detail: bool = False,
    hif_global_pct: float = HIF_GLOBAL_PCT_BONUS,
    hif_global_flat: int = HIF_GLOBAL_FLAT_BONUS,
):
    deck = sol["deck"]
    est = sol["est"]
    rat = est["rating"]
    cfg = sol["cfg"]
    sp_seq = sol["sp_seq"]
    exam_targets = sol["exam_targets"]
    tags = []
    breakdown = sol.get("drink_breakdown")
    if breakdown:
        for item in breakdown:
            lbl = item.get("label") or DRINK_SPEC_BY_KEY.get(item.get("supportKey", ""), {}).get("label") or item.get("supportKey", "")
            tags.append(f"{lbl}+{item['drinks']}瓶")
    else:
        if deck["mini_drink_active"]:
            tags.append(f"小饮料+{sol['mini_drinks']}瓶")
        if deck.get("trifold_drink_active"):
            tags.append(f"三折叠+{sol.get('trifold_drinks', 2)}瓶")
        if deck.get("big_drink_active"):
            tags.append(f"大饮料+{sol.get('big_drinks', 4)}瓶")
    tag = f" [{' / '.join(tags)}]" if tags else ""

    sp_c = sol.get("sp_counts") or (
        sum(1 for x in sp_seq if x == 1),
        sum(1 for x in sp_seq if x == 2),
        sum(1 for x in sp_seq if x == 3),
    )
    sp_desc = "+".join(f"{ATTR_SHORT[slot_attrs[i]]}{sp_c[i]}" for i in range(3) if sp_c[i] > 0)
    color_ratio = format_slot_ratio(slot_attrs, deck["slot_counts"])
    print(f"\n[{idx}] 路线: {sp_desc} SP | {sol['act_label']} | 配比: {color_ratio} ({deck['ratio']}){tag}")
    print(
        f"    HIF总评分: {rat['finalRating']} (属性分{rat['statScore']} + 星耀{rat['starScore']:.1f} + 本战1:{rat['round1Score']:.0f} + 本战2:{rat['round2Score']:.0f} - 2000)"
    )
    print(
        f"    有效三维总和(截断{STAT_CAP}): {est['effective_total']} | "
        f"S卡固值 {sum(est['sup_flat_sum'])} + 蓝字逐次舍去增益 {sum(est['blue_gain'])} | 营业红字 900 | 溢出浪费 {est['overflow_loss']}"
    )

    sp_sub_seq = sol.get("sp_sub_seq")
    if sp_sub_seq and len(sp_sub_seq) == len(sp_seq):
        sp_plan = "/".join(
            f"{day}{ATTR_SHORT[slot_attrs[p - 1]]}+{ATTR_SHORT[slot_attrs[q - 1]]}"
            for day, p, q in zip(SP_DAYS, sp_seq, sp_sub_seq)
        )
    else:
        sp_plan = "/".join(f"{day}{ATTR_SHORT[slot_attrs[p - 1]]}" for day, p in zip(SP_DAYS, sp_seq))
    print(f"    8天SP具体走法: {sp_plan}")
    exam_labels = [("一测(80)", cfg.exam1_ratio, exam_targets[0]), ("二测(200)", cfg.exam2_ratio, exam_targets[1]), ("三测(220)", cfg.exam3_ratio, exam_targets[2])]
    exam_parts = []
    for lbl, r_custom, tgt in exam_labels:
        if tgt in (0, 1, 2):
            exam_parts.append(f"{lbl}→{ATTR_SHORT[slot_attrs[tgt]]}")
        elif r_custom is not None:
            exam_parts.append(f"{lbl}→比例({r_custom[0]:g}/{r_custom[1]:g}/{r_custom[2]:g})")
        else:
            exam_parts.append(f"{lbl}→自定义")
    print(f"    3次选拔控分分配: {' / '.join(exam_parts)}")

    biz_plan = "/".join(f"{day}{ATTR_SHORT[slot_attrs[s]]}" for day, s in zip(BIZ_DAYS, est["biz_choices"]))
    print(f"    营业6天建议选色: {biz_plan}  (分属累计: " + "/".join(f"{ATTR_SHORT[slot_attrs[i]]}+{est['biz_split'][i]}" for i in range(3)) + ")")
    if cfg.path_example:
        print(f"    自由日走法示例: {cfg.path_example}")
    print(f"    借卡推荐: {deck['borrowed']}")

    sol_mem_pct = sol.get("mem_pct") if sol.get("mem_pct") is not None else mem_pct
    sol_mem_flat = sol.get("mem_flat")
    mem_mode_lbl = "自动择优回忆" if sol.get("auto_memory") else "指定回忆"
    mem_desc_parts = []
    for s_idx, attr in enumerate(slot_attrs):
        mp_v = round(float(sol_mem_pct[s_idx]), 2)
        mf_raw = sol_mem_flat[s_idx] if sol_mem_flat is not None else 0
        mf_v = round(float(mf_raw), 2)
        sub_p = []
        if mp_v != 0:
            sub_p.append(f"{mp_v:+g}%")
        if mf_v != 0:
            sub_p.append(f"{mf_v:+g}固")
        mem_desc_parts.append(f"{ATTR_SHORT[attr]}{'/'.join(sub_p) if sub_p else '0%'}")
    print(f"    {mem_mode_lbl}: {' / '.join(mem_desc_parts)}")

    print("    三属性面板与百分比构成（已按11次蓝字逐次floor舍去小数）:")
    for s_idx, attr in enumerate(slot_attrs):
        k = ATTR_KEYS[attr]
        ch_r = real_stats[f"{k}Rate"]
        sup_r = round(est["sup_pct_sum"][s_idx], 2)
        tot_r = est["total_pct"][s_idx]
        raw_v = est["raw_stats"][s_idx]
        cap_v = est["capped_stats"][s_idx]
        exam_lines = sol.get("exam_lines") or HIF_EXAM_LINES_MONO
        tendency_zh = "均衡" if sol.get("tendency") == "balanced" else "单极"
        line = exam_lines[s_idx]
        warn = " ⚠️溢出归0!" if raw_v > STAT_CAP else (f" ⚠️未达{tendency_zh}线({line})" if cap_v < line else "")
        mf_s = round(float(sol_mem_flat[s_idx]), 2) if sol_mem_flat is not None else 0.0
        mf_note = f" / 忆固{mf_s:+g}" if mf_s != 0 else ""
        print(
            f"      · {ATTR_NAMES[attr]}={cap_v}({raw_v}){warn} | "
            f"总%={tot_r}% (角色{ch_r}%+全局{hif_global_pct}%+回忆{sol_mem_pct[s_idx]}%+卡{sup_r}%) | "
            f"开局全局+{hif_global_flat}{mf_note} / 蓝字逐次+{est['blue_gain'][s_idx]} / 卡固值+{est['sup_flat_sum'][s_idx]} / 营+{est['biz_split'][s_idx]}"
        )

    for item in deck["cards"]:
        sp_s = "SP" if item["isSp"] else "  "
        b_s = "【借满破】" if item["borrowed"] else f"[{item['lb']}破]    "
        note_s = f" ({item['itemNote']})" if item["itemNote"] else ""
        pct_s = f" +{item['pct']}%" if item["pct"] > 0 else ""
        print(f"      · 第{item['slot']}属 {ATTR_SHORT[item['attr']]} {sp_s} {b_s} 固值{item['flat']:>3d}{pct_s:<6s} | {item['rawName']}{note_s}")
        if show_detail:
            det = explain_card_flat_breakdown(
                cards_by_id[item["id"]], item["lb"], item["slot"] - 1, item["use_item"], calc_seika, sol["rv_zero"]
            )
            if det:
                print(f"          └ 组成: {det}")


def parse_action_overrides(raw_str: str) -> Dict[str, int]:
    ov: Dict[str, int] = {}
    if not raw_str:
        return ov
    for item in str(raw_str).split(","):
        part = item.strip()
        if not part:
            continue
        if "=" not in part:
            raise ValueError(f"无效的动作覆盖项 '{part}'，格式应为 B25=2")
        k, v = part.split("=", 1)
        ov[k.strip()] = int(v.strip())
    return ov


def solve_best_hif_deck(
    idol: dict,
    box_lbs: Optional[Dict[str, int]] = None,
    cards: Optional[list] = None,
    compiled=None,
    pct_table=None,
    round1_wan: float = 140.0,
    round2_wan: float = 240.0,
    star: int = 1335,
    mem_pct: Optional[Tuple[float, float, float]] = None,
    mem_flat: Optional[Tuple[int, int, int]] = None,
    auto_memory: Optional[bool] = None,
    hif_global_pct: float = HIF_GLOBAL_PCT_BONUS,
    hif_global_flat: int = HIF_GLOBAL_FLAT_BONUS,
    base_drinks: Optional[int] = None,
    action_overrides: Optional[Dict[str, int]] = None,
    calc_item: bool = True,
    calc_seika: bool = False,
    primary_min_sp: int = 0,
    min_sp: Tuple[int, int, int] = (0, 0, 0),
    exam1_ratio: Optional[Tuple[float, float, float]] = None,
    exam2_ratio: Optional[Tuple[float, float, float]] = None,
    exam3_ratio: Optional[Tuple[float, float, float]] = None,
    exam_attr_locks: Optional[Tuple[int, int, int]] = None,
    route_mode: str = "strict",
    scan_routes: bool = True,
    sp_seq_fixed: Optional[Tuple[int, ...]] = None,
    slot_attrs_override: Optional[Tuple[int, int, int]] = None,
    no_pollution: bool = False,
    allow_logic_mini_drink: bool = False,
    idol_potential3: bool = False,
    locked_ids: Optional[set] = None,
    banned_ids: Optional[set] = None,
    keep_per_ratio: bool = False,
) -> dict:
    """与 JS solveBestHifDeck 完全同步的编程式求解入口。"""
    if not idol:
        return {"ok": False, "error": "未指定目标 P 卡。"}
    idol_plan = PLAN_MAP.get(idol.get("plan", ""))
    if not idol_plan:
        return {"ok": False, "error": f"暂不支持的 P 卡流派: {idol.get('plan')}"}

    if cards is None:
        cards_data = json.loads(CARDS_JSON.read_text(encoding="utf-8"))
        cards = cards_data["cards"]
    if compiled is None or pct_table is None:
        compiled, pct_table, _, _ = compile_and_verify_cards(cards)

    ov = dict(action_overrides or {})
    has_explicit_b39 = "B39" in ov and ov["B39"] is not None
    has_explicit_b40 = base_drinks is not None
    explicit_base_drinks = int(base_drinks) if has_explicit_b40 else BASE_HIF_ACTIONS["B40"]
    locked_set = set(locked_ids or ())
    banned_set = set(banned_ids or ())
    allow_logic_mini = bool(allow_logic_mini_drink)
    ban_mini_drink = (idol_plan == 2) and (not allow_logic_mini)
    if ban_mini_drink:
        for c in cards:
            if c.get("isMiniDrink"):
                banned_set.add(c["id"])
                locked_set.discard(c["id"])
    p_min_sp = int(primary_min_sp) if int(primary_min_sp or 0) in (1, 2, 3) else 0
    # 显式传入 auto_memory=True 时优先走 3 组自动预设；否则仅在 mem_pct/mem_flat 均未传入时开启自动择优
    has_explicit_mem = (mem_pct is not None) or (mem_flat is not None)
    use_auto_memory = (not has_explicit_mem) if auto_memory is None else bool(auto_memory)
    if use_auto_memory:
        memory_candidates = DEFAULT_AUTO_MEMORY_PRESETS
    else:
        def _validate_mem_vec(vec, fallback, label, as_int=False, min_val=None):
            if vec is None:
                return fallback
            if not isinstance(vec, (tuple, list)) or len(vec) != 3:
                return f"{label}参数格式无效（须为长度 3 的数字序列）。"
            out = []
            for v in vec:
                if (
                    isinstance(v, bool)
                    or not isinstance(v, (int, float))
                    or not math.isfinite(v)
                    or (min_val is not None and v < min_val)
                ):
                    if min_val is not None:
                        return f"{label}参数包含非法数值（须为不小于 {min_val} 的有限数字）。"
                    return f"{label}参数包含非法数值（须为有限数字）。"
                if as_int and float(v).is_integer():
                    out.append(int(v))
                else:
                    out.append(float(v) if not as_int else v)
            return tuple(out)

        checked_pct = _validate_mem_vec(mem_pct, (11.2, 11.2, 0.0), "回忆百分比", as_int=False, min_val=-100.0)
        if isinstance(checked_pct, str):
            return {"ok": False, "error": checked_pct}
        checked_flat = _validate_mem_vec(mem_flat, (0, 0, 80), "回忆固值", as_int=True)
        if isinstance(checked_flat, str):
            return {"ok": False, "error": checked_flat}
        memory_candidates = ((checked_pct, checked_flat),)

    # 规范化选拔比例/锁定参数为 tuple，避免调用方传 list 导致缓存键不可哈希
    exam1_ratio_t = tuple(exam1_ratio) if exam1_ratio is not None else None
    exam2_ratio_t = tuple(exam2_ratio) if exam2_ratio is not None else None
    exam3_ratio_t = tuple(exam3_ratio) if exam3_ratio is not None else None
    exam_attr_locks_t = tuple(exam_attr_locks) if exam_attr_locks is not None else None

    use_potential3 = bool(idol_potential3)
    potential3_bonus = get_idol_potential3_bonus(idol) if use_potential3 else {"voRate": 0.0, "daRate": 0.0, "viRate": 0.0}
    real_stats = get_idol_real_stats(idol, potential3=use_potential3)
    slot_attrs = slot_attrs_override if slot_attrs_override else get_idol_attr_order(idol, real_stats)
    tendency = get_idol_tendency(idol)
    exam_lines = get_idol_exam_lines(idol)
    vo_slot = slot_attrs.index(1)
    da_slot = slot_attrs.index(2)
    vi_slot = slot_attrs.index(3)

    if not scan_routes:
        seq = sp_seq_fixed or (1, 1, 1, 1, 1, 1, 2, 2)
        action_list = [enumerate_valid_hif_action_counts(route_mode)[0]]
        fixed_counts = (
            sum(1 for x in seq[:8] if x == 1),
            sum(1 for x in seq[:8] if x == 2),
            sum(1 for x in seq[:8] if x == 3),
        )
        used_slots = sorted({x - 1 for x in seq[:8] if x in (1, 2, 3)})
        if len(used_slots) == 2:
            fixed_pair = (used_slots[0], used_slots[1])
        elif len(used_slots) == 1:
            fixed_pair = (0, 2) if used_slots[0] == 2 else (0, 1)
        else:
            fixed_pair = (0, 1)
        seq0_fixed = tuple(x - 1 for x in seq[:8])
        main_ev_fixed = ([], [], [])
        for w, s_i in enumerate(seq0_fixed):
            main_ev_fixed[s_i].append(SP_PRIMARY_BONUS[w])
        sp_group_list = [{
            "key": f"{fixed_counts[0]},{fixed_counts[1]},{fixed_counts[2]}",
            "counts": fixed_counts,
            "pair": fixed_pair,
            "variants": [{
                "seq": tuple(seq[:8]),
                "seq0": seq0_fixed,
                "seq_key": ",".join(str(x) for x in seq0_fixed),
                "counts": fixed_counts,
                "main_events": (tuple(main_ev_fixed[0]), tuple(main_ev_fixed[1]), tuple(main_ev_fixed[2])),
                "events": get_sp_events_from_seq(seq),
                "sub_patterns": None,
            }],
        }]
    else:
        action_list = enumerate_valid_hif_action_counts(route_mode)
        sp_group_list = UNIQUE_SP_GROUPS

    attr_to_slot = {slot_attrs[0]: 0, slot_attrs[1]: 1, slot_attrs[2]: 2}
    card_by_support_key = {}
    b40_dep_ids = set()
    for c in cards:
        if c["id"] in banned_set:
            continue
        if c["plan"] != 0 and c["plan"] != idol_plan:
            continue
        if no_pollution and c["pollution"] == 1 and c["id"] not in locked_set:
            continue
        if c.get("supportKey"):
            card_by_support_key[c["supportKey"]] = c
        if "B40" in (c.get("deps") or ()) or any(
            "B40" in expr
            for mode in ("noItem", "withItem")
            for lb_exprs in c.get("exprs", {}).get(mode, {}).values()
            for expr in lb_exprs
        ):
            b40_dep_ids.add(c["id"])

    eligible_drink_specs = []
    if calc_item:
        for spec in DRINK_ITEM_SPECS:
            if spec["plan"] != 0 and spec["plan"] != idol_plan:
                continue
            if ban_mini_drink and spec["legacyRole"] == "mini":
                continue
            card = card_by_support_key.get(spec["supportKey"])
            if not card:
                continue
            owned = (box_lbs is None) or (0 <= box_lbs.get(spec["supportKey"], -1) <= 4)
            eligible_drink_specs.append({
                "spec": spec,
                "card": card,
                "owned": owned,
                "min_stat_slot": attr_to_slot[spec["minStatAttr"]] if spec["minStatAttr"] > 0 else -1,
            })

    top_results = []
    best_by_ratio: Dict[str, dict] = {}
    best_pass_eff_by_ratio: Dict[str, int] = {}
    best_fail_eff_by_ratio: Dict[str, int] = {}
    global_pass_eff = -1
    global_fail_eff = -1
    best_rec = None

    slot_k0, slot_k1, slot_k2 = ATTR_KEYS[slot_attrs[0]], ATTR_KEYS[slot_attrs[1]], ATTR_KEYS[slot_attrs[2]]
    base_init0 = real_stats[slot_k0] + hif_global_flat
    base_init1 = real_stats[slot_k1] + hif_global_flat
    base_init2 = real_stats[slot_k2] + hif_global_flat
    rate0 = real_stats[f"{slot_k0}Rate"] + hif_global_pct
    rate1 = real_stats[f"{slot_k1}Rate"] + hif_global_pct
    rate2 = real_stats[f"{slot_k2}Rate"] + hif_global_pct
    line0, line1, line2 = exam_lines
    sp_main_gain_cache: Dict[tuple, Tuple[List[int], int]] = {}
    sub_day_gain_cache: Dict[float, Tuple[Tuple[int, ...], Tuple[int, ...]]] = {}
    sub_states_cache: Dict[tuple, List[Tuple[int, int, int, int, Tuple[int, ...]]]] = {}
    ex_gain_cache: Dict[tuple, Tuple[List[int], int]] = {}
    biz_cache: Dict[tuple, dict] = {}
    _floor = math.floor

    # 选拔变体与自由日/SP 分组无关，提前一次性构造避免双层循环重复重建
    exam_base_cfg = HIFRouteConfig(
        name="exam-base",
        slot_attrs=slot_attrs,
        idol_plan=idol_plan,
        exam1_ratio=exam1_ratio_t,
        exam2_ratio=exam2_ratio_t,
        exam3_ratio=exam3_ratio_t,
    )
    exam_variants = build_exam_variants(exam_base_cfg, scan_routes=scan_routes, exam_attr_locks=exam_attr_locks_t)
    n_ex = len(exam_variants)

    def get_sp_main_gains(gkey: str, s_idx: int, total_pct_val: float, variants: list) -> Tuple[List[int], int]:
        ck = (gkey, s_idx, total_pct_val)
        entry = sp_main_gain_cache.get(ck)
        if entry is not None:
            return entry
        m = 1.0 + total_pct_val / 100.0
        arr = [sum(_floor(ev * m + 1e-9) for ev in v["main_events"][s_idx]) for v in variants]
        entry = (arr, max(arr) if arr else 0)
        sp_main_gain_cache[ck] = entry
        return entry

    def get_sub_day_gains(total_pct_val: float) -> Tuple[Tuple[int, ...], Tuple[int, ...]]:
        entry = sub_day_gain_cache.get(total_pct_val)
        if entry is not None:
            return entry
        m = 1.0 + total_pct_val / 100.0
        arr = tuple(_floor(v * m + 1e-9) for v in SP_OTHER_BONUS)
        desc = sorted(arr, reverse=True)
        pref = [0]
        acc = 0
        for x in desc:
            acc += x
            pref.append(acc)
        entry = (arr, tuple(pref))
        sub_day_gain_cache[total_pct_val] = entry
        return entry

    def get_sub_states_for_variant(
        variant: dict,
        tp0: float,
        tp1: float,
        tp2: float,
        sd0: Tuple[int, ...],
        sd1: Tuple[int, ...],
        sd2: Tuple[int, ...],
    ) -> List[Tuple[int, int, int, int, Tuple[int, ...]]]:
        ck = (variant["seq_key"], tp0, tp1, tp2)
        states = sub_states_cache.get(ck)
        if states is not None:
            return states
        pats = get_sub_patterns_for_variant(variant)
        seen = set()
        states = []
        for pat in pats:
            d0, d1, d2 = pat["sub_days"]
            dg0 = 0
            for w in d0:
                dg0 += sd0[w]
            dg1 = 0
            for w in d1:
                dg1 += sd1[w]
            dg2 = 0
            for w in d2:
                dg2 += sd2[w]
            key = (dg0, dg1, dg2)
            if key not in seen:
                seen.add(key)
                states.append((dg0, dg1, dg2, dg0 + dg1 + dg2, pat["sub_seq"]))
        states.sort(key=lambda x: -x[3])
        sub_states_cache[ck] = states
        return states

    def get_ex_gains(s_idx: int, total_pct_val: float, variants: list) -> Tuple[List[int], int]:
        ck = (s_idx, total_pct_val)
        entry = ex_gain_cache.get(ck)
        if entry is not None:
            return entry
        m = 1.0 + total_pct_val / 100.0
        arr = [sum(_floor(ev * m + 1e-9) for ev in v["events"][s_idx] if ev > 0) for v in variants]
        entry = (arr, max(arr) if arr else 0)
        ex_gain_cache[ck] = entry
        return entry

    red_stairs_card = (
        card_by_support_key.get(RED_STAIRS_SUPPORT_KEY)
        if (idol_plan == 3 and route_mode == "strict")
        else None
    )
    red_stairs_owned = (
        red_stairs_card is not None
        and ((box_lbs is None) or (0 <= box_lbs.get(RED_STAIRS_SUPPORT_KEY, -1) <= 4))
    )
    route_configs = []
    if red_stairs_card is not None:
        rs_base_drinks = explicit_base_drinks if has_explicit_b40 else RED_STAIRS_BASE_DRINKS
        rs_ov = dict(ov) if has_explicit_b39 else {**ov, "B39": RED_STAIRS_CONSULT_DRINKS}
        rs_is_default_flow = (not has_explicit_b39) and (not has_explicit_b40)
        route_configs.append({
            "act": RED_STAIRS_ACTION_COUNT,
            "route_base_drinks": rs_base_drinks,
            "route_ov": rs_ov,
            "route_is_default_flow": rs_is_default_flow,
            "route_flow_detail": RED_STAIRS_FLOW_DRINK_DETAIL if rs_is_default_flow else "",
            "forced_extra_cards": [red_stairs_card],
            "forced_extra_missing": 1 if (box_lbs is not None and not red_stairs_owned) else 0,
            "route_banned_set": banned_set,
            "red_stairs_route_active": True,
        })
        if red_stairs_card["id"] not in locked_set:
            std_base_drinks = explicit_base_drinks if has_explicit_b40 else BASE_HIF_ACTIONS["B40"]
            std_is_default_flow = (not has_explicit_b39) and (not has_explicit_b40)
            route_banned_without_rs = banned_set | {red_stairs_card["id"]}
            for act in action_list:
                route_configs.append({
                    "act": act,
                    "route_base_drinks": std_base_drinks,
                    "route_ov": ov,
                    "route_is_default_flow": std_is_default_flow,
                    "route_flow_detail": DEFAULT_FLOW_DRINK_DETAIL if std_is_default_flow else "",
                    "forced_extra_cards": [],
                    "forced_extra_missing": 0,
                    "route_banned_set": route_banned_without_rs,
                    "red_stairs_route_active": False,
                })
    else:
        std_base_drinks = explicit_base_drinks if has_explicit_b40 else BASE_HIF_ACTIONS["B40"]
        std_is_default_flow = (not has_explicit_b39) and (not has_explicit_b40)
        for act in action_list:
            route_configs.append({
                "act": act,
                "route_base_drinks": std_base_drinks,
                "route_ov": ov,
                "route_is_default_flow": std_is_default_flow,
                "route_flow_detail": DEFAULT_FLOW_DRINK_DETAIL if std_is_default_flow else "",
                "forced_extra_cards": [],
                "forced_extra_missing": 0,
                "route_banned_set": banned_set,
                "red_stairs_route_active": False,
            })

    for route in route_configs:
        act = route["act"]
        route_base_drinks = route["route_base_drinks"]
        route_ov = route["route_ov"]
        route_is_default_flow = route["route_is_default_flow"]
        route_flow_detail = route["route_flow_detail"]
        forced_extra_cards = route["forced_extra_cards"]
        forced_extra_missing = route["forced_extra_missing"]
        route_banned_set = route["route_banned_set"]
        red_stairs_route_active = route["red_stairs_route_active"]
        act_label = f"{act['consult']}相谈/{act['supply']}支给/{act['outing']}外出/{act['special']}特指"
        base_forced_by_attr = {1: 0, 2: 0, 3: 0}
        for fc in forced_extra_cards:
            base_forced_by_attr[fc["attr"]] += 1
        for grp in sp_group_list:
            sp_variants = grp["variants"]
            rep_seq = sp_variants[0]["seq"]
            sp_counts = grp["counts"]
            sp_counts_by_attr = {
                1: sp_counts[vo_slot],
                2: sp_counts[da_slot],
                3: sp_counts[vi_slot],
            }
            blue_probes = get_blue_probes_for_pair(grp["pair"])

            min_sp_patterns = [min_sp]
            if p_min_sp > 0:
                max_sp = max(sp_counts)
                min_sp_patterns = []
                for s_i in range(3):
                    if sp_counts[s_i] == max_sp:
                        pat = list(min_sp)
                        pat[s_i] = max(pat[s_i], p_min_sp)
                        min_sp_patterns.append(tuple(pat))

            cfg = HIFRouteConfig(
                name=act_label,
                slot_attrs=slot_attrs,
                idol_plan=idol_plan,
                sp_seq=rep_seq,
                exam1_ratio=exam1_ratio_t,
                exam2_ratio=exam2_ratio_t,
                exam3_ratio=exam3_ratio_t,
                ssr_pick=route_ov.get("B44", BASE_HIF_ACTIONS["B44"]),
                sp20_count=route_ov.get("B49", BASE_HIF_ACTIONS["B49"]),
                consult_drinks=route_ov.get("B39", BASE_HIF_ACTIONS["B39"]),
                base_drinks=route_base_drinks,
                consult_count=act["consult"],
                supply_count=act["supply"],
                outing_count=act["outing"],
                special_count=act["special"],
                path_example=act["path_example"],
                calc_item=calc_item,
                calc_seika=calc_seika,
                extra_actions=dict(route_ov),
            )

            n_sp = len(sp_variants)
            active_specs = []
            for entry in eligible_drink_specs:
                if entry["card"]["id"] in route_banned_set:
                    continue
                drinks = calc_drink_spec_yield(entry["spec"], sp_counts_by_attr, route_ov)
                if drinks > 0:
                    active_specs.append({
                        "spec": entry["spec"],
                        "card": entry["card"],
                        "owned": entry["owned"],
                        "min_stat_slot": entry["min_stat_slot"],
                        "drinks": drinks,
                    })
            uncond_specs = [x for x in active_specs if x["spec"]["minStatAttr"] == 0]
            cond_specs = [x for x in active_specs if x["spec"]["minStatAttr"] > 0]

            drink_modes = []
            for mask in range(1 << len(active_specs)):
                forced_specs = []
                forced_id_set = set()
                forced_cnt_by_attr = dict(base_forced_by_attr)
                missing_cnt = forced_extra_missing
                ex_drinks = 0
                low_pri_cnt = 0
                mini_drinks = 0
                tri_drinks = 0
                big_drinks = 0
                force_mini = False
                force_tri = False
                force_big = False
                invalid = missing_cnt > 1

                for bi, item in enumerate(active_specs):
                    if invalid:
                        break
                    if ((mask >> bi) & 1) == 0:
                        continue
                    if box_lbs is not None and not item["owned"]:
                        missing_cnt += 1
                        if missing_cnt > 1:
                            invalid = True
                            break
                    forced_specs.append(item)
                    if len(forced_specs) + len(forced_extra_cards) > 6:
                        invalid = True
                        break
                    forced_id_set.add(item["card"]["id"])
                    forced_cnt_by_attr[item["card"]["attr"]] += 1
                    ex_drinks += item["drinks"]
                    if item["spec"]["priority"] < 50:
                        low_pri_cnt += 1
                    role = item["spec"]["legacyRole"]
                    if role == "mini":
                        force_mini = True
                        mini_drinks = item["drinks"]
                    elif role == "trifold":
                        force_tri = True
                        tri_drinks = item["drinks"]
                    elif role == "big":
                        force_big = True
                        big_drinks = item["drinks"]
                if invalid:
                    continue

                drink_breakdown = sorted(
                    [
                        {"supportKey": x["spec"]["supportKey"], "label": x["spec"]["label"], "drinks": x["drinks"]}
                        for x in forced_specs
                    ],
                    key=lambda d: (-d["drinks"], d["supportKey"]),
                )
                drink_modes.append({
                    "forced_specs": forced_specs,
                    "forced_id_set": forced_id_set,
                    "forced_cnt_by_attr": forced_cnt_by_attr,
                    "ex_drinks": ex_drinks,
                    "low_pri_cnt": low_pri_cnt,
                    "force_mini": force_mini,
                    "force_tri": force_tri,
                    "force_big": force_big,
                    "mini_drinks": mini_drinks,
                    "tri_drinks": tri_drinks,
                    "big_drinks": big_drinks,
                    "drink_breakdown": drink_breakdown,
                })

            drink_modes.sort(key=lambda d: (d["low_pri_cnt"], -d["ex_drinks"], len(d["forced_specs"])))
            base_rv_zero, base_pool, attr_has_b40, attr_all_owned_max = eval_cards_flat_and_pct(
                cards, compiled, pct_table, cfg, box_lbs, no_pollution, locked_set, route_banned_set, extra_drinks=0, b40_dep_ids=b40_dep_ids
            )
            shared_pick_caches: Dict[int, dict] = {1: {}, 2: {}, 3: {}}
            shared_sort_caches: Dict[int, dict] = {1: {}, 2: {}, 3: {}}
            eval_by_extra_drinks: Dict[int, tuple] = {
                0: (
                    base_rv_zero,
                    base_pool,
                    {a: ({} if attr_has_b40[a] else shared_pick_caches[a]) for a in (1, 2, 3)},
                    {a: ({} if attr_has_b40[a] else shared_sort_caches[a]) for a in (1, 2, 3)},
                )
            }

            for dm in drink_modes:
                ex_drinks = dm["ex_drinks"]
                cached_eval = eval_by_extra_drinks.get(ex_drinks)
                if cached_eval is None:
                    rv_zero, pool = clone_pool_with_updated_b40(compiled, base_pool, attr_has_b40, cfg, ex_drinks)
                    color_pick_cache_by_attr = {a: ({} if attr_has_b40[a] else shared_pick_caches[a]) for a in (1, 2, 3)}
                    sorted_max_cache_by_attr = {a: ({} if attr_has_b40[a] else shared_sort_caches[a]) for a in (1, 2, 3)}
                    eval_by_extra_drinks[ex_drinks] = (rv_zero, pool, color_pick_cache_by_attr, sorted_max_cache_by_attr)
                else:
                    rv_zero, pool, color_pick_cache_by_attr, sorted_max_cache_by_attr = cached_eval

                forced_cnt_by_attr = dm["forced_cnt_by_attr"]
                forced_specs = dm["forced_specs"]
                forced_id_set = dm["forced_id_set"]
                drink_bonus_by_key = {d["supportKey"]: d["drinks"] for d in dm["drink_breakdown"]}

                for rname, sc in DECK_RATIOS:
                    if (
                        sc[0] < forced_cnt_by_attr[slot_attrs[0]]
                        or sc[1] < forced_cnt_by_attr[slot_attrs[1]]
                        or sc[2] < forced_cnt_by_attr[slot_attrs[2]]
                    ):
                        continue
                    if len(min_sp_patterns) == 1:
                        cand_decks = generate_candidate_decks_for_ratio(
                            cfg, rname, sc, pool, forced_specs, min_sp_patterns[0], route_banned_set,
                            color_pick_cache_by_attr, sorted_max_cache_by_attr, attr_all_owned_max,
                            blue_probes=blue_probes, forced_extra_cards=forced_extra_cards
                        )
                    else:
                        merged = {}
                        for pat in min_sp_patterns:
                            for d in generate_candidate_decks_for_ratio(
                                cfg, rname, sc, pool, forced_specs, pat, route_banned_set,
                                color_pick_cache_by_attr, sorted_max_cache_by_attr, attr_all_owned_max,
                                blue_probes=blue_probes, forced_extra_cards=forced_extra_cards
                            ):
                                dkey = tuple(sorted((it["slot"], it["id"], it["borrowed"]) for it in d["cards"]))
                                if dkey not in merged:
                                    merged[dkey] = d
                        cand_decks = list(merged.values())

                    for deck in cand_decks:
                        deck_card_ids = {c["id"] for c in deck["cards"]}
                        if any((u["card"]["id"] not in forced_id_set) and (u["card"]["id"] in deck_card_ids) for u in uncond_specs):
                            continue

                        threshold_checks = []
                        for c_item in cond_specs:
                            cid = c_item["card"]["id"]
                            forced = cid in forced_id_set
                            if forced or (cid in deck_card_ids):
                                threshold_checks.append((c_item["min_stat_slot"], c_item["spec"]["minStatVal"], forced))

                        pass_floor = best_pass_eff_by_ratio.get(rname, -1) if keep_per_ratio else global_pass_eff
                        fail_floor = best_fail_eff_by_ratio.get(rname, -1) if keep_per_ratio else global_fail_eff
                        sup_pct = deck["sup_pct"]
                        sup_flat = deck["sup_flat"]
                        sup_flat_sum = sup_flat[0] + sup_flat[1] + sup_flat[2]
                        gkey = grp["key"]

                        for cur_mem_pct, cur_mem_flat in memory_candidates:
                            tp0 = round(rate0 + cur_mem_pct[0] + sup_pct[0], 4)
                            tp1 = round(rate1 + cur_mem_pct[1] + sup_pct[1], 4)
                            tp2 = round(rate2 + cur_mem_pct[2] + sup_pct[2], 4)
                            total_pct_disp = (round(tp0, 2), round(tp1, 2), round(tp2, 2))

                            sp_arr0, max_sp0 = get_sp_main_gains(gkey, 0, tp0, sp_variants)
                            sp_arr1, max_sp1 = get_sp_main_gains(gkey, 1, tp1, sp_variants)
                            sp_arr2, max_sp2 = get_sp_main_gains(gkey, 2, tp2, sp_variants)
                            sd0, spref0 = get_sub_day_gains(tp0)
                            sd1, spref1 = get_sub_day_gains(tp1)
                            sd2, spref2 = get_sub_day_gains(tp2)
                            sd_all = (sd0, sd1, sd2)
                            ex_arr0, max_ex0 = get_ex_gains(0, tp0, exam_variants)
                            ex_arr1, max_ex1 = get_ex_gains(1, tp1, exam_variants)
                            ex_arr2, max_ex2 = get_ex_gains(2, tp2, exam_variants)

                            base0 = base_init0 + cur_mem_flat[0] + sup_flat[0]
                            base1 = base_init1 + cur_mem_flat[1] + sup_flat[1]
                            base2 = base_init2 + cur_mem_flat[2] + sup_flat[2]
                            max_ex_sum = max(ex_arr0[ei] + ex_arr1[ei] + ex_arr2[ei] for ei in range(n_ex))

                            grp_max_sub0 = spref0[8 - sp_counts[0]]
                            grp_max_sub1 = spref1[8 - sp_counts[1]]
                            grp_max_sub2 = spref2[8 - sp_counts[2]]
                            if sp_counts[0] == 8:
                                grp_max_sub_sum = sum(sd1[w] if sd1[w] >= sd2[w] else sd2[w] for w in range(8))
                            elif sp_counts[1] == 8:
                                grp_max_sub_sum = sum(sd0[w] if sd0[w] >= sd2[w] else sd2[w] for w in range(8))
                            elif sp_counts[2] == 8:
                                grp_max_sub_sum = sum(sd0[w] if sd0[w] >= sd1[w] else sd1[w] for w in range(8))
                            else:
                                grp_max_sub_sum = sum(max(sd0[w], sd1[w], sd2[w]) for w in range(8))

                            if pass_floor > 0 or fail_floor > 0:
                                u0 = STAT_CAP if base0 + max_sp0 + grp_max_sub0 + max_ex0 > STAT_CAP else base0 + max_sp0 + grp_max_sub0 + max_ex0
                                u1 = STAT_CAP if base1 + max_sp1 + grp_max_sub1 + max_ex1 > STAT_CAP else base1 + max_sp1 + grp_max_sub1 + max_ex1
                                u2 = STAT_CAP if base2 + max_sp2 + grp_max_sub2 + max_ex2 > STAT_CAP else base2 + max_sp2 + grp_max_sub2 + max_ex2
                                min_gap_deck = (
                                    (line0 - u0 if u0 < line0 else 0)
                                    + (line1 - u1 if u1 < line1 else 0)
                                    + (line2 - u2 if u2 < line2 else 0)
                                )
                                rem_cap_deck = (STAT_CAP - u0) + (STAT_CAP - u1) + (STAT_CAP - u2)
                                bound_a = u0 + u1 + u2 + (900 if rem_cap_deck >= 900 else rem_cap_deck)
                                bound_b = base0 + base1 + base2 + max_sp0 + max_sp1 + max_sp2 + grp_max_sub_sum + max_ex_sum + 900
                                if pass_floor > 0:
                                    if min_gap_deck > 900 or bound_a < pass_floor or bound_b < pass_floor:
                                        continue
                                elif min_gap_deck > 900 and (bound_a < fail_floor or bound_b < fail_floor):
                                    continue

                            for vi in range(n_sp):
                                variant = sp_variants[vi]
                                mv0 = sp_arr0[vi]
                                mv1 = sp_arr1[vi]
                                mv2 = sp_arr2[vi]
                                b_main0 = base0 + mv0
                                b_main1 = base1 + mv1
                                b_main2 = base2 + mv2
                                b_main_sum = b_main0 + b_main1 + b_main2

                                if pass_floor > 0:
                                    seq0 = variant["seq0"]
                                    vi_max_sub0 = 0
                                    vi_max_sub1 = 0
                                    vi_max_sub2 = 0
                                    vi_max_sub_sum = 0
                                    for w in range(8):
                                        a, b = SP_SUB_CANDIDATES[seq0[w]]
                                        va = sd_all[a][w]
                                        vb = sd_all[b][w]
                                        if a == 0:
                                            vi_max_sub0 += va
                                        elif a == 1:
                                            vi_max_sub1 += va
                                        else:
                                            vi_max_sub2 += va
                                        if b == 0:
                                            vi_max_sub0 += vb
                                        elif b == 1:
                                            vi_max_sub1 += vb
                                        else:
                                            vi_max_sub2 += vb
                                        vi_max_sub_sum += va if va >= vb else vb
                                    u0v = STAT_CAP if b_main0 + vi_max_sub0 + max_ex0 > STAT_CAP else b_main0 + vi_max_sub0 + max_ex0
                                    u1v = STAT_CAP if b_main1 + vi_max_sub1 + max_ex1 > STAT_CAP else b_main1 + vi_max_sub1 + max_ex1
                                    u2v = STAT_CAP if b_main2 + vi_max_sub2 + max_ex2 > STAT_CAP else b_main2 + vi_max_sub2 + max_ex2
                                    min_gap_v = (
                                        (line0 - u0v if u0v < line0 else 0)
                                        + (line1 - u1v if u1v < line1 else 0)
                                        + (line2 - u2v if u2v < line2 else 0)
                                    )
                                    if min_gap_v > 900:
                                        continue
                                    rem_cap_v = (STAT_CAP - u0v) + (STAT_CAP - u1v) + (STAT_CAP - u2v)
                                    bound_av = u0v + u1v + u2v + (900 if rem_cap_v >= 900 else rem_cap_v)
                                    bound_bv = b_main_sum + vi_max_sub_sum + max_ex_sum + 900
                                    if bound_av < pass_floor or bound_bv < pass_floor:
                                        continue

                                sub_states = get_sub_states_for_variant(variant, tp0, tp1, tp2, sd0, sd1, sd2)
                                for dg0, dg1, dg2, sub_sum, sub_seq in sub_states:
                                    if pass_floor > 0 and b_main_sum + sub_sum + max_ex_sum + 900 < pass_floor:
                                        break
                                    sv0 = mv0 + dg0
                                    sv1 = mv1 + dg1
                                    sv2 = mv2 + dg2
                                    b_sp0 = base0 + sv0
                                    b_sp1 = base1 + sv1
                                    b_sp2 = base2 + sv2

                                    if pass_floor > 0:
                                        u0s = STAT_CAP if b_sp0 + max_ex0 > STAT_CAP else b_sp0 + max_ex0
                                        u1s = STAT_CAP if b_sp1 + max_ex1 > STAT_CAP else b_sp1 + max_ex1
                                        u2s = STAT_CAP if b_sp2 + max_ex2 > STAT_CAP else b_sp2 + max_ex2
                                        min_gap_s = (
                                            (line0 - u0s if u0s < line0 else 0)
                                            + (line1 - u1s if u1s < line1 else 0)
                                            + (line2 - u2s if u2s < line2 else 0)
                                        )
                                        if min_gap_s > 900:
                                            continue
                                        rem_cap_s = (STAT_CAP - u0s) + (STAT_CAP - u1s) + (STAT_CAP - u2s)
                                        if u0s + u1s + u2s + (900 if rem_cap_s >= 900 else rem_cap_s) < pass_floor:
                                            continue

                                    for ei in range(n_ex):
                                        ev0 = ex_arr0[ei]
                                        ev1 = ex_arr1[ei]
                                        ev2 = ex_arr2[ei]
                                        p0 = b_sp0 + ev0
                                        p1 = b_sp1 + ev1
                                        p2 = b_sp2 + ev2

                                        c0 = STAT_CAP if p0 > STAT_CAP else p0
                                        c1 = STAT_CAP if p1 > STAT_CAP else p1
                                        c2 = STAT_CAP if p2 > STAT_CAP else p2
                                        min_gap = (
                                            (line0 - c0 if c0 < line0 else 0)
                                            + (line1 - c1 if c1 < line1 else 0)
                                            + (line2 - c2 if c2 < line2 else 0)
                                        )
                                        if pass_floor > 0:
                                            if min_gap > 900:
                                                continue
                                            rem_cap = (STAT_CAP - c0) + (STAT_CAP - c1) + (STAT_CAP - c2)
                                            if c0 + c1 + c2 + (900 if rem_cap >= 900 else rem_cap) < pass_floor:
                                                continue
                                        elif fail_floor > 0 and min_gap > 900:
                                            rem_cap = (STAT_CAP - c0) + (STAT_CAP - c1) + (STAT_CAP - c2)
                                            if c0 + c1 + c2 + (900 if rem_cap >= 900 else rem_cap) < fail_floor:
                                                continue

                                        biz = allocate_business_stats((p0, p1, p2), exam_lines=exam_lines, biz_cache=biz_cache)
                                        raw_st = biz["raw_stats"]
                                        if threshold_checks:
                                            thresh_ok = True
                                            for t_slot, t_min, t_forced in threshold_checks:
                                                if (raw_st[t_slot] >= t_min) != t_forced:
                                                    thresh_ok = False
                                                    break
                                            if not thresh_ok:
                                                if not biz["exam_passed"]:
                                                    biz = allocate_business_stats_with_thresholds(
                                                        (p0, p1, p2), exam_lines, threshold_checks
                                                    )
                                                    if biz is None:
                                                        continue
                                                    raw_st = biz["raw_stats"]
                                                else:
                                                    continue

                                        eff_tot = biz["effective_total"]
                                        rating = calc_hif_rating(eff_tot, round1_wan, round2_wan, star)
                                        sort_key = (
                                            1 if biz["exam_passed"] else 0,
                                            rating["finalRating"],
                                            eff_tot,
                                            -biz["shortfall"],
                                            -biz["overflow_loss"],
                                            -act["outing"],
                                            sup_flat_sum,
                                        )
                                        is_better_global = best_rec is None or sort_key > best_rec["sort_key"]
                                        is_better_ratio = keep_per_ratio and (
                                            rname not in best_by_ratio or sort_key > best_by_ratio[rname]["sort_key"]
                                        )
                                        if not (is_better_global or is_better_ratio):
                                            continue

                                        est = {
                                            "pre_stats": (p0, p1, p2),
                                            "blue_gain": (sv0 + ev0, sv1 + ev1, sv2 + ev2),
                                            "total_pct": total_pct_disp,
                                            "sup_pct_sum": sup_pct,
                                            "sup_flat_sum": sup_flat,
                                            "biz_split": biz["biz_split"],
                                            "biz_choices": biz["biz_choices"],
                                            "raw_stats": raw_st,
                                            "capped_stats": biz["capped_stats"],
                                            "effective_total": eff_tot,
                                            "overflow_loss": biz["overflow_loss"],
                                            "shortfall": biz["shortfall"],
                                            "exam_passed": biz["exam_passed"],
                                            "rating": rating,
                                        }
                                        deck_snapshot = {
                                            **deck,
                                            "cards": [
                                                {**c_it, "drinkBonus": drink_bonus_by_key.get(c_it.get("supportKey"), 0)}
                                                for c_it in deck["cards"]
                                            ],
                                            "mini_drink_active": dm["force_mini"],
                                            "trifold_drink_active": dm["force_tri"],
                                            "big_drink_active": dm["force_big"],
                                        }
                                        rec = {
                                            "sort_key": sort_key,
                                            "deck": deck_snapshot,
                                            "est": est,
                                            "cfg": cfg,
                                            "tendency": tendency,
                                            "exam_lines": exam_lines,
                                            "act_label": act_label,
                                            "sp_seq": variant["seq"],
                                            "sp_sub_seq": sub_seq,
                                            "sp_counts": sp_counts,
                                            "exam_targets": exam_variants[ei]["targets"],
                                            "mini_drinks": dm["mini_drinks"],
                                            "trifold_drinks": dm["tri_drinks"],
                                            "big_drinks": dm["big_drinks"],
                                            "extra_drinks": ex_drinks,
                                            "drink_breakdown": dm["drink_breakdown"],
                                            "base_drinks": route_base_drinks,
                                            "is_default_flow_drinks": route_is_default_flow,
                                            "flow_drink_detail": route_flow_detail,
                                            "red_stairs_route_active": red_stairs_route_active,
                                            "mem_pct": cur_mem_pct,
                                            "mem_flat": cur_mem_flat,
                                            "auto_memory": use_auto_memory,
                                            "rv_zero": rv_zero,
                                        }
                                        if is_better_global:
                                            best_rec = rec
                                        if is_better_ratio or (rname not in best_by_ratio or sort_key > best_by_ratio[rname]["sort_key"]):
                                            best_by_ratio[rname] = rec
                                        if biz["exam_passed"]:
                                            if eff_tot > global_pass_eff:
                                                global_pass_eff = eff_tot
                                            if eff_tot > best_pass_eff_by_ratio.get(rname, -1):
                                                best_pass_eff_by_ratio[rname] = eff_tot
                                            pass_floor = best_pass_eff_by_ratio[rname] if keep_per_ratio else global_pass_eff
                                        else:
                                            if eff_tot > global_fail_eff:
                                                global_fail_eff = eff_tot
                                            if eff_tot > best_fail_eff_by_ratio.get(rname, -1):
                                                best_fail_eff_by_ratio[rname] = eff_tot
                                            fail_floor = best_fail_eff_by_ratio[rname] if keep_per_ratio else global_fail_eff
                                        top_results.append(rec)
                                        if len(top_results) > 80:
                                            top_results.sort(key=lambda x: x["sort_key"], reverse=True)
                                            top_results = top_results[:30]

    if best_rec is None:
        return {"ok": False, "error": "当前绑定的支援卡不足以组成满足条件的 6 卡配队。"}

    top_results.sort(key=lambda x: x["sort_key"], reverse=True)
    return {
        "ok": True,
        "best": best_rec,
        "top_results": top_results,
        "best_by_ratio": best_by_ratio,
        "real_stats": real_stats,
        "slot_attrs": slot_attrs,
        "tendency": tendency,
        "exam_lines": exam_lines,
        "mem_pct": best_rec["mem_pct"],
        "mem_flat": best_rec["mem_flat"],
        "auto_memory": use_auto_memory,
        "idol_potential3": use_potential3,
        "potential3_bonus": potential3_bonus,
        "allow_logic_mini_drink": allow_logic_mini,
        "mini_drink_banned": ban_mini_drink,
        "base_drinks": best_rec["base_drinks"],
        "is_default_flow_drinks": best_rec["is_default_flow_drinks"],
        "flow_drink_detail": best_rec["flow_drink_detail"],
        "red_stairs_route_active": best_rec["red_stairs_route_active"],
        "action_count": len(route_configs),
        "sp_variant_count": sum(len(g["variants"]) for g in sp_group_list),
        "exam_variant_count": n_ex,
    }


def main():
    parser = argparse.ArgumentParser(description="HIF 支援卡配卡与路线规划原型（精准版 v2）")
    parser.add_argument("--idol", required=True, help="角色中文名/拼音/角色+流派或P卡名称（如 琴音 / 莉波 感性 / 自己肯定感爆上げ）")
    parser.add_argument("--pick", type=int, default=None, help="当匹配多张P卡时指定序号(0起)")
    parser.add_argument("--order", default=None, help="手动覆盖第一/二/三属性顺序，如 2,3,1 (1红Vo 2蓝Da 3黄Vi)")
    parser.add_argument("--exam1", default=None, help="可选：手动固定选拔1分配比例(如 100,0,0)")
    parser.add_argument("--exam2", default=None, help="可选：手动固定选拔2分配比例(如 0,100,0)")
    parser.add_argument("--exam3", default=None, help="可选：手动固定选拔3分配比例(如 0,100,0)")
    parser.add_argument("--round1", type=float, default=140.0, help="本战1打分(万)，默认满分 140")
    parser.add_argument("--round2", type=float, default=240.0, help="本战2打分(万)，默认满分 240")
    parser.add_argument("--star", type=int, default=1335, help="总星耀值，默认满值 1335")
    parser.add_argument("--mem-pct", default=None, help="可选：手动指定回忆百分比(一,二,三属)，如 11.2,11.2,0；不传则自动择优")
    parser.add_argument("--mem-flat", default=None, help="可选：手动指定回忆固定白值(一,二,三属)，如 0,0,80；不传则自动择优")
    parser.add_argument("--hif-global-pct", type=float, default=HIF_GLOBAL_PCT_BONUS, help="HIF全局三属性开局百分比加成(%%)，默认 10.0")
    parser.add_argument("--hif-global-flat", type=int, default=HIF_GLOBAL_FLAT_BONUS, help="HIF全局三属性开局固值加成，默认 100")
    parser.add_argument("--sp-seq", default=None, help="固定路线时手动指定8天SP分配(1/2/3)")
    parser.add_argument("--ssr-pick", type=int, default=10, help="抓SSR卡次数(B44)，默认 10")
    parser.add_argument("--sp20", type=int, default=4, help="20SP触发次数(B49)，默认吃满 4 次")
    parser.add_argument("--consult-drinks", type=int, default=None, help="相谈买饮料总数(B39)，不传则默认 16（非凡带红楼梯自动切 20）")
    parser.add_argument("--base-drinks", type=int, default=None, help="非S卡道具基础饮料总数(B40)，不传则默认 34（非凡带红楼梯自动切 33）")
    parser.add_argument("--action-overrides", default="", help="可选：覆盖动作变量，如 B25=2,B43=0")
    parser.add_argument("--min-sp", default="0,0,0", help="一,二,三属性槽位最低SP卡数，默认 0,0,0（默认满SP）")
    parser.add_argument("--primary-min-sp", type=int, choices=[0, 1, 2, 3], default=0, help="主练属性最少SP卡张数 (1/2/3)")
    parser.add_argument(
        "--route-mode",
        choices=["strict", "no-late-outing", "full"],
        default="strict",
        help="自由日模式: strict(能支就支/优先商店不特指, 默认) | no-late-outing(避二选后外出) | full(全量74种)",
    )
    parser.add_argument("--allow-late-outing", action="store_true", help="兼容参数：等价于 --route-mode full")
    parser.add_argument("--trifold-drink", action="store_true", default=True, help="兼容参数：已默认启用三折叠(+2)/大饮料(+4)动态饮料联动")
    parser.add_argument("--no-item", action="store_true", help="关闭S卡道具数值全发（默认开启）")
    parser.add_argument("--allow-logic-mini-drink", action="store_true", help="理性流派允许携带小饮料(2-0007，默认理性不带)")
    parser.add_argument("--potential3", action="store_true", help="启用 P 卡才能开花 3 花三属成长率加成")
    parser.add_argument("--seika", action="store_true", help="开启塞卡等效+20属性（默认关闭）")
    parser.add_argument("--no-pollution", action="store_true", help="过滤特定卡(按原表H列标记)")
    parser.add_argument("--detail", action="store_true", help="输出所有展示方案的每张卡明细(默认仅Top1输出)")
    parser.add_argument("--lock", default="", help="必带支援卡关键词(逗号分隔)")
    parser.add_argument("--ban", default="", help="禁用支援卡关键词(逗号分隔)")
    parser.add_argument("--box", default=None, help="可选：用户BOX JSON文件（key->突破数，不传默认全4破）")
    parser.add_argument("--scan-routes", action="store_true", help="开启联合规划（自由日×8天SP顺序×选拔3次分配×28配比）")
    args = parser.parse_args()

    cards_data = json.loads(CARDS_JSON.read_text(encoding="utf-8"))
    cards = cards_data["cards"]
    cards_by_id = {c["id"]: c for c in cards}
    compiled, pct_table, ver_ok, ver_tot = compile_and_verify_cards(cards)

    cidol_raw = json.loads(CIDOL_JSON.read_text(encoding="utf-8"))
    cidol_items = cidol_raw["items"] if isinstance(cidol_raw, dict) and "items" in cidol_raw else cidol_raw

    idol, _all_hits = resolve_idol(cidol_items, args.idol, args.pick)
    idol_plan = PLAN_MAP[idol["plan"]]
    real_stats = get_idol_real_stats(idol, potential3=args.potential3)
    slot_attrs = tuple(int(x) for x in args.order.split(",")) if args.order else get_idol_attr_order(idol, real_stats)
    tendency = get_idol_tendency(idol)
    exam_lines = get_idol_exam_lines(idol)
    min_sp = tuple(int(x) for x in args.min_sp.split(","))
    mem_pct = tuple(float(x) for x in args.mem_pct.split(",")) if args.mem_pct is not None else None
    mem_flat = tuple(int(x) for x in args.mem_flat.split(",")) if args.mem_flat is not None else None
    if mem_pct is not None and len(mem_pct) != 3:
        raise SystemExit(f"--mem-pct 必须包含 3 个以逗号分隔的数字，收到: {args.mem_pct}")
    if mem_flat is not None and len(mem_flat) != 3:
        raise SystemExit(f"--mem-flat 必须包含 3 个以逗号分隔的整数，收到: {args.mem_flat}")
    mem_cli_note = (
        "自动择优(双11.2%+单80固)"
        if mem_pct is None and mem_flat is None
        else f"%={args.mem_pct or '11.2,11.2,0'} 固值={args.mem_flat or '0,0,80'}"
    )

    box_lbs = json.loads(Path(args.box).read_text(encoding="utf-8")) if args.box else None

    locked_ids, banned_ids = set(), set()
    for kw in [x.strip() for x in args.lock.split(",") if x.strip()]:
        for c in cards:
            if kw in c["rawName"]:
                locked_ids.add(c["id"])
    for kw in [x.strip() for x in args.ban.split(",") if x.strip()]:
        for c in cards:
            if kw in c["rawName"]:
                banned_ids.add(c["id"])

    ex1 = tuple(float(x) for x in args.exam1.split(",")) if args.exam1 else None
    ex2 = tuple(float(x) for x in args.exam2.split(",")) if args.exam2 else None
    ex3 = tuple(float(x) for x in args.exam3.split(",")) if args.exam3 else None
    sp_seq_fixed = tuple(int(x) for x in args.sp_seq.split(",")) if args.sp_seq else None

    ov = {
        "B44": args.ssr_pick,
        "B49": args.sp20,
    }
    if args.consult_drinks is not None:
        ov["B39"] = args.consult_drinks
    ov.update(parse_action_overrides(args.action_overrides))

    route_mode = "full" if args.allow_late_outing else args.route_mode
    b39_disp = ov["B39"] if "B39" in ov else "自动(常规16/非凡红楼梯20)"
    b40_disp = args.base_drinks if args.base_drinks is not None else "自动(常规34/非凡红楼梯33)"
    print("=" * 78)
    print(f"P卡: {idol['name']} ({idol['key']}) | 流派: {PLAN_NAMES[idol_plan]} | 卡表线性百分比校验: {ver_ok}/{ver_tot}")
    src_note = "精确特训+TE三维" if isinstance(idol.get("stats"), dict) and idol.get("character") in CHAR_TRUE_END_BONUS else "角色基准三维"
    print(f"初始三维({src_note}): Vo={real_stats['vo']}({real_stats['voRate']}%), Da={real_stats['da']}({real_stats['daRate']}%), Vi={real_stats['vi']}({real_stats['viRate']}%)")
    print(f"自动推导槽位: 一属={ATTR_NAMES[slot_attrs[0]]} | 二属={ATTR_NAMES[slot_attrs[1]]} | 三属={ATTR_NAMES[slot_attrs[2]]}")
    print(
        f"参数: 本战1={args.round1}万 | 本战2={args.round2}万 | 星耀={args.star} | HIF全局=+{args.hif_global_pct}%/+{args.hif_global_flat} | 回忆={mem_cli_note}\n"
        f"      抓SSR={ov['B44']} | 20SP={ov['B49']} | 相谈饮料={b39_disp} | 基础饮料={b40_disp} | 日程={route_mode} | 主练最低SP={args.primary_min_sp} | 槽位最低SP={min_sp}"
    )
    print("=" * 78)

    solved = solve_best_hif_deck(
        idol=idol,
        box_lbs=box_lbs,
        cards=cards,
        compiled=compiled,
        pct_table=pct_table,
        round1_wan=args.round1,
        round2_wan=args.round2,
        star=args.star,
        mem_pct=mem_pct,
        mem_flat=mem_flat,
        hif_global_pct=args.hif_global_pct,
        hif_global_flat=args.hif_global_flat,
        base_drinks=args.base_drinks,
        action_overrides=ov,
        calc_item=not args.no_item,
        calc_seika=args.seika,
        primary_min_sp=args.primary_min_sp,
        min_sp=min_sp,
        exam1_ratio=ex1,
        exam2_ratio=ex2,
        exam3_ratio=ex3,
        route_mode=route_mode,
        scan_routes=args.scan_routes,
        sp_seq_fixed=sp_seq_fixed,
        slot_attrs_override=slot_attrs,
        no_pollution=args.no_pollution,
        allow_logic_mini_drink=args.allow_logic_mini_drink,
        idol_potential3=args.potential3,
        locked_ids=locked_ids,
        banned_ids=banned_ids,
        keep_per_ratio=True,
    )
    if not solved["ok"]:
        raise SystemExit(solved["error"])

    top_results = solved["top_results"]
    best_by_ratio = solved["best_by_ratio"]

    # 展示时按 (配比 + 6张卡组成) 去重，确保前 5 名体现不同配比/阵容实力
    shown = []
    seen_sig = set()
    for rec in top_results:
        sig = (
            rec["deck"]["ratio"],
            tuple(sorted(c["id"] for c in rec["deck"]["cards"])),
        )
        if sig in seen_sig:
            continue
        seen_sig.add(sig)
        shown.append(rec)
        if len(shown) >= 5:
            break

    print(
        f"\n>>> 精确联合规划 Top {len(shown)} 最优解 "
        f"(合法行动 {solved['action_count']} 种 × 8天SP排列 {solved['sp_variant_count']} 种 × "
        f"选拔分配 {solved['exam_variant_count']} 种 × {len(DECK_RATIOS)}种全配比):"
    )
    for idx, rec in enumerate(shown, 1):
        print_solution(
            idx, rec, real_stats, slot_attrs, rec["mem_pct"], cards_by_id, args.seika,
            show_detail=(args.detail or idx == 1),
            hif_global_pct=args.hif_global_pct,
            hif_global_flat=args.hif_global_flat,
        )

    # 额外输出各主流配比最佳分数榜，方便直观对比 4/2、4/1/1、3/3、3/2/1 等配比差异
    ratio_board = sorted(best_by_ratio.values(), key=lambda x: x["sort_key"], reverse=True)
    print("\n>>> 各配比最高分排行榜 (Top 10):")
    for rk, rec in enumerate(ratio_board[:10], 1):
        est = rec["est"]
        rat = est["rating"]
        sp_c = rec.get("sp_counts") or (
            sum(1 for x in rec["sp_seq"] if x == 1),
            sum(1 for x in rec["sp_seq"] if x == 2),
            sum(1 for x in rec["sp_seq"] if x == 3),
        )
        sp_parts = [f"{ATTR_SHORT[slot_attrs[i]]}{sp_c[i]}" for i in range(3) if sp_c[i] > 0]
        sp_desc = "+".join(sp_parts) + "SP"
        ex_t = rec["exam_targets"]
        ex_s = "/".join(ATTR_SHORT[slot_attrs[t]] if t in (0, 1, 2) else "比例" for t in ex_t)
        color_ratio = format_slot_ratio(slot_attrs, rec["deck"]["slot_counts"])
        d_tags = []
        if rec.get("drink_breakdown"):
            for item in rec["drink_breakdown"]:
                lbl = item.get("label") or DRINK_SPEC_BY_KEY.get(item.get("supportKey", ""), {}).get("label") or item.get("supportKey", "")
                d_tags.append(f"{lbl}+{item['drinks']}")
        else:
            if rec["deck"]["mini_drink_active"]:
                d_tags.append(f"小饮料+{rec['mini_drinks']}")
            if rec["deck"].get("trifold_drink_active"):
                d_tags.append(f"三折叠+{rec['trifold_drinks']}")
            if rec["deck"].get("big_drink_active"):
                d_tags.append(f"大饮料+{rec['big_drinks']}")
        tag = f"[{'/'.join(d_tags)}瓶]" if d_tags else ""
        print(
            f"  {rk:2d}. {color_ratio:<12s} ({rec['deck']['ratio']:<9s}) | 总评 {rat['finalRating']} (有效三维 {est['effective_total']}, 溢{est['overflow_loss']}) | "
            f"{sp_desc} 选拔[{ex_s}] | {rec['act_label']} {tag}"
        )


if __name__ == "__main__":
    main()
