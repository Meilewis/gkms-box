#!/usr/bin/env python3
"""《学园偶像大师》纯本地 BOX 代码导出器（仅适配 gkms-box / Koishi Bot）。

特点：
1. 本地抓取游戏持有列表并生成标准 Base64 长码，配置短码服务地址后可在抓取成功时自动上传生成 Bot 9 位短码；
2. 支援卡码严格生成 `{rarity}-{num}-{breakLevel}`（0~4破）的 Base64，
   P 偶像码严格生成 `{char}-{rarity}-{3位num}` 的 Base64，与 gkms-box codec.js 100% 一致；
3. 会话期间完整投放与原版一致的 `game_env/` 代理组件（含 `winmm.dll` / `winmm_real.dll` / `xinput9_1_0.dll` / `version.dll` 等），
   导出前自动备份游戏目录原有文件至 `.gkms_box_backup`（兼容原版 manifest.json），退出或停止时自动无损还原。
"""

from __future__ import annotations

import atexit
import base64
import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import time
import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import uuid


APP_TITLE = "学马仕 BOX 本地导出器（gkms-box 短码版）"
DISCLAIMER_WAIT_SECONDS = 5
DISCLAIMER_TEXT = """【一、使用风险与免责声明】
1. 抓取和生成长码在本地进行。仅在填写短码服务地址后（自动或点击「生成短码」）才会将 S 卡和 P 卡编码上传到你填写的短码服务；原始 JSON 不会上传。
2. 导出过程需要结束当前游戏进程，并在游戏目录临时放置代理 DLL（winmm.dll、winmm_real.dll、xinput9_1_0.dll、version.dll 及会话配置）以在本地只读读取持有列表（不修改游戏内存与存档）。尽管不篡改游戏数据，仍属于非官方第三方插件加载行为，存在潜在违反游戏服务条款或触发检测的风险。
3. 使用本软件产生的一切后果与风险均由使用者本人自行承担。导出前会自动将游戏目录原有文件备份至 `.gkms_box_backup`；关闭本软件时会强制自动结束正在运行的游戏并立即还原所有游戏目录原文件（无需手动操作），以确保不会残留临时文件。

【二、使用方法】
1. 软件启动时会自动请求管理员权限，并自动探测含 gakumas.exe 的游戏目录（支持从运行中游戏进程、DMM 配置与本地磁盘自动查找；也可随时点击「自动搜索」重搜或「浏览…」手动选择）。
2. 如需直接出 9 位短码，请在「Bot 短码服务」填入你的网页地址（例如 https://box.example.com，会自动保存记住）；留空则纯本地离线出长码。
3. 点击「开始导出（重启游戏并抓取）」，等待 DMM Game Player 拉起游戏并登录进入游戏主界面，软件会自动接收持有数据并生成适配 gkms-box / Koishi 机器人的绑定码。若 DMM 自动拉起失败，可先点「手动就绪」再自行从 DMM 启动游戏。
4. 导出完成并复制代码后，直接关闭本软件（或点击「停止并还原文件」），软件将自动关闭游戏并强制还原游戏目录原状。

【三、来源声明、版权与侵删】
1. 来源说明：本工具底层抓取机制与实现借鉴自群友「病毒佬」发布的原版 Box 导出器，此处面向 gkms-box / Koishi 机器人编码格式与 Cloudflare 短码接口做了纯本地离线/自建服务适配改写，特此致谢并说明。
2. 使用限制：本工具仅供个人本地离线使用与同好交流，禁止商用，严禁用于任何售卖或盈利传播。
3. 版权与侵删：《学园偶像大师》（学園アイドルマスター）游戏及相关内容版权归 © Bandai Namco Entertainment Inc. / QualiArts, Inc. 所有，本工具与官方无关；如原工具作者「病毒佬」或版权方认为存在侵权，请随时联系，第一时间删除（侵删）。"""

PIPE_NAME = r"\\.\pipe\gkms_box_export"
BACKUP_DIR_NAME = ".gkms_box_backup"
MANIFEST_NAME = "manifest.json"
SENTINEL_NAME = "gkms_box_planted.txt"
WINMM_SENTINEL_NAME = "gkms_box_winmm_planted.txt"
CONF_FILE_NAME = "gkms-game-dir.txt"
API_CONF_FILE_NAME = "gkms-api-url.txt"
DEFAULT_API_CONF_FILE_NAME = "default-api-url.txt"
MAX_PIPE_BYTES = 4 * 1024 * 1024

SUPPORT_ID_RE = re.compile(r"^s_card-([123])-(\d{4})$")
IDOL_ID_RE = re.compile(r"^i_card-([a-z0-9]+)-([123])-(\d{3})$")
RANK_SUFFIX_RE = re.compile(r"_(\d+)$")

DEFAULT_GAME_DIRS = (
    Path(r"D:\gakumas"),
    Path(r"D:\Games\gakumas"),
    Path(r"D:\DMM\gakumas"),
    Path(r"E:\gakumas"),
    Path(r"E:\Games\gakumas"),
    Path(r"E:\DMM\gakumas"),
    Path(r"F:\gakumas"),
    Path(r"F:\Games\gakumas"),
    Path(r"C:\Games\gakumas"),
    Path(r"C:\Program Files\DMMGames\gakumas"),
)

SKIP_SCAN_DIR_NAMES = frozenset(
    {
        "$recycle.bin",
        "$windows.~bt",
        "$windows.~ws",
        "system volume information",
        "windows",
        "programdata",
        "recovery",
        "perflogs",
        "msocache",
        "config.msi",
        "users",
        "intel",
        "amd",
        "nvidia",
        "appdata",
        "node_modules",
        ".git",
        "__pycache__",
        "windowsapps",
    }
)

DMM_PLAYER_CANDIDATES = (
    Path(r"C:\Program Files\DMMGamePlayer\DMMGamePlayer.exe"),
    Path(r"C:\Program Files (x86)\DMMGamePlayer\DMMGamePlayer.exe"),
)

# 与原版 Box 导出器一致的完整会话组件：
# UnityPlayer.dll 静态导入 WINMM.dll 与 VERSION.dll（而非 xinput9_1_0.dll），
# 因此必须配对投放 winmm.dll + winmm_real.dll 及兼容会话基线，退出时按 manifest.json 完整还原。
SESSION_REL_PATHS = (
    "xinput9_1_0.dll",
    "winmm.dll",
    "winmm_real.dll",
    "version.dll",
    "gakumas-local/config.json",
    "gakumas-local/localizationConfig.json",
    "gakumas-local/version.txt",
)

# ---------------------------------------------------------------------------
# 核心编解码（与 gkms-box/koishi-plugin/codec.js 保持 100% 一致）
# ---------------------------------------------------------------------------


def parse_break_level(raw_rank: object) -> int:
    """将游戏字段 'SupportCardLevelLimitRank_3' 解析为 0~4 整数。"""
    if not raw_rank:
        return 0
    m = RANK_SUFFIX_RE.search(str(raw_rank).strip())
    if not m:
        return 0
    val = int(m.group(1))
    return max(0, min(4, val))


def make_support_code(support_cards: list[dict]) -> tuple[str, int]:
    """生成 gkms-box 支援卡 Base64 代码：rarity-num-breakLevel（0~4破），过滤 R 卡。"""
    best_by_key: dict[tuple[int, int], int] = {}
    for item in support_cards or []:
        if not isinstance(item, dict):
            continue
        card_id = str(item.get("supportCardId") or "").strip()
        m = SUPPORT_ID_RE.match(card_id)
        if not m:
            continue
        rarity = int(m.group(1))
        if rarity not in (2, 3):  # R 卡不收录，与网站及插件一致
            continue
        num_int = int(m.group(2))
        break_lv = parse_break_level(item.get("levelLimitRank"))
        key = (rarity, num_int)
        if key not in best_by_key or break_lv > best_by_key[key]:
            best_by_key[key] = break_lv

    if not best_by_key:
        return "", 0

    sorted_items = sorted(best_by_key.items(), key=lambda kv: (-kv[0][0], -kv[0][1]))
    raw = ",".join(f"{r}-{n}-{lv}" for (r, n), lv in sorted_items)
    b64 = base64.b64encode(raw.encode("ascii")).decode("ascii")
    return b64, len(sorted_items)


def make_cidol_code(idol_cards: list[dict]) -> tuple[str, int]:
    """生成 gkms-box P 偶像 Base64 代码：char-rarity-3位num（不带特训/潜能后缀）。"""
    seen: dict[tuple[str, int, str], str] = {}
    for item in idol_cards or []:
        if not isinstance(item, dict):
            continue
        card_id = str(item.get("idolCardId") or "").strip()
        m = IDOL_ID_RE.match(card_id)
        if not m:
            continue
        ch = m.group(1).lower()
        rarity = int(m.group(2))
        num_str = m.group(3)
        full_key = f"{ch}-{rarity}-{num_str}"
        seen[(ch, -rarity, num_str)] = full_key

    if not seen:
        return "", 0

    sorted_keys = sorted(
        seen.items(),
        key=lambda kv: (kv[0][0], kv[0][1], -int(kv[0][2])),
    )
    raw = ",".join(v for _, v in sorted_keys)
    b64 = base64.b64encode(raw.encode("ascii")).decode("ascii")
    return b64, len(sorted_keys)


# ---------------------------------------------------------------------------
# 资源路径、游戏进程管理与 DMM 启动
# ---------------------------------------------------------------------------


def app_base_dir() -> Path:
    """返回 exe 所在目录（开发环境返回脚本所在目录）。"""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def find_bundled_resource(rel_path: str) -> Path | None:
    """优先查找 PyInstaller 解包目录 _MEIPASS，其次查找同级目录。"""
    roots: list[Path] = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        roots.append(Path(meipass))
    roots.append(app_base_dir())
    for root in roots:
        cand = root / rel_path
        if cand.exists():
            return cand
    return None


def _clean_user_text(raw: str) -> str:
    """清理首尾空白与记事本/PowerShell UTF-8 BOM、零宽字符。"""
    return str(raw or "").strip().strip("\ufeff\u200b\u200c\u200d")


def _is_valid_game_dir(path: Path | str | None) -> bool:
    """检查目录中是否存在 gakumas.exe（吞掉坏盘/脱机盘等 OSError）。"""
    if not path:
        return False
    try:
        return (Path(path) / "gakumas.exe").is_file()
    except OSError:
        return False


def _get_process_image_path(pid: int) -> Path | None:
    """查询指定 PID 的可执行文件完整路径。"""
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not h:
        return None
    try:
        buf_len = wintypes.DWORD(1024)
        buf = ctypes.create_unicode_buffer(buf_len.value)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(buf_len)):
            raw = buf.value.strip()
            if raw:
                return Path(raw)
    except Exception:
        return None
    finally:
        kernel32.CloseHandle(h)
    return None


def find_running_game_dir() -> Path | None:
    """若 gakumas.exe 正在运行，直接通过进程路径定位游戏目录。"""
    for pid in list_gakumas_pids():
        exe_path = _get_process_image_path(pid)
        if exe_path is not None and _is_valid_game_dir(exe_path.parent):
            return exe_path.parent
    return None


def _iter_dmm_cnf_paths() -> list[Path]:
    """收集当前用户及本机其他 Windows 用户的 dmmgame.cnf（兼容 UAC 切换管理员账户的场景）。"""
    found: list[Path] = []
    seen: set[str] = set()

    def _add(cand: Path) -> None:
        try:
            if not cand.is_file():
                return
            key = str(cand.resolve()).lower()
        except OSError:
            return
        if key not in seen:
            seen.add(key)
            found.append(cand)

    appdata = os.environ.get("APPDATA")
    if appdata:
        _add(Path(appdata) / "dmmgameplayer5" / "dmmgame.cnf")

    sys_drive = os.environ.get("SystemDrive", "C:")
    users_root = Path(f"{sys_drive}\\Users")
    extra: list[tuple[float, Path]] = []
    try:
        if users_root.is_dir():
            for entry in os.scandir(users_root):
                if not entry.is_dir():
                    continue
                if entry.name.lower() in ("public", "default", "default user", "all users"):
                    continue
                cand = Path(entry.path) / "AppData" / "Roaming" / "dmmgameplayer5" / "dmmgame.cnf"
                try:
                    if cand.is_file():
                        extra.append((cand.stat().st_mtime, cand))
                except OSError:
                    pass
    except OSError:
        pass
    for _, cand in sorted(extra, key=lambda item: item[0], reverse=True):
        _add(cand)
    return found


def find_game_dir_from_dmm_cnf(cnf_paths: list[Path] | None = None) -> Path | None:
    """解析 DMM Game Player 配置文件中的 gakumas 安装路径与默认安装目录。"""
    paths = _iter_dmm_cnf_paths() if cnf_paths is None else cnf_paths
    for cnf in paths:
        try:
            cfg = json.loads(cnf.read_text("utf-8-sig", errors="ignore"))
        except Exception:
            continue
        if not isinstance(cfg, dict):
            continue
        fallback_paths: list[Path] = []
        for item in cfg.get("contents") or []:
            if not isinstance(item, dict):
                continue
            pid = str(item.get("productId") or "").strip().lower()
            detail = item.get("detail") or {}
            path_str = detail.get("path") if isinstance(detail, dict) else None
            if not path_str:
                continue
            if pid == "gakumas" and _is_valid_game_dir(path_str):
                return Path(path_str)
            fallback_paths.append(Path(path_str))
        for cand in fallback_paths:
            if _is_valid_game_dir(cand):
                return cand
        default_dir = cfg.get("defaultInstallDir")
        if isinstance(default_dir, str) and default_dir.strip():
            cand = Path(default_dir.strip()) / "gakumas"
            if _is_valid_game_dir(cand):
                return cand
    return None


def _list_local_drive_roots() -> list[Path]:
    """枚举本地固定磁盘与可移动磁盘根路径（跳过光驱与慢速网络映射盘）。"""
    DRIVE_REMOVABLE = 2
    DRIVE_FIXED = 3
    roots: list[Path] = []
    try:
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetLogicalDrives.argtypes = []
        kernel32.GetLogicalDrives.restype = wintypes.DWORD
        kernel32.GetDriveTypeW.argtypes = [wintypes.LPCWSTR]
        kernel32.GetDriveTypeW.restype = wintypes.UINT
        mask = int(kernel32.GetLogicalDrives())
        for idx in range(26):
            if not (mask & (1 << idx)):
                continue
            letter = chr(ord("A") + idx)
            root_str = f"{letter}:\\"
            dtype = int(kernel32.GetDriveTypeW(root_str))
            if dtype in (DRIVE_FIXED, DRIVE_REMOVABLE):
                roots.append(Path(root_str))
    except Exception:
        for letter in ("C", "D", "E", "F", "G"):
            p = Path(f"{letter}:\\")
            if p.exists():
                roots.append(p)
    # 优先扫描非系统盘（多数游戏安装在 D/E/F 盘），再扫 C 盘
    sys_drive = os.environ.get("SystemDrive", "C:").upper()
    roots.sort(key=lambda p: (str(p).upper().startswith(sys_drive), str(p).upper()))
    return roots


def scan_drives_for_game_dir(
    roots: list[Path] | None = None,
    *,
    max_depth: int = 3,
    timeout_seconds: float = 3.0,
) -> Path | None:
    """在本地磁盘 1~max_depth 层目录内极速浅扫 gakumas.exe，跳过系统大目录并带超时保护。"""
    scan_roots = _list_local_drive_roots() if roots is None else list(roots)
    deadline = time.monotonic() + max(0.2, float(timeout_seconds))
    queue: list[tuple[Path, int]] = [(r, 0) for r in scan_roots]
    head = 0
    while head < len(queue):
        if time.monotonic() > deadline:
            break
        cur, depth = queue[head]
        head += 1
        if _is_valid_game_dir(cur):
            return cur
        if depth >= max_depth:
            continue
        cur_name_lower = cur.name.lower()
        is_prog_files = cur_name_lower in ("program files", "program files (x86)")
        try:
            with os.scandir(cur) as it:
                sub_dirs: list[Path] = []
                for entry in it:
                    if time.monotonic() > deadline:
                        return None
                    try:
                        if not entry.is_dir(follow_symlinks=False):
                            continue
                    except OSError:
                        continue
                    name_l = entry.name.lower()
                    if name_l in SKIP_SCAN_DIR_NAMES or name_l.startswith("."):
                        continue
                    if is_prog_files and not any(k in name_l for k in ("dmm", "gaku", "gkms", "imas")):
                        continue
                    sub_path = Path(entry.path)
                    # 目录名命中常见游戏名时优先检查
                    if name_l == "gakumas" and _is_valid_game_dir(sub_path):
                        return sub_path
                    sub_dirs.append(sub_path)
                sub_dirs.sort(
                    key=lambda p: (
                        0 if any(k in p.name.lower() for k in ("gaku", "gkms", "imas", "dmm", "game")) else 1,
                        p.name.lower(),
                    )
                )
                for sub_path in sub_dirs:
                    queue.append((sub_path, depth + 1))
        except OSError:
            continue
    return None


def find_game_dir_with_source(
    *,
    allow_disk_scan: bool = True,
    ignore_saved: bool = False,
    scan_timeout: float = 2.5,
) -> tuple[Path | None, str]:
    """多级自动探测游戏目录，返回 (Path | None, 命中来源说明)。"""
    if not ignore_saved:
        conf_file = app_base_dir() / CONF_FILE_NAME
        if conf_file.is_file():
            saved = _clean_user_text(conf_file.read_text("utf-8-sig", errors="ignore"))
            if _is_valid_game_dir(saved):
                return Path(saved), "上次保存的配置"

    running_dir = find_running_game_dir()
    if running_dir is not None:
        return running_dir, "正在运行的游戏进程"

    dmm_dir = find_game_dir_from_dmm_cnf()
    if dmm_dir is not None:
        return dmm_dir, "DMM 配置文件"

    base = app_base_dir()
    for cand in (base, base / "gakumas", base.parent, base.parent / "gakumas"):
        if _is_valid_game_dir(cand):
            return cand, "导出器所在目录附近"

    for d in DEFAULT_GAME_DIRS:
        if _is_valid_game_dir(d):
            return d, "常见安装路径"

    if allow_disk_scan:
        scanned = scan_drives_for_game_dir(max_depth=3, timeout_seconds=scan_timeout)
        if scanned is not None:
            return scanned, "本地磁盘自动扫描"

    return None, ""


def find_game_dir(*, allow_disk_scan: bool = True, ignore_saved: bool = False) -> Path | None:
    """自动探测游戏安装目录（记忆配置 → 运行进程 → 全用户 DMM 配置 → 邻近/常见路径 → 磁盘浅扫）。"""
    path, _ = find_game_dir_with_source(allow_disk_scan=allow_disk_scan, ignore_saved=ignore_saved)
    return path


def save_game_dir(game_dir: Path) -> None:
    try:
        (app_base_dir() / CONF_FILE_NAME).write_text(str(game_dir), encoding="utf-8")
    except Exception:
        pass


def load_saved_api_url() -> str:
    """按优先级读取短码服务地址：同目录 gkms-api-url.txt → 环境变量 → 随包内置 default-api-url.txt。"""
    conf = app_base_dir() / API_CONF_FILE_NAME
    if conf.is_file():
        try:
            saved = _clean_user_text(conf.read_text("utf-8-sig", errors="ignore"))
            if saved:
                return saved
        except OSError:
            pass
    env_url = _clean_user_text(os.environ.get("GKMS_BOX_API_BASE_URL", ""))
    if env_url:
        return env_url
    bundled = find_bundled_resource(DEFAULT_API_CONF_FILE_NAME)
    if bundled is not None and bundled.is_file():
        try:
            return _clean_user_text(bundled.read_text("utf-8-sig", errors="ignore"))
        except OSError:
            pass
    return ""


def save_api_url(url: str) -> None:
    try:
        (app_base_dir() / API_CONF_FILE_NAME).write_text(_clean_user_text(url), encoding="utf-8")
    except OSError:
        pass


def is_admin() -> bool:
    try:
        shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        shell32.IsUserAnAdmin.argtypes = []
        shell32.IsUserAnAdmin.restype = wintypes.BOOL
        return bool(shell32.IsUserAnAdmin())
    except Exception:
        return False


def ensure_admin(argv: list[str] | None = None) -> bool:
    """未提权时触发 UAC 重新以管理员身份启动当前进程；返回 True 表示当前已是管理员可继续执行。"""
    if is_admin():
        return True
    raw_args = list(sys.argv[1:] if argv is None else argv)
    if getattr(sys, "frozen", False):
        exe = sys.executable
        params = " ".join(f'"{a}"' for a in raw_args)
    else:
        exe = sys.executable
        script = str(Path(__file__).resolve())
        params = " ".join(f'"{a}"' for a in [script, *raw_args])

    shell32 = ctypes.WinDLL("shell32", use_last_error=True)
    shell32.ShellExecuteW.argtypes = [
        wintypes.HWND,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        ctypes.c_int,
    ]
    shell32.ShellExecuteW.restype = wintypes.HINSTANCE
    rc = int(shell32.ShellExecuteW(None, "runas", exe, params, str(app_base_dir()), 1))
    if rc <= 32:
        raise RuntimeError(f"需要管理员权限才能运行（UAC 被拒绝或失败，错误码：{rc}）")
    return False


def list_gakumas_pids() -> list[int]:
    """枚举当前运行中的 gakumas.exe PID。"""
    TH32CS_SNAPPROCESS = 0x00000002
    INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_void_p),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = wintypes.BOOL
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snap in (None, 0, INVALID_HANDLE_VALUE):
        return []
    pids: list[int] = []
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        ok = kernel32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            if entry.szExeFile.lower() == "gakumas.exe":
                pids.append(int(entry.th32ProcessID))
            ok = kernel32.Process32NextW(snap, ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(snap)
    return pids


def kill_game(timeout_ms: int = 10000) -> int:
    """强制结束所有 gakumas.exe（TerminateProcess + taskkill /F /T 兜底）并等待彻底退出以释放 DLL 锁。"""
    pids = list_gakumas_pids()
    if not pids:
        return 0
    PROCESS_TERMINATE = 0x0001
    SYNCHRONIZE = 0x00100000
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel32.TerminateProcess.restype = wintypes.BOOL
    kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    handles = []
    killed = 0
    for pid in pids:
        h = kernel32.OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, False, pid)
        if h:
            if kernel32.TerminateProcess(h, 0):
                killed += 1
            handles.append(h)
    deadline = time.monotonic() + timeout_ms / 1000.0
    for h in handles:
        remain = max(0, int((deadline - time.monotonic()) * 1000))
        kernel32.WaitForSingleObject(h, remain)
        kernel32.CloseHandle(h)

    # 若仍有残余进程（如权限/句柄原因），使用 taskkill /F /T 强制清场
    if list_gakumas_pids():
        try:
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            subprocess.run(
                ["taskkill", "/F", "/T", "/IM", "gakumas.exe"],
                capture_output=True,
                timeout=6,
                creationflags=creation_flags,
            )
            killed = max(killed, len(pids))
        except Exception:
            pass

    for _ in range(16):
        if not list_gakumas_pids():
            break
        time.sleep(0.25)
    if list_gakumas_pids():
        raise RuntimeError("游戏进程未能完全退出，请在任务管理器结束 gakumas.exe 后再试")
    return killed


def _dmm_launch_info(game_dir: Path | None = None) -> tuple[str, str]:
    target_resolved = None
    if game_dir:
        try:
            target_resolved = game_dir.resolve()
        except OSError:
            target_resolved = None
    fallback_pair: tuple[str, str] | None = None
    for cnf in _iter_dmm_cnf_paths():
        try:
            cfg = json.loads(cnf.read_text("utf-8-sig", errors="ignore"))
            for item in cfg.get("contents") or []:
                gt = str(item.get("gameType") or "GCL").strip().upper()
                pid = str(item.get("productId") or "").strip()
                if not (re.fullmatch(r"[A-Z0-9_-]{1,32}", gt) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", pid)):
                    continue
                detail = item.get("detail") or {}
                p_str = detail.get("path") if isinstance(detail, dict) else None
                if target_resolved and p_str:
                    try:
                        if Path(p_str).resolve() == target_resolved:
                            return gt, pid
                    except OSError:
                        pass
                if pid == "gakumas" and fallback_pair is None:
                    fallback_pair = (gt, pid)
        except Exception:
            continue
    return fallback_pair or ("GCL", "gakumas")


def launch_game(game_dir: Path | None = None) -> None:
    """通过 DMM Game Player URI 启动《学园偶像大师》。"""
    gt, pid = _dmm_launch_info(game_dir)
    channel = "main" if gt == "MAIN" else "cl"
    uri = f"dmmgameplayer://play/{gt}/{pid}/{channel}/win"
    try:
        os.startfile(uri)  # type: ignore[attr-defined]
        return
    except OSError:
        pass

    player = next((p for p in DMM_PLAYER_CANDIDATES if p.is_file()), None)
    if player is None:
        raise RuntimeError("无法通过 dmmgameplayer:// 协议启动，也未找到 DMMGamePlayer.exe，请先手动从 DMM 启动一次游戏。")
    try:
        subprocess.Popen([str(player), uri])
    except OSError as exc:
        raise RuntimeError(f"无法启动 DMM Game Player（{exc}），请手动打开 DMM 后重试。") from exc


# ---------------------------------------------------------------------------
# 临时 DLL 部署、备份与还原（兼容原版 manifest.json 格式）
# ---------------------------------------------------------------------------


def _write_manifest_atomic(manifest_path: Path, data: dict) -> None:
    """以临时文件 + os.replace 原子落盘 manifest.json，防止中途崩溃损坏清单。"""
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = manifest_path.with_name(f".{manifest_path.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp_path, manifest_path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _resolve_backup_file(backup_root: Path, rel: str, meta: dict | None) -> Path:
    """兼容原版 manifest（meta['backup'] 字段）与旧版（直接使用 rel 路径）。"""
    rel_clean = rel.replace("\\", "/")
    bak_rel = (meta or {}).get("backup") if isinstance(meta, dict) else None
    if isinstance(bak_rel, str) and bak_rel.strip():
        cand = backup_root / bak_rel.strip().replace("\\", "/")
        if cand.is_file():
            return cand
    return backup_root / rel_clean


def plant_session_files(game_dir: Path) -> list[str]:
    """将随包完整 game_env 组件临时部署到游戏目录，原文件备份进 .gkms_box_backup。"""
    backup_root = game_dir / BACKUP_DIR_NAME
    manifest_path = backup_root / MANIFEST_NAME
    backup_root.mkdir(parents=True, exist_ok=True)

    manifest: dict = {
        "version": 1,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "files": {},
    }
    reused_backup = False
    if manifest_path.is_file():
        try:
            loaded = json.loads(manifest_path.read_text("utf-8"))
        except Exception as exc:
            raise RuntimeError(f"检测到损坏的备份清单 {manifest_path}，请先手动检查 {backup_root} 后再试。") from exc
        if not isinstance(loaded, dict) or not isinstance(loaded.get("files"), dict):
            raise RuntimeError(f"备份清单格式异常：{manifest_path}，请先手动检查 {backup_root}。")
        manifest = loaded
        reused_backup = True

    notes: list[str] = ["续用已有备份" if reused_backup else "新建原始备份"]
    # 关键代理 DLL 必须存在，其他辅助配置项若缺失则跳过
    required_rels = {"winmm.dll", "winmm_real.dll", "xinput9_1_0.dll"}

    for rel in SESSION_REL_PATHS:
        src = find_bundled_resource(f"game_env/{rel}")
        if src is None or not src.is_file():
            if rel in required_rels:
                raise FileNotFoundError(f"缺少随包代理组件 game_env/{rel}，无法部署导出环境。")
            continue
        dst = game_dir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)

        if rel not in manifest["files"]:
            bak_file = backup_root / rel
            if dst.exists():
                bak_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(dst, bak_file)
                manifest["files"][rel] = {"existed": True, "backup": rel}
                notes.append(f"{rel}=已备份")
            else:
                manifest["files"][rel] = {"existed": False, "backup": None}
                notes.append(f"{rel}=新增临时文件")
            # 覆盖目标前即时原子落盘，防止中途异常丢失已登记的备份记录
            _write_manifest_atomic(manifest_path, manifest)

        if not dst.exists() or dst.read_bytes() != src.read_bytes():
            shutil.copy2(src, dst)
        _write_manifest_atomic(manifest_path, manifest)

    (game_dir / SENTINEL_NAME).write_text("session by GkmsBoxLocalExporter\n", encoding="utf-8")
    (game_dir / WINMM_SENTINEL_NAME).write_text("session by GkmsBoxLocalExporter\n", encoding="utf-8")
    _write_manifest_atomic(manifest_path, manifest)
    return notes


def restore_session_files(game_dir: Path, errors: list[str] | None = None) -> bool:
    """还原游戏目录原有文件并清理 .gkms_box_backup；返回 True 表示仍有文件未成功还原或备份异常。"""
    backup_root = game_dir / BACKUP_DIR_NAME
    manifest_path = backup_root / MANIFEST_NAME
    busy = False

    def _record_err(msg: str) -> None:
        if errors is not None:
            errors.append(msg)
        try:
            sys.stderr.write(f"[restore_session_files] {msg}\n")
        except Exception:
            pass

    if not manifest_path.is_file():
        if backup_root.exists():
            _record_err(f"备份目录存在但缺少清单 {manifest_path}，已保留现场供人工核查。")
            return True
        for marker in (SENTINEL_NAME, WINMM_SENTINEL_NAME):
            mp = game_dir / marker
            if mp.exists():
                try:
                    mp.unlink()
                except OSError as exc:
                    busy = True
                    _record_err(f"无法清理标记文件 {marker}：{exc}")
        return busy

    try:
        manifest = json.loads(manifest_path.read_text("utf-8"))
    except Exception as exc:
        _record_err(f"备份清单损坏无法解析 {manifest_path}：{exc}")
        return True

    if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), dict):
        _record_err(f"备份清单格式异常：{manifest_path}")
        return True

    files_meta: dict = manifest["files"]
    remaining: dict = {}
    for rel, meta in files_meta.items():
        rel_clean = str(rel).replace("\\", "/")
        dst = game_dir / rel_clean
        bak_file = _resolve_backup_file(backup_root, rel_clean, meta)
        existed = bool((meta or {}).get("existed"))
        try:
            if existed:
                if not bak_file.is_file():
                    busy = True
                    remaining[rel] = meta
                    _record_err(f"原文件备份缺失，无法安全还原 {rel_clean}（期望备份路径：{bak_file}）")
                    continue
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(bak_file, dst)
            elif dst.exists():
                dst.unlink()
        except OSError as exc:
            busy = True
            remaining[rel] = meta
            _record_err(f"还原 {rel_clean} 失败（可能仍被游戏占用）：{exc}")

    if remaining or busy:
        if remaining:
            try:
                updated = dict(manifest)
                updated["files"] = remaining
                _write_manifest_atomic(manifest_path, updated)
            except OSError as exc:
                _record_err(f"更新剩余备份清单失败：{exc}")
        return True

    try:
        shutil.rmtree(backup_root)
    except OSError as exc:
        _record_err(f"清理备份目录失败 {backup_root}：{exc}")
        return True

    for marker in (SENTINEL_NAME, WINMM_SENTINEL_NAME):
        mp = game_dir / marker
        if mp.exists():
            try:
                mp.unlink()
            except OSError as exc:
                busy = True
                _record_err(f"清理哨兵文件失败 {marker}：{exc}")
    return busy


def has_pending_session_files(game_dir: Path | None) -> bool:
    """检查游戏目录是否存在未还原的临时会话标记或备份清单。"""
    if game_dir is None or not game_dir.is_dir():
        return False
    return (
        (game_dir / BACKUP_DIR_NAME / MANIFEST_NAME).is_file()
        or (game_dir / BACKUP_DIR_NAME).exists()
        or (game_dir / SENTINEL_NAME).exists()
        or (game_dir / WINMM_SENTINEL_NAME).exists()
    )


_TRACKED_GAME_DIRS: list[Path] = []


def register_tracked_game_dir(game_dir: Path | None) -> None:
    """登记本进程接触/投放过的游戏目录，供关闭与 atexit 强制还原扫描。"""
    if game_dir is None or not game_dir.is_dir():
        return
    try:
        key = str(game_dir.resolve()).lower()
    except OSError:
        key = str(game_dir).lower()
    for existing in _TRACKED_GAME_DIRS:
        try:
            ek = str(existing.resolve()).lower()
        except OSError:
            ek = str(existing).lower()
        if ek == key:
            return
    _TRACKED_GAME_DIRS.append(game_dir)


def collect_all_pending_dirs(*extra_dirs: Path | None) -> list[Path]:
    """汇总所有已登记、传入以及自动探测到的含未还原临时文件的游戏目录。"""
    candidates: list[Path | None] = [*_TRACKED_GAME_DIRS, *extra_dirs]
    detected = find_game_dir()
    if detected is not None:
        candidates.append(detected)
    result: list[Path] = []
    seen: set[str] = set()
    for cand in candidates:
        if cand is None or not cand.is_dir():
            continue
        try:
            key = str(cand.resolve()).lower()
        except OSError:
            key = str(cand).lower()
        if key in seen:
            continue
        seen.add(key)
        if has_pending_session_files(cand):
            result.append(cand)
    return result


def force_close_and_restore(
    game_dir: Path | None,
    *,
    retries: int = 15,
    retry_delay: float = 0.25,
    on_log=None,
) -> tuple[bool, list[str]]:
    """强制结束占用 DLL 的游戏进程并带重试还原全部原文件；还原后强制二次核验目录干净。"""
    if not has_pending_session_files(game_dir) or game_dir is None:
        return True, []

    def _log(msg: str) -> None:
        if callable(on_log):
            try:
                on_log(msg)
            except Exception:
                pass

    errors: list[str] = []
    if list_gakumas_pids():
        _log("检测到游戏仍在运行，正在强制关闭 gakumas.exe 以释放 DLL 占用…")
        try:
            killed = kill_game()
            _log(f"已强制结束 {killed} 个游戏进程，正在还原原游戏文件…")
        except Exception as exc:
            errors.append(f"强制结束游戏进程失败：{exc}")
            return False, errors

    attempts = max(1, int(retries))
    last_errors: list[str] = []
    for idx in range(attempts):
        if idx > 0 and list_gakumas_pids():
            try:
                kill_game()
            except Exception as exc:
                last_errors = [f"强制结束游戏进程失败：{exc}"]
                time.sleep(retry_delay)
                continue
        cur_errors: list[str] = []
        busy = restore_session_files(game_dir, errors=cur_errors)
        if not busy and not has_pending_session_files(game_dir):
            _log("已强制还原游戏目录全部原文件并通过洁净核验。")
            return True, []
        last_errors = cur_errors or ["还原后仍检测到残留临时标记或备份目录。"]
        if any(("损坏" in e or "格式异常" in e or "缺失" in e) for e in cur_errors):
            break
        if idx + 1 < attempts:
            time.sleep(retry_delay)

    return False, last_errors or ["部分文件仍被占用，请确认游戏与安全软件未锁定目标文件后重试。"]


def _emergency_restore_on_exit() -> None:
    """进程退出最后一道兜底：若仍有任何未还原目录，强制关闭游戏并还原原文件。"""
    for gdir in collect_all_pending_dirs():
        try:
            force_close_and_restore(gdir, retries=10, retry_delay=0.2)
        except Exception:
            pass


atexit.register(_emergency_restore_on_exit)


# ---------------------------------------------------------------------------
# 命名管道服务端（常驻循环接收游戏 DLL 发来的多次 JSON 推送）
# ---------------------------------------------------------------------------


def _pipe_security_attributes():
    """构造允许低完整性游戏进程连接的命名管道安全属性。"""
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class SECURITY_ATTRIBUTES(ctypes.Structure):
        _fields_ = [
            ("nLength", wintypes.DWORD),
            ("lpSecurityDescriptor", ctypes.c_void_p),
            ("bInheritHandle", wintypes.BOOL),
        ]

    sddl = "D:(A;;GA;;;WD)S:(ML;;NW;;;LW)"
    sd = ctypes.c_void_p()
    advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(wintypes.ULONG),
    ]
    advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL
    ok = advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, ctypes.byref(sd), None)
    if not ok:
        raise ctypes.WinError(ctypes.get_last_error())
    sa = SECURITY_ATTRIBUTES()
    sa.nLength = ctypes.sizeof(SECURITY_ATTRIBUTES)
    sa.lpSecurityDescriptor = sd.value
    sa.bInheritHandle = False
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    return sa, sd, kernel32.LocalFree


def _create_overlapped_pipe():
    """创建支持异步取消的命名管道句柄与人工复位事件句柄。"""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateNamedPipeW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    kernel32.CreateNamedPipeW.restype = wintypes.HANDLE
    kernel32.CreateEventW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR]
    kernel32.CreateEventW.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    PIPE_ACCESS_INBOUND = 0x00000001
    FILE_FLAG_FIRST_PIPE_INSTANCE = 0x00080000
    FILE_FLAG_OVERLAPPED = 0x40000000
    PIPE_TYPE_BYTE = 0x00000000
    PIPE_REJECT_REMOTE_CLIENTS = 0x00000008
    INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value

    sa, sd, local_free = _pipe_security_attributes()
    pipe = INVALID_HANDLE_VALUE
    try:
        pipe = kernel32.CreateNamedPipeW(
            PIPE_NAME,
            PIPE_ACCESS_INBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED,
            PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            0,
            1048576,
            0,
            ctypes.byref(sa),
        )
        if pipe in (None, 0, INVALID_HANDLE_VALUE):
            raise ctypes.WinError(ctypes.get_last_error())
        event = kernel32.CreateEventW(None, True, False, None)
        if not event:
            raise ctypes.WinError(ctypes.get_last_error())
        return pipe, event
    except Exception:
        if pipe not in (None, 0, INVALID_HANDLE_VALUE):
            kernel32.CloseHandle(pipe)
        raise
    finally:
        if sd.value:
            local_free(sd)


def serve_pipe_loop(
    pipe,
    event,
    stop_event: threading.Event,
    on_payload,
    on_log,
    *,
    max_messages: int = 0,
) -> None:
    """常驻循环等待游戏 DLL 经命名管道发来 JSON；收到空包或单次推送后自动断开重听直至 stop_event 置位。"""
    ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

    class OVERLAPPED(ctypes.Structure):
        _fields_ = [
            ("Internal", ULONG_PTR),
            ("InternalHigh", ULONG_PTR),
            ("Offset", wintypes.DWORD),
            ("OffsetHigh", wintypes.DWORD),
            ("hEvent", wintypes.HANDLE),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.ResetEvent.argtypes = [wintypes.HANDLE]
    kernel32.ResetEvent.restype = wintypes.BOOL
    kernel32.ConnectNamedPipe.argtypes = [wintypes.HANDLE, ctypes.POINTER(OVERLAPPED)]
    kernel32.ConnectNamedPipe.restype = wintypes.BOOL
    kernel32.DisconnectNamedPipe.argtypes = [wintypes.HANDLE]
    kernel32.DisconnectNamedPipe.restype = wintypes.BOOL
    kernel32.ReadFile.argtypes = [
        wintypes.HANDLE,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(OVERLAPPED),
    ]
    kernel32.ReadFile.restype = wintypes.BOOL
    kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.GetOverlappedResult.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(OVERLAPPED),
        ctypes.POINTER(wintypes.DWORD),
        wintypes.BOOL,
    ]
    kernel32.GetOverlappedResult.restype = wintypes.BOOL
    kernel32.CancelIoEx.argtypes = [wintypes.HANDLE, ctypes.POINTER(OVERLAPPED)]
    kernel32.CancelIoEx.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value
    ERROR_BROKEN_PIPE = 109
    ERROR_PIPE_CONNECTED = 535
    ERROR_OPERATION_ABORTED = 995
    ERROR_IO_PENDING = 997
    WAIT_OBJECT_0 = 0x00000000
    WAIT_TIMEOUT = 0x00000102
    WAIT_FAILED = 0xFFFFFFFF

    def _wait_overlapped(ov: OVERLAPPED) -> tuple[bool, int, int, bool]:
        transferred = wintypes.DWORD(0)
        while True:
            if stop_event.is_set():
                kernel32.CancelIoEx(pipe, ctypes.byref(ov))
                kernel32.GetOverlappedResult(pipe, ctypes.byref(ov), ctypes.byref(transferred), True)
                return False, 0, ERROR_OPERATION_ABORTED, True
            wait_res = kernel32.WaitForSingleObject(event, 150)
            if wait_res == WAIT_TIMEOUT:
                continue
            if wait_res == WAIT_OBJECT_0:
                ok_res = bool(
                    kernel32.GetOverlappedResult(pipe, ctypes.byref(ov), ctypes.byref(transferred), False)
                )
                err_res = 0 if ok_res else ctypes.get_last_error()
                return ok_res, int(transferred.value), err_res, False
            if wait_res == WAIT_FAILED:
                werr = ctypes.get_last_error()
                kernel32.CancelIoEx(pipe, ctypes.byref(ov))
                kernel32.GetOverlappedResult(pipe, ctypes.byref(ov), ctypes.byref(transferred), True)
                raise ctypes.WinError(werr)

    buf = ctypes.create_string_buffer(65536)
    handled = 0
    try:
        while not stop_event.is_set():
            kernel32.ResetEvent(event)
            conn_ov = OVERLAPPED()
            conn_ov.hEvent = event
            connected = bool(kernel32.ConnectNamedPipe(pipe, ctypes.byref(conn_ov)))
            if not connected:
                err = ctypes.get_last_error()
                if err == ERROR_PIPE_CONNECTED:
                    pass
                elif err == ERROR_IO_PENDING:
                    ok_conn, _, cerr, stopped = _wait_overlapped(conn_ov)
                    if stopped:
                        break
                    if not ok_conn:
                        if stop_event.is_set() and cerr == ERROR_OPERATION_ABORTED:
                            break
                        on_log(f"等待游戏连接异常（错误码 {cerr}），将继续重听…")
                        time.sleep(0.2)
                        continue
                else:
                    if stop_event.is_set():
                        break
                    on_log(f"命名管道连接异常（错误码 {err}），将继续重听…")
                    time.sleep(0.2)
                    continue

            try:
                chunks: list[bytes] = []
                total = 0
                too_large = False
                while not stop_event.is_set():
                    kernel32.ResetEvent(event)
                    read_ov = OVERLAPPED()
                    read_ov.hEvent = event
                    bytes_read = wintypes.DWORD(0)
                    ok = bool(kernel32.ReadFile(pipe, buf, 65536, ctypes.byref(bytes_read), ctypes.byref(read_ov)))
                    if ok:
                        nread = int(bytes_read.value)
                    else:
                        rerr = ctypes.get_last_error()
                        if rerr == ERROR_IO_PENDING:
                            ok_r, nread, gerr, stopped = _wait_overlapped(read_ov)
                            if stopped:
                                break
                            if not ok_r:
                                if gerr == ERROR_BROKEN_PIPE:
                                    break
                                if stop_event.is_set() and gerr == ERROR_OPERATION_ABORTED:
                                    break
                                on_log(f"读取游戏数据异常（错误码 {gerr}）")
                                break
                        elif rerr == ERROR_BROKEN_PIPE:
                            break
                        elif stop_event.is_set() and rerr == ERROR_OPERATION_ABORTED:
                            break
                        else:
                            on_log(f"读取游戏数据失败（错误码 {rerr}）")
                            break

                    if nread <= 0:
                        break
                    total += nread
                    if total > MAX_PIPE_BYTES:
                        too_large = True
                        on_log("游戏发来的 JSON 超过 4 MiB 限制，已丢弃。")
                        break
                    chunks.append(buf.raw[:nread])

                if stop_event.is_set():
                    break
                if not too_large and chunks:
                    raw_text = b"".join(chunks).decode("utf-8", errors="replace").strip()
                    if raw_text:
                        try:
                            payload = json.loads(raw_text)
                        except json.JSONDecodeError as exc:
                            on_log(f"管道 JSON 解析失败：{exc}")
                        else:
                            if isinstance(payload, dict):
                                on_payload(payload)
                                handled += 1
                                if max_messages > 0 and handled >= max_messages:
                                    break
                            else:
                                on_log("收到非对象 JSON，已忽略。")
            finally:
                kernel32.DisconnectNamedPipe(pipe)
    finally:
        if event:
            kernel32.CloseHandle(event)
        if pipe not in (None, 0, INVALID_HANDLE_VALUE):
            kernel32.CloseHandle(pipe)


def listen_pipe_once(stop_event: threading.Event, on_payload, on_log) -> None:
    """兼容接口：等待一次命名管道推送并回调。"""
    pipe, event = _create_overlapped_pipe()
    on_log("命名管道已就绪，等待游戏启动并登录主页…")
    serve_pipe_loop(pipe, event, stop_event, on_payload, on_log, max_messages=1)


# ---------------------------------------------------------------------------
# GUI 界面
# ---------------------------------------------------------------------------


def get_dpi_scale() -> float:
    """获取当前系统 DPI 缩放比（96dpi=1.0）。"""
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
        user32.GetDC.argtypes = [wintypes.HWND]
        user32.GetDC.restype = wintypes.HDC
        gdi32.GetDeviceCaps.argtypes = [wintypes.HDC, ctypes.c_int]
        gdi32.GetDeviceCaps.restype = ctypes.c_int
        user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
        user32.ReleaseDC.restype = ctypes.c_int

        dc = user32.GetDC(None)
        if not dc:
            return 1.0
        try:
            dpi = gdi32.GetDeviceCaps(dc, 88)  # LOGPIXELSX
        finally:
            user32.ReleaseDC(None, dc)
        if dpi > 0:
            return max(1.0, min(2.5, float(dpi) / 96.0))
    except Exception:
        pass
    return 1.0


def enable_dpi_awareness() -> float:
    try:
        shcore = ctypes.WinDLL("shcore", use_last_error=True)
        shcore.SetProcessDpiAwareness.argtypes = [ctypes.c_int]
        shcore.SetProcessDpiAwareness.restype = ctypes.c_long
        shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.SetProcessDPIAware.argtypes = []
            user32.SetProcessDPIAware.restype = wintypes.BOOL
            user32.SetProcessDPIAware()
        except Exception:
            pass
    return get_dpi_scale()


def scaled_geometry(win: tk.Misc, base_w: int, base_h: int, scale: float) -> tuple[int, int]:
    """按 DPI 缩放比例居中摆放窗口并避免超出屏幕边界。"""
    win.update_idletasks()
    sw = win.winfo_screenwidth()
    sh = win.winfo_screenheight()
    w = min(int(round(base_w * scale)), max(480, int(sw * 0.90)))
    h = min(int(round(base_h * scale)), max(400, int(sh * 0.88)))
    x = max(0, (sw - w) // 2)
    y = max(0, (sh - h) // 2)
    win.geometry(f"{w}x{h}+{x}+{y}")
    return w, h


def can_accept_disclaimer(remaining_seconds: int, agreed: bool) -> bool:
    """仅当 5 秒倒计时归零且用户已勾选同意时才允许继续使用。"""
    return int(remaining_seconds) <= 0 and bool(agreed)


class DisclaimerDialog(tk.Toplevel):
    """启动时弹出的 5 秒强制使用须知与风险提示模态弹窗。"""

    def __init__(self, master: tk.Misc, scale: float = 1.0) -> None:
        super().__init__(master)
        self.title("使用须知与风险提示")
        self.configure(bg="#F7F6F4")
        self.resizable(True, True)

        ico = find_bundled_resource("icon.ico")
        if ico and ico.is_file():
            try:
                self.iconbitmap(str(ico))
            except Exception:
                pass

        self.scale = scale
        self.accepted = False
        self._remaining = DISCLAIMER_WAIT_SECONDS
        self.agreed_var = tk.BooleanVar(value=False)

        self._build_ui()
        self.protocol("WM_DELETE_WINDOW", self._on_reject)
        w, h = scaled_geometry(self, 680, 540, scale)
        self.minsize(min(w, int(round(580 * scale))), min(h, int(round(460 * scale))))

        self.transient(master)
        self.grab_set()
        self.lift()
        self.focus_force()
        self.after(1000, self._tick)

    def _build_ui(self) -> None:
        pad = int(round(16 * self.scale))
        hdr = tk.Frame(self, bg="#F7F6F4")
        hdr.pack(side="top", fill="x", padx=pad, pady=(int(round(14 * self.scale)), 6))
        tk.Label(
            hdr,
            text="使用前请仔细阅读：使用须知与风险提示",
            font=("Microsoft YaHei UI", 12, "bold"),
            bg="#F7F6F4",
            fg="#C0392B",
        ).pack(anchor="w")
        tk.Label(
            hdr,
            text="请阅读下方风险说明与操作步骤，等待倒计时结束并勾选同意后方可继续。",
            font=("Microsoft YaHei UI", 9),
            bg="#F7F6F4",
            fg="#6E6A66",
        ).pack(anchor="w", pady=(2, 0))

        btn_row = tk.Frame(self, bg="#F7F6F4")
        btn_row.pack(side="bottom", fill="x", padx=pad, pady=(4, int(round(14 * self.scale))))
        tk.Button(
            btn_row,
            text="退出软件",
            command=self._on_reject,
            font=("Microsoft YaHei UI", 9),
            padx=14,
            pady=5,
        ).pack(side="left")

        self.btn_accept = tk.Button(
            btn_row,
            text=f"同意并继续 ({self._remaining}s)",
            command=self._on_accept,
            font=("Microsoft YaHei UI", 9, "bold"),
            padx=16,
            pady=5,
            relief="flat",
            state="disabled",
            bg="#D9D5CF",
            fg="#6E6A66",
        )
        self.btn_accept.pack(side="right")

        agree_row = tk.Frame(self, bg="#F7F6F4")
        agree_row.pack(side="bottom", fill="x", padx=pad, pady=(6, 4))
        tk.Checkbutton(
            agree_row,
            text="我已完整阅读并知悉上述使用风险与使用方法，自愿承担使用后果",
            variable=self.agreed_var,
            command=self._refresh_accept_btn,
            font=("Microsoft YaHei UI", 9, "bold"),
            bg="#F7F6F4",
            activebackground="#F7F6F4",
            fg="#1A1918",
            wraplength=int(round(610 * self.scale)),
            justify="left",
            cursor="hand2",
        ).pack(anchor="w")

        body = scrolledtext.ScrolledText(
            self,
            font=("Microsoft YaHei UI", 9),
            wrap="char",
            bg="#FFFFFF",
            fg="#1A1918",
            bd=1,
            relief="solid",
            padx=10,
            pady=8,
            height=10,
        )
        body.pack(side="top", fill="both", expand=True, padx=pad, pady=6)
        body.insert("1.0", DISCLAIMER_TEXT)
        body.see("1.0")
        body.configure(state="disabled")

    def _tick(self) -> None:
        if not self.winfo_exists():
            return
        if self._remaining > 0:
            self._remaining -= 1
            self._refresh_accept_btn()
            if self._remaining > 0:
                self.after(1000, self._tick)

    def _refresh_accept_btn(self) -> None:
        if self._remaining > 0:
            self.btn_accept.configure(
                text=f"同意并继续 ({self._remaining}s)",
                state="disabled",
                bg="#D9D5CF",
                fg="#6E6A66",
                cursor="arrow",
            )
            return
        if can_accept_disclaimer(self._remaining, self.agreed_var.get()):
            self.btn_accept.configure(
                text="同意并继续",
                state="normal",
                bg="#C44D63",
                fg="#FFFFFF",
                cursor="hand2",
            )
        else:
            self.btn_accept.configure(
                text="同意并继续",
                state="disabled",
                bg="#D9D5CF",
                fg="#6E6A66",
                cursor="arrow",
            )

    def _on_accept(self) -> None:
        if not can_accept_disclaimer(self._remaining, self.agreed_var.get()):
            return
        self.accepted = True
        self.grab_release()
        self.destroy()

    def _on_reject(self) -> None:
        self.accepted = False
        try:
            self.grab_release()
        except Exception:
            pass
        self.destroy()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def short_code_endpoint(value: str) -> str:
    parsed = urlsplit(_clean_user_text(value))
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("请输入 Bot 使用的 HTTPS 域名或完整的 /api/binds 地址。") from exc
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or (port is not None and not (1 <= port <= 65535))
        or parsed.query
        or parsed.fragment
        or parsed.path.rstrip("/") not in ("", "/api/binds")
    ):
        raise ValueError("请输入 Bot 使用的 HTTPS 域名或完整的 /api/binds 地址。")
    return f"https://{parsed.netloc}/api/binds"


def request_short_code(endpoint: str, support_code: str, cidol_code: str) -> str:
    if not support_code and not cidol_code:
        raise ValueError("当前没有可上传的卡片。")
    body = json.dumps({"box": support_code, "cidol": cidol_code}).encode("utf-8")
    request = Request(
        endpoint,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "gkms-box-local-exporter/1.1",
        },
    )
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            raw = response.read(4097)
    except HTTPError as error:
        if error.code == 429:
            raise ValueError("生成短码过于频繁，请稍后再试。") from error
        detail = ""
        try:
            err_body = error.read(512).decode("utf-8", errors="ignore")
            parsed_err = json.loads(err_body)
            if isinstance(parsed_err, dict) and parsed_err.get("message"):
                detail = f"（{parsed_err['message']}）"
        except Exception:
            pass
        raise ValueError(f"短码服务返回 HTTP {error.code}{detail}，请核对服务地址和配置。") from error
    except (URLError, TimeoutError, http.client.HTTPException) as error:
        raise ValueError(f"无法连接短码服务（{error}），请检查地址和网络后重试。") from error

    if len(raw) > 4096:
        raise ValueError("短码服务返回的内容过大。")
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError("短码服务返回的内容无法读取。") from error

    code = payload.get("code") if isinstance(payload, dict) else None
    if not isinstance(code, str) or not re.fullmatch(r"g[0-9]{8}", code):
        raise ValueError("短码服务没有返回有效的 g 开头短码。")
    return code


class ExporterApp(tk.Tk):
    def __init__(self, scale: float = 1.0) -> None:
        super().__init__()
        self.scale = scale
        self.title(APP_TITLE)
        w, h = scaled_geometry(self, 880, 740, scale)
        self.minsize(min(w, int(round(720 * scale))), min(h, int(round(580 * scale))))
        self.configure(bg="#F7F6F4")

        ico = find_bundled_resource("icon.ico")
        if ico and ico.is_file():
            try:
                self.iconbitmap(str(ico))
            except Exception:
                pass

        self.stop_event = threading.Event()
        self.pipe_ready = False
        self._closing = False
        self.planted_game_dir: Path | None = None
        self.last_payload: dict | None = None
        self.support_code = ""
        self.cidol_code = ""
        self.short_code = ""
        self.short_busy = False
        self._last_uploaded_fp: tuple[str, str, str] | None = None
        self.short_base_var = tk.StringVar(value=load_saved_api_url())
        self.short_command_var = tk.StringVar()
        self._auto_searching = False

        detected, detected_src = find_game_dir_with_source(allow_disk_scan=False)
        if detected is not None:
            register_tracked_game_dir(detected)
        self.game_dir_var = tk.StringVar(value=str(detected) if detected else "")
        self.status_var = tk.StringVar(value="就绪")
        self.sup_info_var = tk.StringVar(value="支援卡代码（尚未抓取）")
        self.cid_info_var = tk.StringVar(value="P 偶像代码（尚未抓取）")

        self._build_ui()
        self.protocol("WM_DELETE_WINDOW", self._on_close)

        # 启动即建立常驻命名管道循环监听，避免错过游戏登录推送
        self._start_pipe_server()

        if detected is not None:
            self._check_startup_pending_restore(detected)
            self.log(f"就绪：admin={is_admin()}，游戏目录={detected}（来源：{detected_src}）")
        else:
            self.log(f"就绪：admin={is_admin()}，快速探测未找到游戏目录，正在后台自动扫描本地磁盘…")
            self._auto_search_dir(silent=True)

    def _check_startup_pending_restore(self, game_dir: Path | None) -> None:
        if not has_pending_session_files(game_dir):
            return
        self.log("检测到上次未还原的临时会话文件，正在检查自动还原…")
        if not list_gakumas_pids():
            restore_errors: list[str] = []
            busy = restore_session_files(game_dir, errors=restore_errors)
            for err_msg in restore_errors:
                self.log(f"自动还原异常：{err_msg}")
            if not busy:
                self.log("已自动还原游戏目录原有文件。")
            else:
                self.log("自动还原未完全完成，请检查备份目录后手动点击「停止并还原文件」。")
        else:
            self.log("提示：游戏当前正在运行（上次临时代理可能仍在生效），退出游戏后可自动还原或直接进入主页等待抓取。")

    def _start_pipe_server(self) -> None:
        try:
            pipe, event = _create_overlapped_pipe()
        except OSError as exc:
            self.pipe_ready = False
            self.btn_start.configure(state="disabled")
            self.btn_manual.configure(state="disabled")
            self.status_var.set("命名管道被占用（请关闭其他导出器）")
            self.log(f"创建命名管道失败（可能已打开另一个导出器）：{exc}")
            return

        self.pipe_ready = True
        self.log(f"常驻命名管道已就绪：{PIPE_NAME}（等待游戏进入主页自动推送）")
        threading.Thread(
            target=serve_pipe_loop,
            args=(pipe, event, self.stop_event, lambda p: self.after(0, self._on_payload, p), self.log),
            daemon=True,
        ).start()

    def _build_ui(self) -> None:
        pad = 14
        hdr = tk.Frame(self, bg="#F7F6F4")
        hdr.pack(fill="x", padx=pad, pady=(14, 8))
        tk.Label(
            hdr,
            text="学园偶像大师 · BOX 短码导出器",
            font=("Microsoft YaHei UI", 14, "bold"),
            bg="#F7F6F4",
            fg="#1A1918",
        ).pack(anchor="w")
        tk.Label(
            hdr,
            text="本地抓取精准 0~4 破长码并自动出短码；关闭本软件时会自动结束游戏并强制还原原游戏文件。",
            font=("Microsoft YaHei UI", 9),
            bg="#F7F6F4",
            fg="#6E6A66",
        ).pack(anchor="w", pady=(2, 0))

        top_card = tk.Frame(self, bg="#FFFFFF", bd=1, relief="solid")
        top_card.pack(fill="x", padx=pad, pady=6)

        row_dir = tk.Frame(top_card, bg="#FFFFFF")
        row_dir.pack(fill="x", padx=12, pady=(10, 6))
        tk.Label(row_dir, text="游戏目录：", font=("Microsoft YaHei UI", 9, "bold"), bg="#FFFFFF").pack(side="left")
        tk.Entry(row_dir, textvariable=self.game_dir_var, font=("Consolas", 9)).pack(
            side="left", fill="x", expand=True, padx=6
        )
        self.btn_auto_find = tk.Button(row_dir, text="自动搜索", command=self._auto_search_dir, width=9)
        self.btn_auto_find.pack(side="left", padx=(0, 6))
        tk.Button(row_dir, text="浏览…", command=self._browse_dir, width=8).pack(side="left")

        row_btn = tk.Frame(top_card, bg="#FFFFFF")
        row_btn.pack(fill="x", padx=12, pady=(4, 10))
        self.btn_start = tk.Button(
            row_btn,
            text="开始导出（重启游戏并抓取）",
            command=self._start_export,
            bg="#C44D63",
            fg="#FFFFFF",
            font=("Microsoft YaHei UI", 9, "bold"),
            padx=12,
            pady=4,
            relief="flat",
            cursor="hand2",
        )
        self.btn_start.pack(side="left")
        self.btn_manual = tk.Button(
            row_btn,
            text="手动就绪（仅放组件）",
            command=self._manual_ready,
            padx=10,
            pady=4,
        )
        self.btn_manual.pack(side="left", padx=(8, 0))
        tk.Button(row_btn, text="停止并还原文件", command=self._restore_only, padx=10, pady=4).pack(side="left", padx=8)
        tk.Button(row_btn, text="保存 JSON", command=self._save_json, padx=10, pady=4).pack(side="left")
        tk.Label(row_btn, textvariable=self.status_var, font=("Microsoft YaHei UI", 9), bg="#FFFFFF", fg="#2F7A4E").pack(
            side="right"
        )

        short_panel = tk.Frame(self, bg="#FFFFFF", bd=1, relief="solid", padx=12, pady=8)
        short_panel.pack(fill="x", padx=pad, pady=6)
        tk.Label(short_panel, text="Bot 短码服务", bg="#FFFFFF", font=("Microsoft YaHei UI", 9, "bold")).grid(
            row=0, column=0, sticky="w"
        )
        tk.Entry(short_panel, textvariable=self.short_base_var, font=("Consolas", 9)).grid(
            row=0, column=1, sticky="ew", padx=8
        )
        self.btn_short = tk.Button(short_panel, text="生成短码", command=self._generate_short_code, state="disabled")
        self.btn_short.grid(row=0, column=2, sticky="ew")
        tk.Label(short_panel, text="QQ 绑定指令", bg="#FFFFFF", font=("Microsoft YaHei UI", 9, "bold")).grid(
            row=1, column=0, sticky="w", pady=(5, 0)
        )
        tk.Entry(short_panel, textvariable=self.short_command_var, state="readonly", font=("Consolas", 10, "bold")).grid(
            row=1, column=1, sticky="ew", padx=8, pady=(5, 0)
        )
        tk.Button(short_panel, text="复制指令", command=self._copy_short_cmd).grid(row=1, column=2, sticky="ew", pady=(5, 0))
        short_panel.columnconfigure(1, weight=1)

        sup_card = tk.Frame(self, bg="#FFFFFF", bd=1, relief="solid")
        sup_card.pack(fill="x", padx=pad, pady=6)
        sup_hdr = tk.Frame(sup_card, bg="#FFFFFF")
        sup_hdr.pack(fill="x", padx=12, pady=(8, 4))
        tk.Label(sup_hdr, textvariable=self.sup_info_var, font=("Microsoft YaHei UI", 9, "bold"), bg="#FFFFFF").pack(
            side="left"
        )
        tk.Button(sup_hdr, text="复制绑定指令 (绑定 ...)", command=lambda: self._copy_cmd("support"), padx=8).pack(
            side="right"
        )
        tk.Button(sup_hdr, text="复制纯代码", command=lambda: self._copy_raw("support"), padx=8).pack(
            side="right", padx=6
        )
        self.sup_text = tk.Text(sup_card, height=3, font=("Consolas", 9), wrap="char", bd=1, relief="sunken")
        self.sup_text.pack(fill="x", padx=12, pady=(0, 10))

        cid_card = tk.Frame(self, bg="#FFFFFF", bd=1, relief="solid")
        cid_card.pack(fill="x", padx=pad, pady=6)
        cid_hdr = tk.Frame(cid_card, bg="#FFFFFF")
        cid_hdr.pack(fill="x", padx=12, pady=(8, 4))
        tk.Label(cid_hdr, textvariable=self.cid_info_var, font=("Microsoft YaHei UI", 9, "bold"), bg="#FFFFFF").pack(
            side="left"
        )
        tk.Button(cid_hdr, text="复制绑定指令 (绑定 ...)", command=lambda: self._copy_cmd("cidol"), padx=8).pack(
            side="right"
        )
        tk.Button(cid_hdr, text="复制纯代码", command=lambda: self._copy_raw("cidol"), padx=8).pack(
            side="right", padx=6
        )
        self.cid_text = tk.Text(cid_card, height=3, font=("Consolas", 9), wrap="char", bd=1, relief="sunken")
        self.cid_text.pack(fill="x", padx=12, pady=(0, 10))

        log_card = tk.Frame(self, bg="#FFFFFF", bd=1, relief="solid")
        log_card.pack(fill="both", expand=True, padx=pad, pady=(6, 14))
        tk.Label(log_card, text="运行日志", font=("Microsoft YaHei UI", 9, "bold"), bg="#FFFFFF").pack(
            anchor="w", padx=12, pady=(8, 2)
        )
        self.log_box = scrolledtext.ScrolledText(log_card, font=("Consolas", 9), state="disabled", height=6)
        self.log_box.pack(fill="both", expand=True, padx=12, pady=(0, 10))

    def log(self, msg: str) -> None:
        ts = time.strftime("%H:%M:%S")
        line = f"[{ts}] {msg}\n"

        def _append():
            if not self.winfo_exists():
                return
            self.log_box.configure(state="normal")
            self.log_box.insert("end", line)
            self.log_box.see("end")
            self.log_box.configure(state="disabled")

        self.after(0, _append)

    def _browse_dir(self) -> None:
        chosen = filedialog.askdirectory(title="选择包含 gakumas.exe 的游戏目录")
        if chosen:
            chosen_path = Path(chosen)
            self.game_dir_var.set(chosen)
            save_game_dir(chosen_path)
            register_tracked_game_dir(chosen_path)

    def _auto_search_dir(self, *, silent: bool = False) -> None:
        if self._auto_searching or self._closing:
            return
        self._auto_searching = True
        if hasattr(self, "btn_auto_find"):
            self.btn_auto_find.configure(state="disabled", text="搜索中…")
        if not silent:
            self.status_var.set("正在自动搜索游戏目录…")
            self.log("开始自动搜索游戏目录（进程 → DMM 配置 → 本地磁盘）…")

        def worker() -> None:
            found, src = find_game_dir_with_source(
                allow_disk_scan=True,
                ignore_saved=not silent,
                scan_timeout=4.0 if not silent else 2.0,
            )
            self.after(0, self._finish_auto_search_dir, found, src, silent)

        threading.Thread(target=worker, daemon=True).start()

    def _finish_auto_search_dir(self, found: Path | None, src: str, silent: bool) -> None:
        self._auto_searching = False
        if not self.winfo_exists():
            return
        if hasattr(self, "btn_auto_find"):
            self.btn_auto_find.configure(state="normal", text="自动搜索")
        if found is not None:
            # 静默后台扫描结束时，若用户已经手动填好了有效路径则不覆盖用户输入
            if silent and _is_valid_game_dir(self.game_dir_var.get().strip()):
                return
            self.game_dir_var.set(str(found))
            save_game_dir(found)
            register_tracked_game_dir(found)
            self._check_startup_pending_restore(found)
            self.status_var.set(f"已自动找到游戏目录（{src}）")
            self.log(f"自动搜索命中：{found}（来源：{src}）")
            return
        if silent:
            self.log("后台磁盘扫描未找到 gakumas.exe，请点击「自动搜索」重试或「浏览…」手动选择。")
        else:
            self.status_var.set("未自动找到游戏目录，请手动选择")
            self.log("自动搜索未找到 gakumas.exe。")
            messagebox.showinfo(
                "未自动找到游戏目录",
                "已检查运行中的游戏进程、DMM 配置与本地磁盘常见层级，但仍未找到 gakumas.exe。\n\n"
                "请点击右侧「浏览…」手动选择包含 gakumas.exe 的文件夹。",
            )

    def _validated_game_dir(self) -> Path | None:
        raw_dir = self.game_dir_var.get().strip()
        gdir = Path(raw_dir) if raw_dir else None
        if gdir is None or not (gdir / "gakumas.exe").is_file():
            messagebox.showerror("目录无效", "请选择包含 gakumas.exe 的游戏目录。")
            return None
        save_game_dir(gdir)
        return gdir

    def _manual_ready(self) -> None:
        if not self.pipe_ready:
            messagebox.showerror("管道未就绪", "命名管道被占用，请关闭其他正在运行的导出器后重启本软件。")
            return
        gdir = self._validated_game_dir()
        if gdir is None:
            return
        api_raw = self.short_base_var.get().strip()
        if api_raw:
            save_api_url(api_raw)
        self._last_uploaded_fp = None
        if list_gakumas_pids():
            self.status_var.set("游戏已在运行，正在等待主界面数据…")
            self.log("手动就绪：检测到游戏已在运行（跳过文件替换），若已就位请直接进入游戏主页等待抓取。")
            return
        try:
            notes = plant_session_files(gdir)
        except Exception as exc:
            self.log(f"手动就绪失败：{exc}")
            messagebox.showerror("手动就绪失败", f"{exc}\n\n若游戏正在运行，请先退出游戏后再试。")
            return
        self.planted_game_dir = gdir
        register_tracked_game_dir(gdir)
        self.status_var.set("代理组件已就位，请从 DMM 启动游戏进入主页")
        self.log("手动就绪完成：" + "，".join(notes))

    def _start_export(self) -> None:
        if not self.pipe_ready:
            messagebox.showerror("管道未就绪", "命名管道被占用，请关闭其他正在运行的导出器后重启本软件。")
            return
        gdir = self._validated_game_dir()
        if gdir is None:
            return
        api_raw = self.short_base_var.get().strip()
        if api_raw:
            save_api_url(api_raw)
        self._last_uploaded_fp = None
        self.btn_start.configure(state="disabled")
        self.btn_manual.configure(state="disabled")
        self.status_var.set("正在部署组件并启动游戏…")
        threading.Thread(target=self._worker_export, args=(gdir,), daemon=True).start()

    def _worker_export(self, game_dir: Path) -> None:
        try:
            killed = kill_game()
            if killed:
                self.log(f"已结束 {killed} 个运行中的游戏进程。")
            notes = plant_session_files(game_dir)
            self.planted_game_dir = game_dir
            register_tracked_game_dir(game_dir)
            self.log("临时组件就位：" + ("，".join(notes) if notes else "已使用当前会话文件"))
            launch_game(game_dir)
            self.after(0, lambda: self.status_var.set("游戏已启动，等待登录进主页自动抓取…"))
            self.log("已请求 DMM 启动游戏，常驻管道正在等待游戏进入主页推送数据…")
        except Exception as exc:
            self.log(f"错误：{exc}")
            self.after(0, lambda: self.status_var.set("启动失败（可点「手动就绪」后从 DMM 启动）"))
            self.after(0, lambda e=str(exc): messagebox.showerror("启动失败", e))
        finally:
            self.after(0, lambda: self.btn_start.configure(state="normal"))
            self.after(0, lambda: self.btn_manual.configure(state="normal"))

    def _on_payload(self, payload: dict) -> None:
        support_list = payload.get("support")
        idol_list = payload.get("idol")
        if not isinstance(support_list, list) or not isinstance(idol_list, list):
            self.log("收到管道消息但缺少有效的 support / idol 列表，继续等待…")
            return
        if not support_list and not idol_list:
            self.status_var.set("数据尚未加载完成，请进入游戏主页…")
            self.log("收到空持有列表（游戏尚未登录进主页），常驻管道将继续等待下一条推送…")
            return

        self.last_payload = payload
        sup_b64, sup_cnt = make_support_code(support_list)
        cid_b64, cid_cnt = make_cidol_code(idol_list)

        self.support_code = sup_b64
        self.cidol_code = cid_b64
        self.btn_short.configure(state="normal" if (sup_b64 or cid_b64) and not self.short_busy else "disabled")

        self.sup_info_var.set(f"支援卡代码（共 {sup_cnt} 张非 R 卡 · 标准 0~4 破）")
        self.cid_info_var.set(f"P 偶像代码（共 {cid_cnt} 张）")

        self.sup_text.delete("1.0", "end")
        self.sup_text.insert("1.0", sup_b64)
        self.cid_text.delete("1.0", "end")
        self.cid_text.insert("1.0", cid_b64)

        self.status_var.set(f"抓取完成：S 卡 {sup_cnt} 张 / P 卡 {cid_cnt} 张")
        self.log(f"抓取成功：原始 support={len(support_list)}, idol={len(idol_list)}；有效 S={sup_cnt}, P={cid_cnt}")

        # 若已填写合法的 Bot 短码服务地址，自动上传生成 9 位短码并复制到剪贴板
        raw_api = self.short_base_var.get().strip()
        if raw_api and (sup_b64 or cid_b64):
            try:
                endpoint = short_code_endpoint(raw_api)
            except ValueError:
                self.log("提示：Bot 短码服务地址格式无效，已跳过自动上传（仅生成本地长码）。")
            else:
                fp = (endpoint, sup_b64, cid_b64)
                if fp != self._last_uploaded_fp and not self.short_busy:
                    self._start_short_upload(endpoint, (sup_b64, cid_b64), auto=True)

    def _start_short_upload(self, endpoint: str, snapshot: tuple[str, str], *, auto: bool) -> None:
        save_api_url(self.short_base_var.get().strip())
        self.short_busy = True
        self.btn_short.configure(state="disabled")
        self.short_command_var.set("上传中…")
        self.status_var.set("正在自动生成 9 位短码…" if auto else "正在生成短码…")

        def upload() -> None:
            try:
                code = request_short_code(endpoint, *snapshot)
            except ValueError as exc:
                self.after(0, self._finish_short_code, endpoint, snapshot, "", str(exc), auto)
            except Exception as exc:
                self.after(0, self._finish_short_code, endpoint, snapshot, "", f"生成短码时发生异常：{exc}", auto)
            else:
                self.after(0, self._finish_short_code, endpoint, snapshot, code, "", auto)

        threading.Thread(target=upload, daemon=True).start()

    def _generate_short_code(self) -> None:
        if self.short_busy:
            return
        try:
            endpoint = short_code_endpoint(self.short_base_var.get())
        except ValueError as exc:
            messagebox.showerror("短码服务地址无效", str(exc))
            return
        snapshot = (self.support_code, self.cidol_code)
        if not all(snapshot) and not messagebox.askyesno(
            "生成单分区短码",
            "这个短码仅包含一种卡片。Bot 绑定短码时会清空缺少的另一种卡片记录。是否继续？",
        ):
            return
        self._start_short_upload(endpoint, snapshot, auto=False)

    def _finish_short_code(
        self,
        endpoint: str,
        snapshot: tuple[str, str],
        code: str,
        error: str,
        auto: bool,
    ) -> None:
        self.short_busy = False
        current = (self.support_code, self.cidol_code)
        self.btn_short.configure(state="normal" if any(current) else "disabled")
        if current != snapshot:
            return
        if error:
            self.short_command_var.set("")
            self.status_var.set("生成短码失败（可直接使用下方长码）")
            self.log(f"生成短码失败：{error}")
            if not auto:
                messagebox.showerror("生成短码失败", error)
            return
        self.short_code = code
        self._last_uploaded_fp = (endpoint, snapshot[0], snapshot[1])
        cmd = f"绑定 {code}"
        self.short_command_var.set(cmd)
        self.clipboard_clear()
        self.clipboard_append(cmd)
        self.status_var.set(f"短码 {code} 已生成并自动复制！")
        self.log(f"短码生成成功：{cmd}（已复制到剪贴板，发给 QQ 机器人或在网页导入即可）")

    def _copy_short_cmd(self) -> None:
        command = self.short_command_var.get().strip()
        if command and not command.startswith("上传中"):
            self.clipboard_clear()
            self.clipboard_append(command)
            self.status_var.set("已复制短码绑定指令")

    def _copy_raw(self, kind: str) -> None:
        val = self.support_code if kind == "support" else self.cidol_code
        if not val:
            messagebox.showinfo("提示", "还没有导出代码。")
            return
        self.clipboard_clear()
        self.clipboard_append(val)
        self.status_var.set("已复制纯代码到剪贴板")

    def _copy_cmd(self, kind: str) -> None:
        val = self.support_code if kind == "support" else self.cidol_code
        if not val:
            messagebox.showinfo("提示", "还没有导出代码。")
            return
        self.clipboard_clear()
        self.clipboard_append(f"绑定 {val}")
        self.status_var.set("已复制「绑定 ...」指令，可直接粘贴发给 QQ 机器人")

    def _save_json(self) -> None:
        if not self.last_payload:
            messagebox.showinfo("提示", "还没有抓取到数据。")
            return
        dst = filedialog.asksaveasfilename(
            title="保存原始抓取 JSON",
            defaultextension=".json",
            initialfile="gkms-box.json",
            filetypes=[("JSON 文件", "*.json")],
        )
        if dst:
            try:
                Path(dst).write_text(json.dumps(self.last_payload, ensure_ascii=False, indent=2), encoding="utf-8")
            except OSError as exc:
                self.log(f"保存 JSON 失败：{exc}")
                messagebox.showerror("保存失败", f"无法写入文件：{exc}")
                return
            self.log(f"已保存 JSON 到：{dst}")

    def _collect_restore_dirs(self) -> list[Path]:
        raw_entry = self.game_dir_var.get().strip()
        entry_dir = Path(raw_entry) if raw_entry else None
        return collect_all_pending_dirs(self.planted_game_dir, entry_dir)

    def _restore_only(self) -> None:
        if self._closing:
            return
        targets = self._collect_restore_dirs()
        if not targets:
            self.status_var.set("当前无需还原（游戏目录已是原状）")
            self.log("当前没有未还原的临时会话文件。")
            return
        self.btn_start.configure(state="disabled")
        self.btn_manual.configure(state="disabled")
        self.status_var.set("正在强制关闭游戏并还原原文件…")

        def worker() -> None:
            all_errors: list[str] = []
            for gdir in targets:
                ok, errs = force_close_and_restore(gdir, on_log=self.log)
                if not ok:
                    all_errors.extend(errs)
            self.after(0, self._finish_manual_restore, all_errors)

        threading.Thread(target=worker, daemon=True).start()

    def _finish_manual_restore(self, all_errors: list[str]) -> None:
        if not self.winfo_exists():
            return
        self.btn_start.configure(state="normal" if self.pipe_ready else "disabled")
        self.btn_manual.configure(state="normal" if self.pipe_ready else "disabled")
        if all_errors:
            self.status_var.set("部分文件还原失败（请看弹窗提示）")
            messagebox.showwarning("还原未完全完成", "\n".join(all_errors))
        else:
            self.planted_game_dir = None
            self.status_var.set("已强制还原游戏目录原文件")

    def _on_close(self) -> None:
        if self._closing:
            return
        targets = self._collect_restore_dirs()
        if not targets:
            self.stop_event.set()
            self.destroy()
            return
        self._closing = True
        self.btn_start.configure(state="disabled")
        self.btn_manual.configure(state="disabled")
        self._run_mandatory_close_restore(targets)

    def _run_mandatory_close_restore(self, targets: list[Path]) -> None:
        self.status_var.set("正在强制关闭游戏并还原原游戏文件，还原完成前不会退出…")
        self.log("退出前强制校验：开始关闭游戏并还原全部原游戏文件…")

        def worker() -> None:
            remaining: list[Path] = []
            all_errors: list[str] = []
            for gdir in targets:
                ok, errs = force_close_and_restore(gdir, on_log=self.log)
                if not ok:
                    remaining.append(gdir)
                    all_errors.extend(errs)
            self.after(0, self._finish_mandatory_close_restore, remaining, all_errors)

        threading.Thread(target=worker, daemon=True).start()

    def _finish_mandatory_close_restore(self, remaining: list[Path], all_errors: list[str]) -> None:
        if not self.winfo_exists():
            return
        if not remaining:
            self.planted_game_dir = None
            self.stop_event.set()
            self.destroy()
            return

        detail = "\n".join(all_errors) if all_errors else "仍有临时文件被占用无法还原。"
        retry = messagebox.askretrycancel(
            "必须还原游戏原文件后才能退出",
            f"关闭前强制还原游戏目录原文件尚未完成：\n{detail}\n\n"
            "为确保游戏目录绝不残留临时 DLL，软件不会跳过还原直接退出。\n"
            "请先关闭可能占用文件的程序后点「重试」；点「取消」返回软件界面。",
        )
        if retry:
            self._run_mandatory_close_restore(remaining)
            return
        self._closing = False
        self.btn_start.configure(state="normal" if self.pipe_ready else "disabled")
        self.btn_manual.configure(state="normal" if self.pipe_ready else "disabled")
        self.status_var.set("还原未完成，已阻止退出（请重试还原）")


def run_selftest() -> int:
    sup_sample = [
        {"supportCardId": "s_card-3-0100", "levelLimitRank": "SupportCardLevelLimitRank_1"},
        {"supportCardId": "s_card-1-0000", "levelLimitRank": "SupportCardLevelLimitRank_4"},
        {"supportCardId": "s_card-2-0071", "levelLimitRank": "SupportCardLevelLimitRank_2"},
        {"supportCardId": "s_card-3-0001"},
    ]
    sup_b64, sup_cnt = make_support_code(sup_sample)
    sup_raw = base64.b64decode(sup_b64).decode("ascii")
    assert sup_cnt == 3
    assert sup_raw == "3-100-1,3-1-0,2-71-2", f"unexpected support raw: {sup_raw}"

    idol_sample = [
        {"idolCardId": "i_card-amao-3-002", "levelLimitRank": "IdolCardLevelLimitRank_5", "potentialRank": "IdolCardPotentialRank_1"},
        {"idolCardId": "i_card-hski-1-000", "potentialRank": "IdolCardPotentialRank_3"},
    ]
    cid_b64, cid_cnt = make_cidol_code(idol_sample)
    cid_raw = base64.b64decode(cid_b64).decode("ascii")
    assert cid_cnt == 2
    assert cid_raw == "amao-3-002,hski-1-000", f"unexpected cidol raw: {cid_raw}"
    print("selftest ok:", sup_raw, "|", cid_raw)
    return 0


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if "--selftest" in args:
        return run_selftest()
    if "--no-uac" not in args:
        try:
            if not ensure_admin(args):
                return 0
        except RuntimeError as exc:
            root = tk.Tk()
            root.withdraw()
            messagebox.showerror("权限不足", str(exc))
            root.destroy()
            return 1
    scale = enable_dpi_awareness()
    app = ExporterApp(scale=scale)
    app.withdraw()
    dlg = DisclaimerDialog(app, scale=scale)
    app.wait_window(dlg)
    if not dlg.accepted:
        for gdir in app._collect_restore_dirs():
            force_close_and_restore(gdir)
        app.stop_event.set()
        app.destroy()
        return 0
    app.deiconify()
    app.lift()
    app.focus_force()
    app.mainloop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
