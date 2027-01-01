#!/usr/bin/env python3
"""
离线提取全部支援卡的多视角轻量图像指纹，生成前端本地识别专用的
web/public/data/support-fingerprints.json。
"""

import base64
import json
import math
import os
import uuid
from pathlib import Path
from PIL import Image

FEAT_W = 14
FEAT_H = 9
QUANT_SCALE = 4.5

# 覆盖标准构图与游戏列表缩略图可能出现的轻度放大/微偏移视角
CROPS = [
    [0.05, 0.06, 0.95, 0.62],  # standard 1:1
    [0.08, 0.02, 0.92, 0.56],  # shifted up
    [0.10, 0.12, 0.90, 0.68],  # zoomed center
    [0.02, 0.08, 0.82, 0.62],  # zoomed left
    [0.18, 0.08, 0.98, 0.62],  # zoomed right
    [0.14, 0.04, 0.86, 0.52],  # tighter zoom upper
    [0.14, 0.18, 0.86, 0.66],  # tighter zoom lower
]


def to_rgb_on_white(im: Image.Image) -> Image.Image:
    """在 BILINEAR 缩略采样前将 RGBA/透明图片合成至白底并转为 RGB，避免透明黑底污染边缘插值。"""
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    if im.mode != "RGB":
        return im.convert("RGB")
    return im


def extract_quantized_vector(im_crop: Image.Image) -> list[int]:
    rgb_crop = to_rgb_on_white(im_crop)
    small = rgb_crop.resize((FEAT_W, FEAT_H), Image.Resampling.BILINEAR)
    px = list(small.get_flattened_data()) if hasattr(small, "get_flattened_data") else list(small.getdata())
    vec: list[float] = []
    for r, g, b in px:
        vec.extend((r / 255.0, g / 255.0, b / 255.0))
    mean = sum(vec) / len(vec)
    centered = [v - mean for v in vec]
    norm = math.sqrt(sum(v * v for v in centered)) or 1.0
    return [
        max(-127, min(127, int(round((v / norm) * 127.0 * QUANT_SCALE))))
        for v in centered
    ]


def build_fingerprints(public_dir: Path, out_path: Path | None = None) -> dict:
    support_json_path = public_dir / "data" / "support.json"
    target_out = out_path if out_path is not None else (public_dir / "data" / "support-fingerprints.json")

    with support_json_path.open("r", encoding="utf-8") as f:
        catalog = json.load(f)

    keys: list[str] = []
    attrs: list[str] = []
    raw_int8 = bytearray()
    missing: list[str] = []

    for card in catalog:
        img_path = public_dir / "assets" / "cards" / f"s_card-{card['rarity']}-{card['number']}.webp"
        if not img_path.is_file():
            missing.append(str(card.get("key") or f"{card.get('rarity')}-{card.get('number')}"))
            continue
        keys.append(card["key"])
        attrs.append(card["attr"])
        with Image.open(img_path) as im:
            rgb_im = to_rgb_on_white(im)
            w, h = rgb_im.size
            for x1, y1, x2, y2 in CROPS:
                crop = rgb_im.crop((int(w * x1), int(h * y1), int(w * x2), int(h * y2)))
                qvec = extract_quantized_vector(crop)
                for q in qvec:
                    raw_int8.append(q & 0xFF)

    if missing:
        preview = ", ".join(missing[:12]) + (f" ... (+{len(missing) - 12} more)" if len(missing) > 12 else "")
        raise FileNotFoundError(
            f"构建支援卡指纹库失败：缺少 {len(missing)}/{len(catalog)} 张支援卡卡面文件 ({preview})，已中止写入以保护现有指纹库。"
        )

    payload = {
        "version": 1,
        "featW": FEAT_W,
        "featH": FEAT_H,
        "variantsPerCard": len(CROPS),
        "crops": CROPS,
        "keys": keys,
        "attrs": attrs,
        "dataB64": base64.b64encode(bytes(raw_int8)).decode("ascii"),
    }

    target_out.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_out.with_name(f".{target_out.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        with tmp_path.open("w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp_path, target_out)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass

    return {
        "out_path": target_out,
        "card_count": len(keys),
        "catalog_count": len(catalog),
        "raw_bytes": len(raw_int8),
        "json_bytes": target_out.stat().st_size,
    }


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    public_dir = repo_root / "web" / "public"
    out_path = public_dir / "data" / "support-fingerprints.json"
    info = build_fingerprints(public_dir, out_path=out_path)
    print(
        f"Generated {info['out_path'].relative_to(repo_root)}: "
        f"{info['card_count']}/{info['catalog_count']} cards, {info['raw_bytes']} raw bytes, "
        f"{info['json_bytes']} json bytes"
    )


if __name__ == "__main__":
    main()
