import json
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

PLANNER_DIR = Path(__file__).resolve().parent
ROOT_DIR = PLANNER_DIR.parent
if str(PLANNER_DIR) not in sys.path:
    sys.path.insert(0, str(PLANNER_DIR))

import hif_planner as hp


def find_node_exe():
    exe = shutil.which("node")
    if exe:
        return exe
    win_default = Path(r"C:\Program Files\nodejs\node.exe")
    if win_default.exists():
        return str(win_default)
    return None


class HifPlannerUnitTest(unittest.TestCase):
    def test_deck_ratios_28_complete(self):
        self.assertEqual(len(hp.DECK_RATIOS), 28)
        counts_list = [sc for _, sc in hp.DECK_RATIOS]
        self.assertEqual(len(set(counts_list)), 28)
        expected = {
            (n1, n2, n3)
            for n3 in range(7)
            for n1 in range(7)
            for n2 in range(7)
            if n1 + n2 + n3 == 6
        }
        self.assertEqual(set(counts_list), expected)

    def test_calc_segmented_score_boundaries(self):
        segs = hp.ROUND1_SEGMENTS  # (30,70,100), (70,100,30), (100,120,20), (120,140,10)
        self.assertEqual(hp.calc_segmented_score(0, segs), 0.0)
        self.assertEqual(hp.calc_segmented_score(-5, segs), 0.0)
        self.assertEqual(hp.calc_segmented_score(30, segs), 0.0)
        self.assertEqual(hp.calc_segmented_score(70, segs), 4000.0)
        self.assertEqual(hp.calc_segmented_score(100, segs), 4900.0)
        self.assertEqual(hp.calc_segmented_score(120, segs), 5300.0)
        self.assertEqual(hp.calc_segmented_score(140, segs), 5500.0)
        self.assertEqual(hp.calc_segmented_score(200, segs), 5500.0)

    def test_get_sp_events_from_seq_slots(self):
        # 1->主1副2, 2->主2副1, 3->主3副2 (HIF 实测规则)
        seq = (1, 2, 3, 1, 2, 3, 1, 2)
        ev0, ev1, ev2 = hp.get_sp_events_from_seq(seq)
        # w=0(p=60,o=20):1 -> ev0+=60, ev1+=20
        # w=1(p=80,o=50):2 -> ev1+=80, ev0+=50
        # w=2(p=80,o=20):3 -> ev2+=80, ev1+=20
        self.assertEqual(ev0[0], 60)
        self.assertEqual(ev1[0], 20)
        self.assertEqual(ev1[1], 80)
        self.assertEqual(ev0[1], 50)
        self.assertEqual(ev2[0], 80)
        self.assertEqual(ev1[2], 20)
        self.assertEqual(len(ev0), 6)
        self.assertEqual(len(ev1), 8)
        self.assertEqual(len(ev2), 2)

    def test_pick_best_color_at_blue_p0_8_regression(self):
        pool = []
        for idx in range(1, 7):
            pool.append({
                "card": {"id": idx},
                "owned": True,
                "is_sp": idx <= 2,
                "locked": False,
                "self_flat": 100 + idx * 10,
                "max_flat": 150 + idx * 10,
                "self_pct": 10.0,
                "max_pct": 15.0,
            })
        # need < min_sp 应直接返回 None
        self.assertIsNone(
            hp.pick_best_color_at_blue(
                pool=pool, need=2, min_sp=3, allow_borrow=False, extra_must_ids=set(), blue_approx=800.0
            )
        )
        # 锁入非 SP 卡导致剩余名额无法凑够 min_sp（need_more_sp > rem_need），必须返回 None 而非负索引切片
        pool_locked_non_sp = [dict(x) for x in pool]
        pool_locked_non_sp[2] = dict(pool_locked_non_sp[2], locked=True)  # id=3 非 SP 锁定
        self.assertIsNone(
            hp.pick_best_color_at_blue(
                pool=pool_locked_non_sp, need=2, min_sp=2, allow_borrow=False, extra_must_ids=set(), blue_approx=800.0
            )
        )
        # 正常情况严格返回 need 张卡
        picks = hp.pick_best_color_at_blue(
            pool=pool, need=3, min_sp=1, allow_borrow=False, extra_must_ids=set(), blue_approx=800.0
        )
        self.assertIsNotNone(picks)
        self.assertEqual(len(picks), 3)

    def test_allocate_business_stats_cap_and_sum(self):
        for pre in ((2500, 2600, 1000), (3100, 3150, 3180), (1500, 1200, 800)):
            res = hp.allocate_business_stats(pre)
            c0, c1, c2 = res["capped_stats"]
            self.assertLessEqual(c0, hp.STAT_CAP)
            self.assertLessEqual(c1, hp.STAT_CAP)
            self.assertLessEqual(c2, hp.STAT_CAP)
            self.assertEqual(res["effective_total"], c0 + c1 + c2)
            self.assertLessEqual(res["effective_total"], sum(res["raw_stats"]))

    def test_base_hif_actions_defaults(self):
        self.assertEqual(hp.BASE_HIF_ACTIONS["B39"], 16)
        self.assertEqual(hp.BASE_HIF_ACTIONS["B40"], 30)
        self.assertEqual(hp.BASE_HIF_ACTIONS["B41"], 0)
        self.assertEqual(hp.BASE_HIF_ACTIONS["B46"], 0)

    def test_cross_language_parity_with_js_planner(self):
        node_exe = find_node_exe()
        if not node_exe:
            self.skipTest("未找到 Node.js 可执行文件")
        js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
        script = (
            "const hp = require(process.argv[1]);\n"
            "const spGroups = hp.precomputeSpGroups().map((g) => ({\n"
            "  key: g.key,\n"
            "  pair: g.pair,\n"
            "  variants: g.variants.map((v) => ({ seq: v.seq, events: v.events })),\n"
            "}));\n"
            "const ratings = [];\n"
            "for (const eff of [0, 4500, 7000, 9600]) {\n"
            "  for (const r1 of [0, 70, 140]) {\n"
            "    for (const r2 of [0, 150, 240]) {\n"
            "      for (const star of [0, 1335]) {\n"
            "        ratings.push({ eff, r1, r2, star, finalRating: hp.calcHifRating(eff, r1, r2, star).finalRating });\n"
            "      }\n"
            "    }\n"
            "  }\n"
            "}\n"
            "console.log(JSON.stringify({\n"
            "  spGroups,\n"
            "  BASE_HIF_ACTIONS: hp.BASE_HIF_ACTIONS,\n"
            "  CHAR_BASE_STATS: hp.CHAR_BASE_STATS,\n"
            "  ratings,\n"
            "}));\n"
        )
        res = subprocess.run(
            [node_exe, "-e", script, str(js_path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
        )
        js_data = json.loads(res.stdout)

        py_sp_groups = [
            {
                "key": g["key"],
                "pair": list(g["pair"]),
                "variants": [
                    {"seq": list(v["seq"]), "events": [list(a) for a in v["events"]]}
                    for v in g["variants"]
                ],
            }
            for g in hp.UNIQUE_SP_GROUPS
        ]
        self.assertEqual(py_sp_groups, js_data["spGroups"])
        self.assertEqual(hp.BASE_HIF_ACTIONS, js_data["BASE_HIF_ACTIONS"])
        self.assertEqual(hp.CHAR_BASE_STATS, js_data["CHAR_BASE_STATS"])

        for item in js_data["ratings"]:
            py_r = hp.calc_hif_rating(item["eff"], item["r1"], item["r2"], item["star"])
            self.assertEqual(py_r["finalRating"], item["finalRating"], msg=f"case={item}")

    def test_cli_non_scan_smoke(self):
        if not hp.CARDS_JSON.exists() or not hp.CIDOL_JSON.exists():
            self.skipTest("缺少 cards_data.json 或 cidol.json")
        env = dict(os.environ)
        env["PYTHONIOENCODING"] = "utf-8"
        res = subprocess.run(
            [sys.executable, str(PLANNER_DIR / "hif_planner.py"), "--idol", "咲季"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )
        self.assertEqual(res.returncode, 0, msg=res.stderr)
        self.assertIn("28种全配比", res.stdout)


if __name__ == "__main__":
    unittest.main()
