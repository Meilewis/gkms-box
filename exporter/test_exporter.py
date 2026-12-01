#!/usr/bin/env python3
"""验证 gkms_local_exporter.py 生成的代码与 gkms-box/koishi-plugin/codec.js 100% 互通。"""

from __future__ import annotations

import base64
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import gkms_local_exporter as exp

ROOT = Path(__file__).resolve().parent.parent
CODEC_JS = ROOT / "koishi-plugin" / "codec.js"
NODE_EXE = Path(r"C:\Program Files\nodejs\node.exe")


class LocalExporterCodecTest(unittest.TestCase):
    def test_support_and_cidol_encoding_matches_codec_js(self) -> None:
        support_payload = [
            {"supportCardId": "s_card-3-0117", "levelLimitRank": "SupportCardLevelLimitRank_4"},
            {"supportCardId": "s_card-3-0001"},  # 缺失默认 0 破
            {"supportCardId": "s_card-2-0085", "levelLimitRank": "SupportCardLevelLimitRank_2"},
            {"supportCardId": "s_card-1-0001", "levelLimitRank": "SupportCardLevelLimitRank_4"},  # R 卡应被过滤
            {"supportCardId": "s_card-3-0117", "levelLimitRank": "SupportCardLevelLimitRank_1"},  # 重复保留高破
        ]
        idol_payload = [
            {"idolCardId": "i_card-amao-3-023", "levelLimitRank": "IdolCardLevelLimitRank_5", "potentialRank": "IdolCardPotentialRank_2"},
            {"idolCardId": "i_card-atbm-3-020"},
            {"idolCardId": "i_card-amao-3-023"},  # 重复去重
            {"idolCardId": "i_card-hski-1-000", "potentialRank": "IdolCardPotentialRank_3"},
        ]

        sup_b64, sup_cnt = exp.make_support_code(support_payload)
        cid_b64, cid_cnt = exp.make_cidol_code(idol_payload)

        self.assertEqual(sup_cnt, 3)
        self.assertEqual(base64.b64decode(sup_b64).decode("ascii"), "3-117-4,3-1-0,2-85-2")
        self.assertEqual(cid_cnt, 3)
        self.assertEqual(base64.b64decode(cid_b64).decode("ascii"), "amao-3-023,atbm-3-020,hski-1-000")

        # 用 Node 跑真实 codec.js 解码并回环校验
        node_bin = str(NODE_EXE) if NODE_EXE.is_file() else "node"
        script = f"""
const assert = require('assert');
const codec = require({json.dumps(str(CODEC_JS))});
const supDet = codec.detectCodePayload({json.dumps(sup_b64)});
assert.strictEqual(supDet.kind, 'support');
assert.strictEqual(supDet.decoded.ok, true);
assert.strictEqual(supDet.decoded.b64, {json.dumps(sup_b64)});
assert.deepStrictEqual(supDet.decoded.map, {{ '3-0117': 4, '3-0001': 0, '2-0085': 2 }});

const cidDet = codec.detectCodePayload({json.dumps(cid_b64)});
assert.strictEqual(cidDet.kind, 'cidol');
assert.strictEqual(cidDet.decoded.ok, true);
assert.strictEqual(cidDet.decoded.b64, {json.dumps(cid_b64)});
assert.deepStrictEqual(cidDet.decoded.set, {{ 'amao-3-023': true, 'atbm-3-020': true, 'hski-1-000': true }});
console.log('CROSS_CHECK_OK');
"""
        res = subprocess.run([node_bin, "-e", script], capture_output=True, text=True, check=True)
        self.assertIn("CROSS_CHECK_OK", res.stdout)

    def test_disclaimer_gate_and_content(self) -> None:
        self.assertEqual(exp.DISCLAIMER_WAIT_SECONDS, 5)
        self.assertFalse(exp.can_accept_disclaimer(5, True))
        self.assertFalse(exp.can_accept_disclaimer(1, True))
        self.assertFalse(exp.can_accept_disclaimer(0, False))
        self.assertTrue(exp.can_accept_disclaimer(0, True))
        for kw in ("风险", "代理 DLL", "使用方法", "停止并还原文件", "病毒佬", "本地离线", "禁止商用", "版权", "侵删"):
            self.assertIn(kw, exp.DISCLAIMER_TEXT)

    def test_single_proxy_dll_only(self) -> None:
        self.assertEqual(exp.SESSION_REL_PATHS, ("xinput9_1_0.dll",))
        self.assertNotIn("winmm.dll", exp.SESSION_REL_PATHS)
        self.assertNotIn("version.dll", exp.SESSION_REL_PATHS)

    def test_plant_and_restore_roundtrip(self) -> None:
        game_env = Path(__file__).resolve().parent / "game_env"
        if not (game_env / "xinput9_1_0.dll").is_file():
            self.skipTest("game_env/xinput9_1_0.dll 不存在")
        tmp_dir = Path(tempfile.mkdtemp(prefix="gkms_plant_test_"))
        try:
            (tmp_dir / "gakumas.exe").write_bytes(b"GAME")
            (tmp_dir / "version.dll").write_bytes(b"ORIG_VERSION_DLL")
            (tmp_dir / "gakumas-local").mkdir(parents=True, exist_ok=True)
            (tmp_dir / "gakumas-local" / "config.json").write_text('{"orig": true}', encoding="utf-8")

            notes = exp.plant_session_files(tmp_dir)
            self.assertGreater(len(notes), 0)
            self.assertTrue((tmp_dir / "xinput9_1_0.dll").is_file())
            self.assertFalse((tmp_dir / "winmm.dll").exists())
            self.assertFalse((tmp_dir / "winmm_real.dll").exists())
            # 确认绝不修改用户原有的 version.dll 与汉化配置
            self.assertEqual((tmp_dir / "version.dll").read_bytes(), b"ORIG_VERSION_DLL")
            self.assertEqual((tmp_dir / "gakumas-local" / "config.json").read_text("utf-8"), '{"orig": true}')

            busy = exp.restore_session_files(tmp_dir)
            self.assertFalse(busy)
            self.assertFalse((tmp_dir / "xinput9_1_0.dll").exists())
            self.assertFalse((tmp_dir / exp.BACKUP_DIR_NAME).exists())
            self.assertEqual((tmp_dir / "version.dll").read_bytes(), b"ORIG_VERSION_DLL")
            self.assertEqual((tmp_dir / "gakumas-local" / "config.json").read_text("utf-8"), '{"orig": true}')
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_corrupt_manifest_preserves_backup_dir(self) -> None:
        tmp_dir = Path(tempfile.mkdtemp(prefix="gkms_corrupt_bak_"))
        try:
            bak_dir = tmp_dir / exp.BACKUP_DIR_NAME
            bak_dir.mkdir(parents=True, exist_ok=True)
            (bak_dir / exp.MANIFEST_NAME).write_text("{broken json", encoding="utf-8")
            (bak_dir / "xinput9_1_0.dll").write_bytes(b"ORIG_DLL")
            busy = exp.restore_session_files(tmp_dir)
            self.assertTrue(busy)
            self.assertTrue((bak_dir / "xinput9_1_0.dll").is_file(), "损坏 manifest 不得删除原备份目录")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
