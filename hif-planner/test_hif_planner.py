import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from PIL import Image

PLANNER_DIR = Path(__file__).resolve().parent
ROOT_DIR = PLANNER_DIR.parent
SCRIPTS_DIR = ROOT_DIR / "scripts"
for p in (str(PLANNER_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import hif_planner as hp
import extract_excel as ee
import import_assets as ia
import generate_slang_sheet as gss
import build_support_fingerprints as bsf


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
        self.assertEqual(hp.BASE_HIF_ACTIONS["B40"], 34)
        self.assertEqual(hp.BASE_HIF_ACTIONS["B41"], 0)
        self.assertEqual(hp.BASE_HIF_ACTIONS["B46"], 0)
        strict_acts = hp.enumerate_valid_hif_action_counts("strict")
        self.assertEqual(len(strict_acts), 1)
        self.assertEqual(strict_acts[0]["consult"], 3)
        self.assertEqual(strict_acts[0]["supply"], 5)
        self.assertEqual(strict_acts[0]["outing"], 1)
        self.assertEqual(strict_acts[0]["special"], 0)
        self.assertIn("5日外出", strict_acts[0]["path_example"])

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

    def test_issue10_170_cidol_exact_stats_and_js_parity(self):
        cidol_items = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        base_cards = [c for c in cidol_items if not c.get("isSkinVariant")]
        self.assertEqual(len(base_cards), 170)

        by_key = {c["key"]: c for c in cidol_items}
        # 14 名角色 3-000 常规 SSR 与 CHAR_BASE_STATS 完全一致
        for ch, expected in hp.CHAR_BASE_STATS.items():
            self.assertEqual(hp.get_idol_real_stats(by_key[f"{ch}-3-000"]), expected)
            self.assertEqual(hp.get_idol_real_stats({"character": ch}), expected)

        # 特训模板特殊 SSR 与 SR/R 精确校验
        self.assertEqual(
            hp.get_idol_real_stats(by_key["hrnm-3-002"]),
            {"vo": 80, "da": 115, "vi": 120, "voRate": 13.0, "daRate": 21.5, "viRate": 25.5},
        )
        self.assertEqual(
            hp.get_idol_real_stats(by_key["kllj-3-005"]),
            {"vo": 100, "da": 105, "vi": 125, "voRate": 18.0, "daRate": 23.0, "viRate": 21.0},
        )
        self.assertEqual(
            hp.get_idol_real_stats(by_key["shro-2-000"]),
            {"vo": 125, "da": 120, "vi": 90, "voRate": 25.0, "daRate": 18.5, "viRate": 12.0},
        )
        self.assertEqual(
            hp.get_idol_real_stats(by_key["shro-1-000"]),
            {"vo": 120, "da": 115, "vi": 85, "voRate": 24.0, "daRate": 16.5, "viRate": 11.0},
        )

        node_exe = find_node_exe()
        if node_exe:
            js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
            script = (
                "const fs = require('fs');\n"
                "const hp = require(process.argv[1]);\n"
                "const cidol = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));\n"
                "const out = {};\n"
                "for (const c of cidol) out[c.key] = hp.getIdolRealStats(c);\n"
                "console.log(JSON.stringify(out));\n"
            )
            res = subprocess.run(
                [node_exe, "-e", script, str(js_path), str(hp.CIDOL_JSON)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            js_stats = json.loads(res.stdout)
            for c in cidol_items:
                self.assertEqual(hp.get_idol_real_stats(c), js_stats[c["key"]], msg=c["key"])

    def test_issue12_and_issue13_drink_rules_and_python_sync(self):
        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidol_items = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidol_items}

        def make_box(keys):
            b = {c["supportKey"]: -1 for c in cards if c.get("supportKey")}
            for k in keys:
                b[k] = 4
            return b

        # 1. #13 ① da_sp_count == 0 时含小饮料 2-0007 的 5 卡盒不再被误删
        sense_drink_box = make_box(["2-0007", "3-0085", "3-0030", "3-0069", "3-0064"])
        r_no_da_sp = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"],
            box_lbs=sense_drink_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            scan_routes=False,
            sp_seq_fixed=(1, 1, 1, 1, 1, 1, 1, 1),  # 莉波一属为黄(Vi)，0 次蓝 SP
        )
        self.assertTrue(r_no_da_sp["ok"])
        self.assertFalse(r_no_da_sp["best"]["deck"]["mini_drink_active"])
        self.assertEqual(r_no_da_sp["best"]["mini_drinks"], 0)

        # 2. #12 ① calc_item=False 时不白送任何道具饮料
        r_no_item = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"],
            box_lbs=sense_drink_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            calc_item=False,
            scan_routes=False,
            sp_seq_fixed=(2, 2, 2, 2, 2, 2, 2, 2),
        )
        self.assertTrue(r_no_item["ok"])
        self.assertEqual(r_no_item["best"]["extra_drinks"], 0)
        self.assertFalse(r_no_item["best"]["deck"]["mini_drink_active"])
        self.assertFalse(r_no_item["best"]["deck"]["trifold_drink_active"])
        self.assertFalse(r_no_item["best"]["deck"]["big_drink_active"])

        # 3. #12 ② & #13 ② 覆盖 B25=2 / B25=0 动态控制感性大饮料瓶数与激活态
        r_b25_2 = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"],
            box_lbs=sense_drink_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            action_overrides={"B25": 2},
            scan_routes=False,
            sp_seq_fixed=(2, 2, 2, 2, 2, 2, 2, 2),
        )
        self.assertTrue(r_b25_2["ok"])
        self.assertTrue(r_b25_2["best"]["deck"]["big_drink_active"])
        self.assertEqual(r_b25_2["best"]["big_drinks"], 2)

        r_b25_0 = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"],
            box_lbs=sense_drink_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            action_overrides={"B25": 0},
            scan_routes=False,
            sp_seq_fixed=(2, 2, 2, 2, 2, 2, 2, 2),
        )
        self.assertTrue(r_b25_0["ok"])
        self.assertFalse(r_b25_0["best"]["deck"]["big_drink_active"])
        self.assertEqual(r_b25_0["best"]["big_drinks"], 0)

        # 4. #12 ③ 三折叠 rawDa < 700 时跳过假激活，保留不激活同卡组参选
        amao_tri_box = {c["supportKey"]: -1 for c in cards if c.get("supportKey")}
        for k in ("3-0064", "3-0099", "3-0107", "3-0122", "3-0085"):
            amao_tri_box[k] = 0
        r_low_da = hp.solve_best_hif_deck(
            by_key["amao-3-000"],
            box_lbs=amao_tri_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            mem_flat=(0, 0, -2500),
        )
        self.assertTrue(r_low_da["ok"])
        da_idx = r_low_da["slot_attrs"].index(2)
        self.assertLess(r_low_da["best"]["est"]["raw_stats"][da_idx], 700)
        self.assertFalse(r_low_da["best"]["deck"]["trifold_drink_active"])
        self.assertEqual(r_low_da["best"]["trifold_drinks"], 0)

        # 5. #12 ④ 理性对称大饮料 3-0038 联动
        logic_big_box = make_box(["3-0038", "3-0069", "3-0092", "3-0105", "3-0094"])
        r_logic_big = hp.solve_best_hif_deck(
            by_key["amao-3-002"],
            box_lbs=logic_big_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
        )
        self.assertTrue(r_logic_big["ok"])
        self.assertTrue(r_logic_big["best"]["deck"]["big_drink_active"])
        self.assertEqual(r_logic_big["best"]["big_drinks"], 4)

        # 6. #13 ③ 单锁一测时二测/三测保持自由寻优 (1 * 3 * 3 = 9 种)
        cfg_part = hp.HIFRouteConfig(
            name="test",
            slot_attrs=(3, 2, 1),
            idol_plan=1,
            exam1_ratio=(0.0, 100.0, 0.0),
            exam2_ratio=None,
            exam3_ratio=None,
        )
        ex_vars = hp.build_exam_variants(cfg_part, scan_routes=True)
        self.assertEqual(len(ex_vars), 9)
        self.assertTrue(all(v["targets"][0] == 1 for v in ex_vars))
        self.assertEqual({v["targets"][1] for v in ex_vars}, {0, 1, 2})
        self.assertEqual({v["targets"][2] for v in ex_vars}, {0, 1, 2})

        # 7. #13 ④ 配比颜色标签、primary_min_sp 与角色+流派通用检索
        self.assertEqual(hp.format_slot_ratio((3, 2, 1), (2, 4, 0)), "2黄 / 4蓝")
        idol_sense, _ = hp.resolve_idol(cidol_items, "莉波 感性")
        self.assertEqual(idol_sense["character"], "hrnm")
        self.assertEqual(idol_sense["plan"], "Sense")
        idol_compact, _ = hp.resolve_idol(cidol_items, "葛城リーリヤ理性")
        self.assertEqual(idol_compact["character"], "kllj")
        self.assertEqual(idol_compact["plan"], "Logic")

        r_sp2 = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"],
            box_lbs=None,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=2,
        )
        self.assertTrue(r_sp2["ok"])
        sp_c = r_sp2["best"]["sp_counts"]
        max_sp = max(sp_c)
        deck_cards = r_sp2["best"]["deck"]["cards"]
        self.assertTrue(
            any(
                sp_c[s] == max_sp and sum(1 for c in deck_cards if c["slot"] == s + 1 and c["isSp"]) >= 2
                for s in range(3)
            )
        )

    def test_issue8_extract_excel_shared_formula_and_slot3_route_defaults(self):
        with tempfile.TemporaryDirectory() as td:
            xlsx_p = Path(td) / "shared_test.xlsx"
            wb_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                '<sheets><sheet name="路线" sheetId="1" r:id="rId1"/></sheets></workbook>'
            )
            rels_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
                'Target="worksheets/sheet1.xml"/></Relationships>'
            )
            # 包含三属 SP (D16=3) 与 shared 公式 (E1 -> E2)
            sh_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                '<row r="1"><c r="A1"><v>10</v></c><c r="E1"><f t="shared" ref="E1:E2" si="0">A1+$A$1</f><v>20</v></c></row>'
                '<row r="2"><c r="A2"><v>5</v></c><c r="E2"><f t="shared" si="0"/><v>15</v></c></row>'
                '<row r="11"><c r="D11"><v>100</v></c></row>'
                '<row r="12"><c r="D12"><v>0</v></c></row>'
                '<row r="13"><c r="D13"><v>0</v></c></row>'
                + "".join(f'<row r="{r}"><c r="D{r}"><v>3</v></c></row>' for r in range(16, 24))
                + "</sheetData></worksheet>"
            )
            with zipfile.ZipFile(xlsx_p, "w") as zf:
                zf.writestr("xl/workbook.xml", wb_xml)
                zf.writestr("xl/_rels/workbook.xml.rels", rels_xml)
                zf.writestr("xl/worksheets/sheet1.xml", sh_xml)

            wb = ee.WorkbookReader(str(xlsx_p))
            self.assertEqual(wb.get("路线", "E", 1), (20, "A1+$A$1"))
            self.assertEqual(wb.get("路线", "E", 2), (15, "A2+$A$1"))
            d = ee.eval_route_defaults(wb)
            # 8 次全打三属 SP：D12=0 回退默认 10% (选拔+50)，一属 200+500=700（不误吃副属性），二属 200+50+340=590，三属 200+800=1000
            self.assertEqual(d["B11"], 700)
            self.assertEqual(d["B12"], 590)
            self.assertEqual(d["B13"], 1000)
            self.assertEqual(d["B20"], 8)
            self.assertEqual(d["B21"], 8)

    def test_issue17_python_build_scripts(self):
        # 1. import_assets.py CIDOL_RE 边界与变体号过滤
        self.assertEqual(ia.classify_image_name("cidol-amao-3-000"), ("cidol", "cidol/cidol-amao-3-000_1.webp"))
        self.assertEqual(ia.classify_image_name("cidol-amao-3-000_0"), ("cidol", "cidol/cidol-amao-3-000_0.webp"))
        self.assertEqual(ia.classify_image_name("cidol-amao-3-000_1"), ("cidol", "cidol/cidol-amao-3-000_1.webp"))
        self.assertEqual(ia.classify_image_name("img_general_cidol-amao-3-000_0_full"), ("cidol", "cidol/cidol-amao-3-000_0.webp"))
        for bad_name in (
            "mycidol-amao-3-000",
            "abc1cidol-amao-3-000_1",
            "cidol-amao-3-000_2",
            "cidol-amao-3-000_3",
            "cidol-amao-3-000-12",
            "cidol-amao-3-000_icon",
            "cidol-amao-3-000_thumb",
            "cidol-amao-3-000_mini",
            "cidol-amao-3-000_sd",
            "thumb_cidol-amao-3-000_1",
        ):
            self.assertIsNone(ia.classify_image_name(bad_name), msg=f"{bad_name} 应被拒绝")

        # 2. generate_slang_sheet.py 字体回退、空/字符串稀有度、缺卡面灰色占位框与原子 JPEG 写入
        fallback_font = gss.get_font(("/nonexistent/font_a.ttf", "/nonexistent/font_b.ttc"), 16)
        self.assertIsNotNone(fallback_font)
        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            sample_cards = [
                {"supportKey": "3-0001", "rarity": "3", "attr": 1, "plan": 1, "isSp": 1, "alias": "测试SSR", "jpName": "テストSSR"},
                {"supportKey": "2-0001", "rarity": None, "attr": 2, "plan": 0, "isSp": 0, "alias": "缺图SR", "jpName": "テストSR"},
            ]
            sup_meta = {"3-0001": {"key": "3-0001", "image": "assets/cards/missing.webp", "order": 100}}
            canvas = gss.render_slang_sheet(sample_cards, sup_meta, assets_dir=td_path)
            out_jpg = td_path / "s_card_slang_sheet.jpg"
            q, size = gss.atomic_save_jpeg(canvas, [out_jpg])
            self.assertIn(q, (85, 82, 78))
            self.assertTrue(out_jpg.is_file() and size > 1000)
            self.assertFalse((td_path / "s_card_slang_sheet.jpg.tmp").exists())
            with Image.open(out_jpg) as verify_im:
                self.assertEqual(verify_im.format, "JPEG")

        # 3. build_support_fingerprints.py RGBA 白底合成、缺图闸门与原子写入
        rgba_transparent = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
        for y in range(10, 30):
            for x in range(10, 30):
                rgba_transparent.putpixel((x, y), (220, 40, 60, 255))
        rgb_white = Image.new("RGB", (40, 40), (255, 255, 255))
        for y in range(10, 30):
            for x in range(10, 30):
                rgb_white.putpixel((x, y), (220, 40, 60))
        self.assertEqual(bsf.extract_quantized_vector(rgba_transparent), bsf.extract_quantized_vector(rgb_white))

        with tempfile.TemporaryDirectory() as td:
            pub = Path(td)
            (pub / "data").mkdir(parents=True)
            (pub / "assets" / "cards").mkdir(parents=True)
            (pub / "data" / "support.json").write_text(
                json.dumps([{"key": "3-0001", "rarity": "3", "number": "0001", "attr": "vo"}]),
                encoding="utf-8",
            )
            out_fp = pub / "data" / "support-fingerprints.json"
            # 缺图时必须抛错且不得写出残缺 JSON
            with self.assertRaises(FileNotFoundError):
                bsf.build_fingerprints(pub, out_path=out_fp)
            self.assertFalse(out_fp.exists())

            # 补齐图片后原子生成成功
            rgb_white.save(pub / "assets" / "cards" / "s_card-3-0001.webp", format="WEBP")
            info = bsf.build_fingerprints(pub, out_path=out_fp)
            self.assertEqual(info["card_count"], 1)
            self.assertTrue(out_fp.is_file())
            fp_data = json.loads(out_fp.read_text(encoding="utf-8"))
            self.assertEqual(fp_data["keys"], ["3-0001"])

    def test_official_char_attr_profile_and_exam_lines(self):
        """全部 14 位偶像官方属性倾向表、单极/均衡审查线与麻央/莉莉娅双端一致性校验。"""
        expected = {
            "hski": ("balanced", (3, 2, 1), (1871, 1392, 1088)),
            "ttmr": ("mono",     (1, 2, 3), (1960, 1307, 1089)),
            "fktn": ("mono",     (2, 3, 1), (1960, 1307, 1089)),
            "atbm": ("mono",     (2, 1, 3), (1960, 1307, 1089)),
            "amao": ("mono",     (1, 3, 2), (1960, 1307, 1089)),
            "kllj": ("balanced", (3, 2, 1), (1871, 1392, 1088)),
            "kcna": ("mono",     (2, 3, 1), (1960, 1307, 1089)),
            "ssmk": ("mono",     (2, 3, 1), (1960, 1307, 1089)),
            "shro": ("balanced", (1, 2, 3), (1871, 1392, 1088)),
            "jsna": ("balanced", (3, 1, 2), (1871, 1392, 1088)),
            "hmsz": ("mono",     (1, 3, 2), (1960, 1307, 1089)),
            "hume": ("balanced", (2, 1, 3), (1871, 1392, 1088)),
            "hrnm": ("balanced", (3, 2, 1), (1871, 1392, 1088)),
            "hkne": ("mono",     (3, 1, 2), (1960, 1307, 1089)),
        }
        for ch, (tend, order, lines) in expected.items():
            self.assertEqual(hp.get_idol_tendency({"character": ch}), tend)
            self.assertEqual(hp.get_idol_attr_order({"character": ch}), order)
            self.assertEqual(hp.get_idol_exam_lines({"character": ch}), lines)

        # 均衡审查线营业分配优先保证二属 >= 1392
        biz = hp.allocate_business_stats((2400, 1300, 1200), exam_lines=hp.HIF_EXAM_LINES_BALANCED)
        self.assertTrue(biz["exam_passed"])
        self.assertGreaterEqual(biz["capped_stats"][1], 1392)

        # 麻央 見て + 锁定红蓝回忆与全红选拔：Python 端同样三项全过单极线 [1960, 1307, 1089]
        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidols = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidols if not c.get("isSkinVariant")}
        r_mao = hp.solve_best_hif_deck(
            by_key["amao-3-015"],
            box_lbs=None,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            mem_pct=(11.2, 0.0, 11.2),
            mem_flat=(0, 80, 0),
            exam_attr_locks=(1, 1, 1),
        )
        self.assertTrue(r_mao["ok"])
        self.assertEqual(r_mao["tendency"], "mono")
        self.assertEqual(r_mao["slot_attrs"], (1, 3, 2))
        self.assertEqual(r_mao["exam_lines"], (1960, 1307, 1089))
        self.assertTrue(r_mao["best"]["est"]["exam_passed"])
        self.assertEqual(r_mao["best"]["est"]["rating"]["finalRating"], 35272)

    def test_auto_memory_selection_and_js_parity(self):
        """未指定回忆时，Python 端自动在三组标准回忆中联合择优，并与 JS 端 100% 一致。"""
        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidols = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidols if not c.get("isSkinVariant")}

        # 1. 秦谷美铃 VEIL：自动选一三属% (11.2, 0.0, 11.2) + (0, 80, 0)，高于固定回忆
        r_veil_fixed = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            box_lbs=None,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
            auto_memory=False,
        )
        r_veil_auto = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            box_lbs=None,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
        )
        self.assertTrue(r_veil_fixed["ok"] and r_veil_auto["ok"])
        self.assertFalse(r_veil_fixed["auto_memory"])
        self.assertTrue(r_veil_auto["auto_memory"])
        self.assertEqual(r_veil_auto["mem_pct"], (11.2, 0.0, 11.2))
        self.assertEqual(r_veil_auto["mem_flat"], (0, 80, 0))
        self.assertGreater(
            r_veil_auto["best"]["est"]["rating"]["finalRating"],
            r_veil_fixed["best"]["est"]["rating"]["finalRating"],
        )

        # 2. 十王星南 小さな野望 jsna-3-000：SP副属性动态寻优 8次蓝+黄，自动选一三属% (11.2, 0.0, 11.2) + (0, 80, 0)
        r_sena_auto = hp.solve_best_hif_deck(
            by_key["jsna-3-000"],
            box_lbs=None,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
        )
        self.assertTrue(r_sena_auto["ok"])
        self.assertTrue(r_sena_auto["auto_memory"])
        self.assertEqual(r_sena_auto["mem_pct"], (11.2, 0.0, 11.2))
        self.assertEqual(r_sena_auto["mem_flat"], (0, 80, 0))
        self.assertEqual(r_sena_auto["best"]["sp_sub_seq"], (1, 1, 1, 1, 1, 1, 1, 1))
        self.assertEqual(r_sena_auto["best"]["est"]["rating"]["finalRating"], 35564)

        # 3. 跨语言一致性校验：Python 与 JS 自动回忆及 SP 副属性结果分毫不差
        node_exe = find_node_exe()
        if node_exe:
            js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
            plugin_dir = ROOT_DIR / "koishi-plugin"
            script = (
                "const fs = require('fs');\n"
                "const path = require('path');\n"
                "const hp = require(process.argv[1]);\n"
                "const dir = process.argv[2];\n"
                "const engine = hp.loadHifEngine(dir);\n"
                "const cidol = JSON.parse(fs.readFileSync(path.join(dir, 'data/cidol.json'), 'utf8'));\n"
                "const support = JSON.parse(fs.readFileSync(path.join(dir, 'data/support.json'), 'utf8'));\n"
                "const cMap = Object.fromEntries(cidol.map(x => [x.key, x]));\n"
                "const sMap = Object.fromEntries(support.map(x => [x.key, x]));\n"
                "const out = {};\n"
                "for (const k of ['hmsz-3-016', 'jsna-3-000']) {\n"
                "  const r = hp.solveBestHifDeck(cMap[k], null, engine, sMap, { primaryMinSp: 1 }).result;\n"
                "  out[k] = { rating: r.rating.finalRating, eff: r.effectiveTotal, memPct: r.memPct, memFlat: r.memFlat, autoMemory: r.autoMemory, spSeq: r.spSeq, spSubSeq: r.spSubSeq };\n"
                "}\n"
                "console.log(JSON.stringify(out));\n"
            )
            res = subprocess.run(
                [node_exe, "-e", script, str(js_path), str(plugin_dir)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            js_out = json.loads(res.stdout)
            for k, py_r in (("hmsz-3-016", r_veil_auto), ("jsna-3-000", r_sena_auto)):
                self.assertEqual(py_r["best"]["est"]["rating"]["finalRating"], js_out[k]["rating"], msg=k)
                self.assertEqual(py_r["best"]["est"]["effective_total"], js_out[k]["eff"], msg=k)
                self.assertEqual(list(py_r["mem_pct"]), js_out[k]["memPct"], msg=k)
                self.assertEqual(list(py_r["mem_flat"]), js_out[k]["memFlat"], msg=k)
                self.assertEqual(list(py_r["best"]["sp_seq"]), js_out[k]["spSeq"], msg=k)
                self.assertEqual(list(py_r["best"]["sp_sub_seq"]), js_out[k]["spSubSeq"], msg=k)
                for p, q in zip(py_r["best"]["sp_seq"], py_r["best"]["sp_sub_seq"]):
                    self.assertNotEqual(p, q, msg=k)
                self.assertTrue(js_out[k]["autoMemory"])

        # 4. 审查回归 #2/#3/#7：list 锁色不崩、负 mem_pct 与浮点 mem_flat 打印不崩、局部 biz_cache 不污染 _BIZ_CACHE
        import io
        from contextlib import redirect_stdout

        before_cache_sz = len(hp._BIZ_CACHE)
        r_list = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            scan_routes=False,
            exam_attr_locks=[1, 0, 0],
            exam1_ratio=[100.0, 0.0, 0.0],
        )
        self.assertTrue(r_list["ok"])

        r_neg_flt = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            scan_routes=False,
            mem_pct=(-5.0, 11.2, 0.0),
            mem_flat=(0.5, 0.0, 80.0),
        )
        self.assertTrue(r_neg_flt["ok"])
        buf = io.StringIO()
        with redirect_stdout(buf):
            hp.print_solution(
                1,
                r_neg_flt["best"],
                r_neg_flt["real_stats"],
                r_neg_flt["slot_attrs"],
                (-5.0, 11.2, 0.0),
                {c["id"]: c for c in cards},
                False,
            )
        out_txt = buf.getvalue()
        self.assertIn("红-5%/+0.5固 / 黄+11.2% / 蓝+80固", out_txt)
        self.assertNotIn("+-", out_txt)

        r_int = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            scan_routes=False,
            mem_flat=(0, 0, 80),
        )
        self.assertTrue(r_int["ok"])
        self.assertIsInstance(r_int["best"]["est"]["effective_total"], int)
        self.assertEqual(len(hp._BIZ_CACHE), before_cache_sz)

        # 畸形长度 mem_pct 返回 ok=False
        r_bad = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            scan_routes=False,
            mem_pct=(11.2, 11.2),
        )
        self.assertFalse(r_bad["ok"])

    def test_logic_default_ban_mini_drink_and_opt_in_matches_js(self):
        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidol = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidol if isinstance(c, dict) and c.get("key")}
        support = json.loads((ROOT_DIR / "koishi-plugin" / "data" / "support.json").read_text(encoding="utf-8"))

        # 构造携带小饮料与马自立的典型理性 BOX，验证理性默认不带小饮料、开启后携带，且感性不受影响
        logic_box = {s["key"]: -1 for s in support}
        for k in ("2-0007", "3-0069", "3-0092", "3-0105", "3-0094", "3-0063", "3-0099"):
            logic_box[k] = 4

        r_logic_def = hp.solve_best_hif_deck(
            by_key["fktn-3-000"],
            box_lbs=logic_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
            scan_routes=True,
        )
        r_logic_opt = hp.solve_best_hif_deck(
            by_key["fktn-3-000"],
            box_lbs=logic_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
            scan_routes=True,
            allow_logic_mini_drink=True,
        )
        self.assertTrue(r_logic_def["ok"])
        self.assertTrue(r_logic_opt["ok"])
        self.assertTrue(r_logic_def["mini_drink_banned"])
        self.assertFalse(r_logic_opt["mini_drink_banned"])
        self.assertFalse(any(c["isMiniDrink"] for c in r_logic_def["best"]["deck"]["cards"]))
        self.assertTrue(any(c["isMiniDrink"] for c in r_logic_opt["best"]["deck"]["cards"]))
        self.assertGreater(
            r_logic_opt["best"]["est"]["rating"]["finalRating"],
            r_logic_def["best"]["est"]["rating"]["finalRating"],
        )

        # 感性流派默认即可携带小饮料
        r_sense_def = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"],
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
            scan_routes=True,
        )
        self.assertTrue(r_sense_def["ok"])
        self.assertFalse(r_sense_def["mini_drink_banned"])
        self.assertTrue(any(c["isMiniDrink"] for c in r_sense_def["best"]["deck"]["cards"]))

        node_exe = find_node_exe()
        if node_exe:
            js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
            plugin_dir = ROOT_DIR / "koishi-plugin"
            script = (
                "const fs = require('fs'), path = require('path');\n"
                "const hp = require(process.argv[1]);\n"
                "const dir = process.argv[2];\n"
                "const box = JSON.parse(process.argv[3]);\n"
                "const eng = hp.loadHifEngine(dir);\n"
                "const cid = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/cidol.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const sup = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/support.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const r0 = hp.solveBestHifDeck(cid['fktn-3-000'], box, eng, sup, { primaryMinSp: 1 }).result;\n"
                "const r1 = hp.solveBestHifDeck(cid['fktn-3-000'], box, eng, sup, { primaryMinSp: 1, allowLogicMiniDrink: true }).result;\n"
                "console.log(JSON.stringify({\n"
                "  def: { rating: r0.rating.finalRating, eff: r0.effectiveTotal, mini: r0.cards.some(c=>c.isMiniDrink) },\n"
                "  opt: { rating: r1.rating.finalRating, eff: r1.effectiveTotal, mini: r1.cards.some(c=>c.isMiniDrink) },\n"
                "}));\n"
            )
            res = subprocess.run(
                [node_exe, "-e", script, str(js_path), str(plugin_dir), json.dumps(logic_box)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            js_out = json.loads(res.stdout)
            self.assertEqual(r_logic_def["best"]["est"]["rating"]["finalRating"], js_out["def"]["rating"])
            self.assertEqual(r_logic_def["best"]["est"]["effective_total"], js_out["def"]["eff"])
            self.assertEqual(js_out["def"]["mini"], False)
            self.assertEqual(r_logic_opt["best"]["est"]["rating"]["finalRating"], js_out["opt"]["rating"])
            self.assertEqual(r_logic_opt["best"]["est"]["effective_total"], js_out["opt"]["eff"])
            self.assertEqual(js_out["opt"]["mini"], True)

    def test_idol_potential3_matches_js_including_special_card(self):
        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidol = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidol if isinstance(c, dict) and c.get("key")}

        r_hrnm_0 = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"], cards=cards, compiled=compiled, pct_table=pct_table, primary_min_sp=1, scan_routes=True
        )
        r_hrnm_3 = hp.solve_best_hif_deck(
            by_key["hrnm-3-017"], cards=cards, compiled=compiled, pct_table=pct_table, primary_min_sp=1, scan_routes=True, idol_potential3=True
        )
        r_ybb_3 = hp.solve_best_hif_deck(
            by_key["fktn-3-001"], cards=cards, compiled=compiled, pct_table=pct_table, primary_min_sp=1, scan_routes=True, idol_potential3=True
        )
        self.assertTrue(r_hrnm_3["ok"] and r_ybb_3["ok"])
        self.assertGreater(
            r_hrnm_3["best"]["est"]["rating"]["finalRating"],
            r_hrnm_0["best"]["est"]["rating"]["finalRating"],
        )
        self.assertEqual(r_ybb_3["potential3_bonus"], {"voRate": 5.0, "daRate": 3.0, "viRate": 0.0})

        node_exe = find_node_exe()
        if node_exe:
            js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
            plugin_dir = ROOT_DIR / "koishi-plugin"
            script = (
                "const fs = require('fs'), path = require('path');\n"
                "const hp = require(process.argv[1]);\n"
                "const dir = process.argv[2];\n"
                "const eng = hp.loadHifEngine(dir);\n"
                "const cid = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/cidol.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const sup = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/support.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const out = {};\n"
                "for (const k of ['hrnm-3-017', 'fktn-3-001']) {\n"
                "  const r = hp.solveBestHifDeck(cid[k], null, eng, sup, { primaryMinSp: 1, idolPotential3: true }).result;\n"
                "  out[k] = { rating: r.rating.finalRating, eff: r.effectiveTotal };\n"
                "}\n"
                "console.log(JSON.stringify(out));\n"
            )
            res = subprocess.run(
                [node_exe, "-e", script, str(js_path), str(plugin_dir)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            js_out = json.loads(res.stdout)
            self.assertEqual(r_hrnm_3["best"]["est"]["rating"]["finalRating"], js_out["hrnm-3-017"]["rating"])
            self.assertEqual(r_hrnm_3["best"]["est"]["effective_total"], js_out["hrnm-3-017"]["eff"])
            self.assertEqual(r_ybb_3["best"]["est"]["rating"]["finalRating"], js_out["fktn-3-001"]["rating"])
            self.assertEqual(r_ybb_3["best"]["est"]["effective_total"], js_out["fktn-3-001"]["eff"])

    def test_all_10_drink_item_cards_and_js_parity(self):
        """验证全部 10 张官方产饮料 S 卡（含土豆雷/大狗叫/化妆谷/三色老师）在 Python 与 JS 双端 100% 一致。"""
        self.assertEqual(len(hp.DRINK_ITEM_SPECS), 10)
        self.assertEqual(
            sorted(s["supportKey"] for s in hp.DRINK_ITEM_SPECS),
            ["2-0007", "2-0038", "2-0039", "2-0040", "2-0062", "2-0067", "3-0030", "3-0038", "3-0082", "3-0085"],
        )

        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidol = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidol if isinstance(c, dict) and c.get("key")}
        support = json.loads((ROOT_DIR / "koishi-plugin" / "data" / "support.json").read_text(encoding="utf-8"))

        def make_box(keys):
            b = {s["key"]: -1 for s in support}
            for k in keys:
                b[k] = 4
            return b

        # 1. 非凡秦谷美铃 VEIL 默认全满破：蓝饮料+16 + 土豆雷+2 = 18 瓶
        r_veil = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"], cards=cards, compiled=compiled, pct_table=pct_table, primary_min_sp=1, scan_routes=True
        )
        self.assertTrue(r_veil["ok"])
        self.assertEqual(r_veil["best"]["extra_drinks"], 18)
        self.assertEqual(
            [(d["supportKey"], d["drinks"]) for d in r_veil["best"]["drink_breakdown"]],
            [("2-0007", 16), ("3-0082", 2)],
        )

        # 2. 非凡大狗叫 2-0067 (B26=1 -> +1 瓶，B26=0 -> 0 瓶)
        dog_box = make_box(["2-0067", "3-0062", "3-0069", "3-0066", "3-0099"])
        r_dog1 = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"], box_lbs=dog_box, cards=cards, compiled=compiled, pct_table=pct_table,
            action_overrides={"B26": 1}, scan_routes=True
        )
        r_dog0 = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"], box_lbs=dog_box, cards=cards, compiled=compiled, pct_table=pct_table,
            action_overrides={"B26": 0}, scan_routes=True
        )
        self.assertTrue(r_dog1["ok"] and r_dog0["ok"])
        self.assertEqual(next(c["drinkBonus"] for c in r_dog1["best"]["deck"]["cards"] if c["supportKey"] == "2-0067"), 1)
        self.assertEqual(next(c["drinkBonus"] for c in r_dog0["best"]["deck"]["cards"] if c["supportKey"] == "2-0067"), 0)

        # 3. 感性化妆谷 2-0062 (B25=2 -> +2 瓶，rawDa < 700 -> 0 瓶)
        make_box_d = make_box(["2-0062", "3-0069", "3-0064", "3-0107", "3-0099"])
        r_make = hp.solve_best_hif_deck(
            by_key["amao-3-000"], box_lbs=make_box_d, cards=cards, compiled=compiled, pct_table=pct_table,
            action_overrides={"B25": 2}, scan_routes=True
        )
        r_make_low = hp.solve_best_hif_deck(
            by_key["amao-3-000"], box_lbs=make_box_d, cards=cards, compiled=compiled, pct_table=pct_table,
            mem_flat=(0, 0, -4500), scan_routes=True
        )
        self.assertTrue(r_make["ok"] and r_make_low["ok"])
        self.assertLess(r_make_low["best"]["est"]["raw_stats"][r_make_low["slot_attrs"].index(2)], 700)
        self.assertEqual(next(c["drinkBonus"] for c in r_make["best"]["deck"]["cards"] if c["supportKey"] == "2-0062"), 2)
        self.assertEqual(next(c["drinkBonus"] for c in r_make_low["best"]["deck"]["cards"] if c["supportKey"] == "2-0062"), 0)

        # 4. 三色老师卡（2-0038 蓝老师、2-0039 黄老师、2-0040 红老师）按 min(对应色SP, 2) 产出
        blue_t_box = make_box(["2-0038", "3-0069", "3-0119", "3-0092", "3-0099"])
        r_bt = hp.solve_best_hif_deck(
            by_key["fktn-3-018"], box_lbs=blue_t_box, cards=cards, compiled=compiled, pct_table=pct_table, scan_routes=True
        )
        self.assertTrue(r_bt["ok"])
        self.assertEqual(next(c["drinkBonus"] for c in r_bt["best"]["deck"]["cards"] if c["supportKey"] == "2-0038"), 2)

        # 5. 与 JS 端逐项比对 specs 规范、VEIL/大狗叫/化妆谷/蓝老师最终评分与 drinkBreakdown
        node_exe = find_node_exe()
        if node_exe:
            js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
            plugin_dir = ROOT_DIR / "koishi-plugin"
            payload = {"dogBox": dog_box, "makeBox": make_box_d, "blueTBox": blue_t_box}
            script = (
                "const fs = require('fs'), path = require('path');\n"
                "const hp = require(process.argv[1]);\n"
                "const dir = process.argv[2];\n"
                "const boxes = JSON.parse(process.argv[3]);\n"
                "const eng = hp.loadHifEngine(dir);\n"
                "const cid = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/cidol.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const sup = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/support.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const rVeil = hp.solveBestHifDeck(cid['hmsz-3-016'], null, eng, sup, { primaryMinSp: 1 }).result;\n"
                "const rDog1 = hp.solveBestHifDeck(cid['hmsz-3-016'], boxes.dogBox, eng, sup, { actionOverrides: { B26: 1 } }).result;\n"
                "const rMake = hp.solveBestHifDeck(cid['amao-3-000'], boxes.makeBox, eng, sup, { actionOverrides: { B25: 2 } }).result;\n"
                "const rBt = hp.solveBestHifDeck(cid['fktn-3-018'], boxes.blueTBox, eng, sup, {}).result;\n"
                "console.log(JSON.stringify({\n"
                "  specs: hp.DRINK_ITEM_SPECS,\n"
                "  veil: { rating: rVeil.rating.finalRating, breakdown: rVeil.drinkBreakdown },\n"
                "  dog1: { rating: rDog1.rating.finalRating, breakdown: rDog1.drinkBreakdown },\n"
                "  make: { rating: rMake.rating.finalRating, breakdown: rMake.drinkBreakdown },\n"
                "  bt: { rating: rBt.rating.finalRating, breakdown: rBt.drinkBreakdown },\n"
                "}));\n"
            )
            res = subprocess.run(
                [node_exe, "-e", script, str(js_path), str(plugin_dir), json.dumps(payload)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            js_out = json.loads(res.stdout)
            self.assertEqual(list(hp.DRINK_ITEM_SPECS), js_out["specs"])
            for py_r, key in ((r_veil, "veil"), (r_dog1, "dog1"), (r_make, "make"), (r_bt, "bt")):
                self.assertEqual(py_r["best"]["est"]["rating"]["finalRating"], js_out[key]["rating"], msg=key)
                py_bd = [{"supportKey": d["supportKey"], "drinks": d["drinks"]} for d in py_r["best"]["drink_breakdown"]]
                self.assertEqual(py_bd, js_out[key]["breakdown"], msg=key)

    def test_anomaly_red_stairs_plan_b_route_and_js_parity(self):
        """方案 B：非凡上阵红楼梯自动切 5日相谈/B39=20/B40=33，未上阵保留 5日外出/B39=16/B40=34，且与 JS 100% 一致。"""
        cards = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidol = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {c["key"]: c for c in cidol if isinstance(c, dict) and c.get("key")}
        support = json.loads((ROOT_DIR / "koishi-plugin" / "data" / "support.json").read_text(encoding="utf-8"))

        # 1. 全满破 VEIL：自动上阵红楼梯 3-0066 并切 5日相谈 / B39=20 / B40=33
        r_veil = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"], cards=cards, compiled=compiled, pct_table=pct_table, primary_min_sp=1, scan_routes=True
        )
        self.assertTrue(r_veil["ok"])
        self.assertTrue(r_veil["red_stairs_route_active"])
        self.assertEqual(r_veil["best"]["act_label"], "4相谈/5支给/0外出/0特指")
        self.assertEqual(r_veil["base_drinks"], 33)
        self.assertTrue(r_veil["is_default_flow_drinks"])
        self.assertEqual(r_veil["flow_drink_detail"], "支给5+商店20+毛球娃包6+本战2")
        rs_card = next(c for c in r_veil["best"]["deck"]["cards"] if c["supportKey"] == "3-0066")
        self.assertEqual(rs_card["flat"], 476)

        # 2. BOX 缺红楼梯但其余 5 卡齐备：自动借红楼梯并切 5日相谈 / 33 瓶
        borrow_box = {s["key"]: -1 for s in support}
        for k in ("3-0099", "3-0069", "3-0062", "3-0082", "2-0007"):
            borrow_box[k] = 4
        r_borrow = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"], box_lbs=borrow_box, cards=cards, compiled=compiled, pct_table=pct_table,
            primary_min_sp=1, scan_routes=True
        )
        self.assertTrue(r_borrow["ok"])
        self.assertTrue(r_borrow["red_stairs_route_active"])
        self.assertEqual(r_borrow["base_drinks"], 33)
        self.assertEqual(
            r_borrow["best"]["est"]["rating"]["finalRating"],
            r_veil["best"]["est"]["rating"]["finalRating"],
        )

        # 3. 禁用红楼梯时落回常规路线 5日外出 / B39=16 / B40=34
        rs_id = next(c["id"] for c in cards if c["supportKey"] == "3-0066")
        r_no_rs = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"], cards=cards, compiled=compiled, pct_table=pct_table,
            primary_min_sp=1, scan_routes=True, banned_ids={rs_id}
        )
        self.assertTrue(r_no_rs["ok"])
        self.assertFalse(r_no_rs["red_stairs_route_active"])
        self.assertEqual(r_no_rs["best"]["act_label"], "3相谈/5支给/1外出/0特指")
        self.assertEqual(r_no_rs["base_drinks"], 34)
        self.assertEqual(r_no_rs["flow_drink_detail"], "商店16+支给5+外出1+机器人娃包10瓶+本战2")

        # 4. 跨语言与 JS 端分毫不差
        node_exe = find_node_exe()
        if node_exe:
            js_path = ROOT_DIR / "koishi-plugin" / "hif-planner.js"
            plugin_dir = ROOT_DIR / "koishi-plugin"
            script = (
                "const fs = require('fs'), path = require('path');\n"
                "const hp = require(process.argv[1]);\n"
                "const dir = process.argv[2];\n"
                "const borrowBox = JSON.parse(process.argv[3]);\n"
                "const eng = hp.loadHifEngine(dir);\n"
                "const cid = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/cidol.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const sup = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir,'data/support.json'),'utf8')).map(x=>[x.key,x]));\n"
                "const r1 = hp.solveBestHifDeck(cid['hmsz-3-016'], null, eng, sup, { primaryMinSp: 1 }).result;\n"
                "const r2 = hp.solveBestHifDeck(cid['hmsz-3-016'], borrowBox, eng, sup, { primaryMinSp: 1 }).result;\n"
                "const engNoRs = hp.buildHifEngineFromData({ cards: eng.cards.filter(c => c.supportKey !== '3-0066') });\n"
                "const r3 = hp.solveBestHifDeck(cid['hmsz-3-016'], null, engNoRs, sup, { primaryMinSp: 1 }).result;\n"
                "const pick = (r) => ({ rating: r.rating.finalRating, baseDrinks: r.baseDrinks, actLabel: r.actLabel, detail: r.flowDrinkDetail, rs: r.redStairsRouteActive });\n"
                "console.log(JSON.stringify({ r1: pick(r1), r2: pick(r2), r3: pick(r3) }));\n"
            )
            res = subprocess.run(
                [node_exe, "-e", script, str(js_path), str(plugin_dir), json.dumps(borrow_box)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            js_out = json.loads(res.stdout)
            for py_r, key in ((r_veil, "r1"), (r_borrow, "r2"), (r_no_rs, "r3")):
                self.assertEqual(py_r["best"]["est"]["rating"]["finalRating"], js_out[key]["rating"], msg=key)
                self.assertEqual(py_r["base_drinks"], js_out[key]["baseDrinks"], msg=key)
                self.assertEqual(py_r["best"]["act_label"], js_out[key]["actLabel"], msg=key)
                self.assertEqual(py_r["flow_drink_detail"], js_out[key]["detail"], msg=key)
                self.assertEqual(py_r["red_stairs_route_active"], js_out[key]["rs"], msg=key)

    def test_audit_regressions_borrow_sp_b40_whitelist_lb_and_safe_ast_eval(self):
        """审计回归：借卡不误切强力SP、B40 覆写不吞 S 卡饮料、box_lbs 越界不崩、extract_excel AST 防注入。"""
        cards_data = json.loads(hp.CARDS_JSON.read_text(encoding="utf-8"))
        cards = cards_data["cards"]
        compiled, pct_table, _, _ = hp.compile_and_verify_cards(cards)
        cidol_items = json.loads(hp.CIDOL_JSON.read_text(encoding="utf-8"))
        by_key = {item["key"]: item for item in cidol_items}

        # 1. P0-1：理性黄一属 primary_min_sp=3 不得截断最强黄 SP 2-0031
        sparse_box = {"3-0112": 4, "3-0007": 4, "3-0029": 4, "3-0036": 4, "3-0057": 4}
        r_sp3 = hp.solve_best_hif_deck(
            by_key["kllj-3-000"],
            box_lbs=sparse_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=3,
            calc_item=True,
        )
        self.assertTrue(r_sp3["ok"])
        self.assertGreaterEqual(r_sp3["best"]["est"]["effective_total"], 6208)
        self.assertTrue(any(c.get("supportKey") == "3-0110" and c.get("borrowed") for c in r_sp3["best"]["deck"]["cards"]))

        r_sp3_noitem = hp.solve_best_hif_deck(
            by_key["kllj-3-000"],
            box_lbs=sparse_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=3,
            calc_item=False,
        )
        self.assertTrue(r_sp3_noitem["ok"])

        # 2. P0-5：action_overrides 含 B40 不得抹除产饮料 S 卡的 extra_drinks
        r_b40_ov = hp.solve_best_hif_deck(
            by_key["hmsz-3-016"],
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
            action_overrides={"B40": 34},
        )
        self.assertTrue(r_b40_ov["ok"])
        self.assertEqual(r_b40_ov["best"]["est"]["effective_total"], 7303)
        self.assertGreater(r_b40_ov["best"]["rv_zero"]["B40"], 40)

        # 3. P1-8：box_lbs 含越界突破数 5 或 None 不得抛 KeyError/TypeError
        dirty_box = {**sparse_box, "3-0001": 5, "3-0002": None, "3-0003": True}
        r_dirty = hp.solve_best_hif_deck(
            by_key["kllj-3-000"],
            box_lbs=dirty_box,
            cards=cards,
            compiled=compiled,
            pct_table=pct_table,
            primary_min_sp=1,
        )
        self.assertTrue(r_dirty["ok"])

        # 4. P0-7：extract_excel.py AST 安全求值拦截沙箱逃逸表达式
        import extract_excel as ee
        self.assertEqual(ee.safe_eval_expr("min(10, 4 + 2) * 3", {"R": {}, "calc_seika": False, "calc_item": True, "math": hp.math}), 18)
        with self.assertRaises(ValueError):
            ee.safe_eval_expr("().__class__.__base__.__subclasses__()", {"R": {}, "calc_seika": False, "calc_item": True, "math": hp.math})
        with self.assertRaises(ValueError):
            ee.safe_eval_expr("__import__('os').system('echo hi')", {"R": {}, "calc_seika": False, "calc_item": True, "math": hp.math})


if __name__ == "__main__":
    unittest.main()
