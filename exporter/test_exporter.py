#!/usr/bin/env python3
"""验证 gkms_local_exporter.py 的编解码互通、完整会话组件备份还原与常驻命名管道循环。"""

from __future__ import annotations

import base64
import ctypes
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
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
        for kw in ("风险", "代理 DLL", "winmm.dll", "使用方法", "停止并还原文件", "病毒佬", "本地离线", "禁止商用", "版权", "侵删"):
            self.assertIn(kw, exp.DISCLAIMER_TEXT)

    def test_full_session_proxy_set_present(self) -> None:
        for req in (
            "xinput9_1_0.dll",
            "winmm.dll",
            "winmm_real.dll",
            "version.dll",
            "gakumas-local/config.json",
            "gakumas-local/localizationConfig.json",
            "gakumas-local/version.txt",
        ):
            self.assertIn(req, exp.SESSION_REL_PATHS)

    def test_bundled_localify_config_disables_remote_updates(self) -> None:
        """若本地打包环境存在 game_env/gakumas-local/config.json，必须关闭全部自动联网更新与删除开关。"""
        cfg_path = Path(__file__).resolve().parent / "game_env" / "gakumas-local" / "config.json"
        if not cfg_path.is_file():
            self.skipTest("game_env/gakumas-local/config.json 不存在")
        cfg = json.loads(cfg_path.read_text("utf-8"))
        for key in (
            "useRemoteAssets",
            "useAPIAssets",
            "useAPITextureAssets",
            "autoCheckComicAssets",
            "delTextRemoteAfterUpdate",
            "delTextureRemoteAfterUpdate",
            "delComicRemoteAfterUpdate",
        ):
            self.assertIs(cfg.get(key), False, f"{key} 必须为 False，避免导出期间联网拉包或清理原资源")
        self.assertEqual(cfg.get("transRemoteZipUrl", ""), "")

    def test_plant_and_restore_full_session_and_reuse_backup(self) -> None:
        game_env = Path(__file__).resolve().parent / "game_env"
        if not (game_env / "winmm.dll").is_file():
            self.skipTest("game_env/winmm.dll 不存在")
        tmp_dir = Path(tempfile.mkdtemp(prefix="gkms_plant_test_"))
        try:
            (tmp_dir / "gakumas.exe").write_bytes(b"GAME")
            (tmp_dir / "version.dll").write_bytes(b"ORIG_VERSION_DLL_146K")
            (tmp_dir / "gakumas-local").mkdir(parents=True, exist_ok=True)
            (tmp_dir / "gakumas-local" / "config.json").write_text('{"orig": true}', encoding="utf-8")
            (tmp_dir / "gakumas-local" / "localizationConfig.json").write_text('{"lang": "zh"}', encoding="utf-8")
            (tmp_dir / "gakumas-local" / "version.txt").write_text("v2.3.74", encoding="utf-8")

            notes1 = exp.plant_session_files(tmp_dir)
            self.assertTrue(any("新建原始备份" in n for n in notes1))
            self.assertTrue((tmp_dir / "xinput9_1_0.dll").is_file())
            self.assertTrue((tmp_dir / "winmm.dll").is_file())
            self.assertTrue((tmp_dir / "winmm_real.dll").is_file())
            self.assertEqual((tmp_dir / "version.dll").read_bytes(), (game_env / "version.dll").read_bytes())
            self.assertTrue(exp.has_pending_session_files(tmp_dir))

            # 连续第二次 plant 必须续用已有原始备份，绝不能把会话版 version.dll 覆盖进备份
            notes2 = exp.plant_session_files(tmp_dir)
            self.assertTrue(any("续用已有备份" in n for n in notes2))
            self.assertEqual(
                (tmp_dir / exp.BACKUP_DIR_NAME / "version.dll").read_bytes(),
                b"ORIG_VERSION_DLL_146K",
            )

            busy = exp.restore_session_files(tmp_dir)
            self.assertFalse(busy)
            self.assertFalse((tmp_dir / "xinput9_1_0.dll").exists())
            self.assertFalse((tmp_dir / "winmm.dll").exists())
            self.assertFalse((tmp_dir / "winmm_real.dll").exists())
            self.assertFalse((tmp_dir / exp.BACKUP_DIR_NAME).exists())
            self.assertFalse(exp.has_pending_session_files(tmp_dir))
            self.assertEqual((tmp_dir / "version.dll").read_bytes(), b"ORIG_VERSION_DLL_146K")
            self.assertEqual((tmp_dir / "gakumas-local" / "config.json").read_text("utf-8"), '{"orig": true}')
            self.assertEqual((tmp_dir / "gakumas-local" / "version.txt").read_text("utf-8"), "v2.3.74")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_restore_compatible_with_original_v1_manifest(self) -> None:
        """验证能安全还原原版 Box导出器1.0.exe 留下的 manifest.json 备份。"""
        tmp_dir = Path(tempfile.mkdtemp(prefix="gkms_v1_manifest_"))
        try:
            bak_dir = tmp_dir / exp.BACKUP_DIR_NAME
            (bak_dir / "gakumas-local").mkdir(parents=True, exist_ok=True)
            (tmp_dir / "gakumas-local").mkdir(parents=True, exist_ok=True)
            (tmp_dir / "winmm.dll").write_bytes(b"SESSION_WINMM")
            (tmp_dir / "winmm_real.dll").write_bytes(b"SESSION_WINMM_REAL")
            (tmp_dir / "version.dll").write_bytes(b"SESSION_VER")
            (tmp_dir / "gakumas-local" / "version.txt").write_text("v2.3.64", encoding="utf-8")
            (bak_dir / "version.dll").write_bytes(b"ORIG_VER")
            (bak_dir / "gakumas-local" / "version.txt").write_text("v2.3.74", encoding="utf-8")
            v1_manifest = {
                "version": 1,
                "created_at": "2026-12-26T15:30:36+00:00",
                "files": {
                    "winmm.dll": {"existed": False, "backup": None},
                    "winmm_real.dll": {"existed": False, "backup": None},
                    "version.dll": {"existed": True, "backup": "version.dll"},
                    "gakumas-local/version.txt": {"existed": True, "backup": "gakumas-local/version.txt"},
                },
            }
            (bak_dir / exp.MANIFEST_NAME).write_text(json.dumps(v1_manifest), encoding="utf-8")

            busy = exp.restore_session_files(tmp_dir)
            self.assertFalse(busy)
            self.assertFalse((tmp_dir / "winmm.dll").exists())
            self.assertFalse((tmp_dir / "winmm_real.dll").exists())
            self.assertEqual((tmp_dir / "version.dll").read_bytes(), b"ORIG_VER")
            self.assertEqual((tmp_dir / "gakumas-local" / "version.txt").read_text("utf-8"), "v2.3.74")
            self.assertFalse(bak_dir.exists())
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_persistent_pipe_receives_multiple_pushes(self) -> None:
        """验证常驻命名管道在收到首次空包后不退出，能继续收到第二条真实持有列表。"""
        orig_name = exp.PIPE_NAME
        test_pipe_name = rf"\\.\pipe\gkms_box_test_{int(time.time() * 1000)}"
        exp.PIPE_NAME = test_pipe_name
        received: list[dict] = []
        logs: list[str] = []
        stop_ev = threading.Event()
        try:
            pipe, event = exp._create_overlapped_pipe()
            t = threading.Thread(
                target=exp.serve_pipe_loop,
                args=(pipe, event, stop_ev, received.append, logs.append),
                daemon=True,
            )
            t.start()
            time.sleep(0.1)

            # 模拟游戏先发一条空列表，再发一条有效列表
            for payload in (
                {"idol": [], "support": []},
                {"idol": [{"idolCardId": "i_card-fktn-3-013"}], "support": [{"supportCardId": "s_card-3-0030", "levelLimitRank": "SupportCardLevelLimitRank_2"}]},
            ):
                raw = json.dumps(payload).encode("utf-8")
                with open(test_pipe_name, "wb") as f:
                    f.write(raw)
                time.sleep(0.15)

            stop_ev.set()
            t.join(timeout=3.0)
            self.assertFalse(t.is_alive(), "stop_event 置位后常驻管道线程必须干净退出")
            self.assertEqual(len(received), 2)
            self.assertEqual(received[0], {"idol": [], "support": []})
            self.assertEqual(received[1]["support"][0]["supportCardId"], "s_card-3-0030")
        finally:
            exp.PIPE_NAME = orig_name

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

    def test_force_close_and_restore_kills_game_and_retries_locked_files(self) -> None:
        from unittest.mock import patch

        tmp_dir = Path(tempfile.mkdtemp(prefix="gkms_force_restore_"))
        try:
            # 1. 无待还原文件时，绝不调用 kill_game（不误杀用户正常开着的游戏）
            with patch.object(exp, "list_gakumas_pids", return_value=[12345]), patch.object(
                exp, "kill_game"
            ) as mock_kill:
                ok, errs = exp.force_close_and_restore(tmp_dir, retries=3, retry_delay=0.01)
                self.assertTrue(ok)
                self.assertEqual(errs, [])
                mock_kill.assert_not_called()

            # 2. 有待还原文件且游戏运行中 -> 强制 kill_game，且前 2 次文件锁释放延迟重试第 3 次成功
            (tmp_dir / exp.SENTINEL_NAME).write_text("planted", encoding="utf-8")
            calls = {"n": 0}
            real_restore = exp.restore_session_files

            def flaky_restore(gdir, errors=None):
                calls["n"] += 1
                if calls["n"] < 3:
                    if errors is not None:
                        errors.append("模拟短暂句柄占用")
                    return True
                return real_restore(gdir, errors=errors)

            pids_seq = [[8888], [], [], []]

            def fake_pids():
                return pids_seq.pop(0) if pids_seq else []

            logs: list[str] = []
            with patch.object(exp, "list_gakumas_pids", side_effect=fake_pids), patch.object(
                exp, "kill_game", return_value=1
            ) as mock_kill, patch.object(exp, "restore_session_files", side_effect=flaky_restore):
                ok, errs = exp.force_close_and_restore(tmp_dir, retries=5, retry_delay=0.01, on_log=logs.append)
                self.assertTrue(ok)
                self.assertEqual(errs, [])
                mock_kill.assert_called_once()
                self.assertEqual(calls["n"], 3)
                self.assertFalse((tmp_dir / exp.SENTINEL_NAME).exists())
                self.assertTrue(any("强制还原" in m for m in logs))

            # 3. 即使输入框被清空，已登记投放过的目录仍会被 collect_all_pending_dirs 捕获并强制还原
            (tmp_dir / exp.SENTINEL_NAME).write_text("planted-again", encoding="utf-8")
            exp.register_tracked_game_dir(tmp_dir)
            pending = exp.collect_all_pending_dirs(None)
            self.assertIn(tmp_dir, pending)
            with patch.object(exp, "list_gakumas_pids", return_value=[]):
                exp._emergency_restore_on_exit()
            self.assertFalse((tmp_dir / exp.SENTINEL_NAME).exists())
        finally:
            exp._TRACKED_GAME_DIRS[:] = [d for d in exp._TRACKED_GAME_DIRS if d != tmp_dir]
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_auto_find_game_dir_dmm_process_and_disk_scan(self) -> None:
        from unittest.mock import patch

        tmp_root = Path(tempfile.mkdtemp(prefix="gkms_autofind_"))
        try:
            # 1. DMM 配置直读（contents.detail.path 与 defaultInstallDir\gakumas 双兜底）
            dmm_game = tmp_root / "DMMRoot" / "gakumas"
            dmm_game.mkdir(parents=True)
            (dmm_game / "gakumas.exe").write_bytes(b"MZ")

            cnf1 = tmp_root / "dmm1.cnf"
            cnf1.write_text(
                json.dumps(
                    {
                        "defaultInstallDir": str(tmp_root / "Other"),
                        "contents": [{"productId": "gakumas", "detail": {"path": str(dmm_game)}}],
                    }
                ),
                encoding="utf-8",
            )
            self.assertEqual(exp.find_game_dir_from_dmm_cnf([cnf1]), dmm_game)

            cnf2 = tmp_root / "dmm2.cnf"
            cnf2.write_text(
                json.dumps({"defaultInstallDir": str(tmp_root / "DMMRoot"), "contents": []}),
                encoding="utf-8",
            )
            self.assertEqual(exp.find_game_dir_from_dmm_cnf([cnf2]), dmm_game)

            # 2. 运行中游戏进程反查优先命中
            proc_game = tmp_root / "RunningGame"
            proc_game.mkdir(parents=True)
            (proc_game / "gakumas.exe").write_bytes(b"MZ")
            with patch.object(exp, "list_gakumas_pids", return_value=[4242]), patch.object(
                exp, "_get_process_image_path", return_value=proc_game / "gakumas.exe"
            ):
                self.assertEqual(exp.find_running_game_dir(), proc_game)

            # 3. 磁盘浅层扫描：跳过系统/隐藏目录，命中 3 层嵌套游戏目录与 Program Files/DMMGames
            fake_drive = tmp_root / "FakeDrive"
            (fake_drive / "Windows" / "gakumas").mkdir(parents=True)
            (fake_drive / "Windows" / "gakumas" / "gakumas.exe").write_bytes(b"MZ")
            (fake_drive / ".hidden" / "gakumas").mkdir(parents=True)
            (fake_drive / ".hidden" / "gakumas" / "gakumas.exe").write_bytes(b"MZ")
            (fake_drive / "Program Files" / "SomeOtherApp").mkdir(parents=True)
            (fake_drive / "Program Files" / "SomeOtherApp" / "gakumas.exe").write_bytes(b"MZ")
            self.assertIsNone(exp.scan_drives_for_game_dir([fake_drive], max_depth=3, timeout_seconds=1.5))

            nested_game = fake_drive / "MyGames" / "DMM" / "gakumas"
            nested_game.mkdir(parents=True)
            (nested_game / "gakumas.exe").write_bytes(b"MZ")
            self.assertEqual(
                exp.scan_drives_for_game_dir([fake_drive], max_depth=3, timeout_seconds=1.5),
                nested_game,
            )

            # 4. ignore_saved=True 时忽略旧配置，按最新探测结果返回
            saved_dir = tmp_root / "OldSaved"
            saved_dir.mkdir(parents=True)
            (saved_dir / "gakumas.exe").write_bytes(b"MZ")
            conf_home = tmp_root / "AppHome"
            conf_home.mkdir(parents=True)
            (conf_home / exp.CONF_FILE_NAME).write_text(str(saved_dir), encoding="utf-8")

            with patch.object(exp, "app_base_dir", return_value=conf_home), patch.object(
                exp, "find_running_game_dir", return_value=proc_game
            ):
                p_saved, src_saved = exp.find_game_dir_with_source(allow_disk_scan=False, ignore_saved=False)
                self.assertEqual(p_saved, saved_dir)
                self.assertIn("保存", src_saved)

                p_fresh, src_fresh = exp.find_game_dir_with_source(allow_disk_scan=False, ignore_saved=True)
                self.assertEqual(p_fresh, proc_game)
                self.assertIn("进程", src_fresh)
        finally:
            shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
