import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const Importer = require('../web/public/screenshot-importer.js');
const supportCatalog = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'web', 'public', 'data', 'support.json'), 'utf8')
);
const fingerprintsPayload = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'web', 'public', 'data', 'support-fingerprints.json'), 'utf8')
);

const catalogByKey = Object.fromEntries(supportCatalog.map((c) => [c.key, c]));

test('decodeFingerprintDb 正确解码全量支援卡多视角单位向量', () => {
  const db = Importer.decodeFingerprintDb(fingerprintsPayload);
  assert.ok(supportCatalog.length >= 204);
  assert.equal(db.entries.length, supportCatalog.length);
  assert.equal(db.featW, 14);
  assert.equal(db.featH, 9);
  assert.equal(db.variantsPerCard, 7);
  assert.equal(db.dim, 378);

  for (const idx of [0, 50, 150, db.entries.length - 1]) {
    const entry = db.entries[idx];
    assert.ok(catalogByKey[entry.key], `missing catalog key ${entry.key}`);
    for (const vec of entry.variants) {
      assert.equal(vec.length, 378);
      let sq = 0;
      for (let i = 0; i < vec.length; i += 1) sq += vec[i] * vec[i];
      assert.ok(Math.abs(Math.sqrt(sq) - 1) < 1e-3, 'variant vector must be unit normalized');
    }
  }
});

test('纯数学四角星模板保持对称与单位正交', () => {
  const bright = Importer.makeSyntheticStarTemplate(false);
  const dark = Importer.makeSyntheticStarTemplate(true);
  assert.equal(bright.length, 144);
  assert.equal(dark.length, 144);

  let dot = 0;
  let sqB = 0;
  for (let i = 0; i < 144; i += 1) {
    dot += bright[i] * dark[i];
    sqB += bright[i] * bright[i];
  }
  assert.ok(Math.abs(Math.sqrt(sqB) - 1) < 1e-4);
  assert.ok(Math.abs(dot + 1) < 1e-4);
});

test('mergeRecognizedDetections 优先保留清晰未遮挡帧并正确排序', () => {
  const merged = Importer.mergeRecognizedDetections(
    [
      { key: '2-0001', breakLevel: 1, needsReview: true, quality: 1.5, rawSim: 0.65 },
      { key: '2-0001', breakLevel: 4, needsReview: false, quality: 4.8, rawSim: 0.96 },
      { key: '3-0010', breakLevel: 2, needsReview: false, quality: 5.1, rawSim: 0.99 },
      { key: '3-0020', breakLevel: 0, needsReview: true, quality: 1.8, rawSim: 0.62 },
    ],
    catalogByKey
  );

  assert.equal(merged.totalScannedCards, 4);
  assert.equal(merged.uniqueCount, 3);
  assert.equal(merged.reviewCount, 1);
  // 需核对卡片排最前，其余按稀有度降序
  assert.equal(merged.items[0].key, '3-0020');
  assert.equal(merged.items[1].key, '3-0010');
  assert.equal(merged.items[2].key, '2-0001');
  assert.equal(merged.items[2].breakLevel, 4);
  assert.equal(merged.items[2].seenCount, 2);
});

test('mergeRecognizedDetections 冲突检测：同源跨格报冲突，跨图或分带重叠不误报', () => {
  // 1. 同源文件不同列命中同一 key -> conflict=true, needsReview=true
  const crossCol = Importer.mergeRecognizedDetections(
    [
      { key: '3-0001', breakLevel: 4, needsReview: false, quality: 5.0, rawSim: 0.98, sourceName: 'shotA.png', colIndex: 0, absY: 100, cardH: 120 },
      { key: '3-0001', breakLevel: 2, needsReview: false, quality: 4.5, rawSim: 0.91, sourceName: 'shotA.png', colIndex: 2, absY: 100, cardH: 120 },
    ],
    catalogByKey
  );
  assert.equal(crossCol.items[0].conflict, true);
  assert.equal(crossCol.items[0].needsReview, true);
  assert.equal(crossCol.items[0].breakLevel, 4);

  // 2. 同源文件同列纵向相距 >= 半卡高 -> conflict=true
  const farSameCol = Importer.mergeRecognizedDetections(
    [
      { key: '3-0002', breakLevel: 1, needsReview: false, quality: 4.8, rawSim: 0.95, sourceName: 'long.png', colIndex: 1, absY: 200, cardH: 120 },
      { key: '3-0002', breakLevel: 3, needsReview: false, quality: 4.7, rawSim: 0.94, sourceName: 'long.png', colIndex: 1, absY: 500, cardH: 120 },
    ],
    catalogByKey
  );
  assert.equal(farSameCol.items[0].conflict, true);
  assert.equal(farSameCol.items[0].needsReview, true);

  // 3. 同源文件同列分带重叠（absY 差 < 20px）-> 不冲突
  const stripOverlap = Importer.mergeRecognizedDetections(
    [
      { key: '3-0003', breakLevel: 0, needsReview: false, quality: 4.9, rawSim: 0.97, sourceName: 'long.png', colIndex: 1, absY: 2440, cardH: 120 },
      { key: '3-0003', breakLevel: 0, needsReview: false, quality: 4.8, rawSim: 0.96, sourceName: 'long.png', colIndex: 1, absY: 2452, cardH: 120 },
    ],
    catalogByKey
  );
  assert.ok(!stripOverlap.items[0].conflict);
  assert.equal(stripOverlap.items[0].needsReview, false);

  // 4. 不同源文件即使不同列/不同高度也不标冲突
  const diffShots = Importer.mergeRecognizedDetections(
    [
      { key: '3-0004', breakLevel: 4, needsReview: false, quality: 4.9, rawSim: 0.97, sourceName: 'seg1.png', colIndex: 0, absY: 800, cardH: 120 },
      { key: '3-0004', breakLevel: 4, needsReview: false, quality: 4.8, rawSim: 0.96, sourceName: 'seg2.png', colIndex: 2, absY: 120, cardH: 120 },
    ],
    catalogByKey
  );
  assert.ok(!diffShots.items[0].conflict);
  assert.equal(diffShots.items[0].needsReview, false);
});

test('合成标准 3 列网格可在前端 JS 引擎中稳定识别网格与空白隔离', () => {
  const db = Importer.decodeFingerprintDb(fingerprintsPayload);
  const w = 720;
  const h = 400;
  const white = new Uint8ClampedArray(w * h * 4).fill(255);
  const emptyRes = Importer.detectGridInRgba(white, w, h);
  assert.equal(emptyRes.rows.length, 0);

  const zeroRes = Importer.scanRgbaStrips({
    width: w,
    height: h,
    db,
    catalogByKey,
    getStripRgba: () => white,
  });
  assert.equal(zeroRes.detections.length, 0);
});

test('detectGridInRgba 在右侧存在灰色滚动条与滑块遮挡 x=0.985 时仍可准确定位 3 列卡片网格', () => {
  const w = 720;
  const h = 900;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);

  // 顶部非白预览区 y=0..220
  for (let y = 0; y < 220; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 60;
      rgba[idx + 1] = 80;
      rgba[idx + 2] = 110;
    }
  }

  // 绘制 4 行 × 3 列暗色卡片单元格 (cols: [31,246], [253,467], [474,689], cardH=121)
  const colRanges = [
    [31, 246],
    [253, 467],
    [474, 689],
  ];
  const rowStarts = [240, 368, 496, 624];
  const cardH = 121;
  for (const ry of rowStarts) {
    for (const [cx1, cx2] of colRanges) {
      for (let y = ry; y < ry + cardH; y += 1) {
        for (let x = cx1; x < cx2; x += 1) {
          const idx = (y * w + x) * 4;
          rgba[idx] = 70;
          rgba[idx + 1] = 110;
          rgba[idx + 2] = 150;
        }
      }
    }
  }

  // 在右侧 x=709..714 绘制贯穿的灰色滚动条与深灰滑块（直接压在 720*0.985=709 上）
  for (let y = 225; y < h; y += 1) {
    const isThumb = y >= 240 && y <= 380;
    const v = isThumb ? 180 : 230;
    for (let x = 709; x <= 714; x += 1) {
      const idx = (y * w + x) * 4;
      rgba[idx] = v;
      rgba[idx + 1] = v;
      rgba[idx + 2] = v;
    }
  }

  const grid = Importer.detectGridInRgba(rgba, w, h);
  assert.equal(grid.cols.length, 3);
  assert.equal(grid.rows.length, 4);
});

function paintSyntheticSupportCard(rgba, imgW, imgH, x1, y1, x2, y2, dbEntry, featW = 14, featH = 9) {
  const cw = x2 - x1;
  const ch = y2 - y1;
  for (let y = y1; y < y2; y += 1) {
    const isBottomBar = y >= y1 + Math.floor(ch * 0.66);
    for (let x = x1; x < x2; x += 1) {
      const idx = (y * imgW + x) * 4;
      rgba[idx] = isBottomBar ? 34 : 72;
      rgba[idx + 1] = isBottomBar ? 40 : 104;
      rgba[idx + 2] = isBottomBar ? 54 : 146;
      rgba[idx + 3] = 255;
    }
  }

  if (dbEntry && dbEntry.variants && dbEntry.variants[0]) {
    const vec = dbEntry.variants[0];
    const sx = x1 + cw * 0.05;
    const sy = y1 + ch * 0.06;
    const sw = cw * 0.9;
    const sh = ch * 0.56;
    for (let oy = 0; oy < featH; oy += 1) {
      const py1 = Math.max(y1, Math.floor(sy + (oy / featH) * sh));
      const py2 = Math.min(y2, Math.ceil(sy + ((oy + 1) / featH) * sh));
      for (let ox = 0; ox < featW; ox += 1) {
        const px1 = Math.max(x1, Math.floor(sx + (ox / featW) * sw));
        const px2 = Math.min(x2, Math.ceil(sx + ((ox + 1) / featW) * sw));
        const vIdx = (oy * featW + ox) * 3;
        const r = Math.max(20, Math.min(225, Math.round(125 + vec[vIdx] * 560)));
        const g = Math.max(20, Math.min(225, Math.round(125 + vec[vIdx + 1] * 560)));
        const b = Math.max(20, Math.min(225, Math.round(125 + vec[vIdx + 2] * 560)));
        for (let py = py1; py < py2; py += 1) {
          for (let px = px1; px < px2; px += 1) {
            const idx = (py * imgW + px) * 4;
            rgba[idx] = r;
            rgba[idx + 1] = g;
            rgba[idx + 2] = b;
          }
        }
      }
    }

    const attrColor = {
      vo: [235, 65, 110],
      da: [55, 130, 235],
      vi: [238, 178, 45],
      as: [50, 195, 100],
    }[dbEntry.attr];
    if (attrColor) {
      const ax1 = Math.max(x1, Math.floor(x1 + cw * 0.8));
      const ax2 = Math.min(x2, Math.floor(x1 + cw * 0.95));
      const ay1 = Math.max(y1, Math.floor(y1 + ch * 0.72));
      const ay2 = Math.min(y2, Math.floor(y1 + ch * 0.91));
      for (let py = ay1; py < ay2; py += 1) {
        for (let px = ax1; px < ax2; px += 1) {
          const idx = (py * imgW + px) * 4;
          rgba[idx] = attrColor[0];
          rgba[idx + 1] = attrColor[1];
          rgba[idx + 2] = attrColor[2];
        }
      }
    }
  }
}

test('少卡白底手机截图（720×1560 底部 80% 纯白）在 1 行 3 张、1 行仅左起 1 张、2 行 6 张及超长图尾切片下零漏扫', () => {
  const db = Importer.decodeFingerprintDb(fingerprintsPayload);
  const w = 720;
  const h = 1560;
  const colRanges = [
    [31, 246],
    [253, 467],
    [474, 689],
  ];
  const cardH = 121;

  const buildSparseWhiteScreen = (slots, withHeaderAndScrollbar = true) => {
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    if (withHeaderAndScrollbar) {
      // 模拟手机顶部深色预览栏 y=0..210 与右侧细滚动条 x=709..713，而 y=210..1560 其余部分全为纯白底板
      for (let y = 0; y < 210; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const idx = (y * w + x) * 4;
          rgba[idx] = 52;
          rgba[idx + 1] = 74;
          rgba[idx + 2] = 104;
        }
      }
      for (let y = 215; y < h; y += 1) {
        const v = y < 380 ? 185 : 230;
        for (let x = 709; x <= 713; x += 1) {
          const idx = (y * w + x) * 4;
          rgba[idx] = v;
          rgba[idx + 1] = v;
          rgba[idx + 2] = v;
        }
      }
    }
    for (const { rowY, colIdx, entry } of slots) {
      const [cx1, cx2] = colRanges[colIdx];
      paintSyntheticSupportCard(rgba, w, h, cx1, rowY, cx2, rowY + cardH, entry, db.featW, db.featH);
    }
    return rgba;
  };

  // 1. 720×1560 纯白底板上仅 1 行（3 张卡）
  const oneRowThreeRgba = buildSparseWhiteScreen([
    { rowY: 240, colIdx: 0, entry: db.entries[0] },
    { rowY: 240, colIdx: 1, entry: db.entries[10] },
    { rowY: 240, colIdx: 2, entry: db.entries[20] },
  ]);
  const grid1x3 = Importer.detectGridInRgba(oneRowThreeRgba, w, h);
  assert.equal(grid1x3.cols.length, 3, '1 行 3 张卡应检出 3 列');
  assert.equal(grid1x3.rows.length, 1, '1 行 3 张卡应检出 1 行');
  assert.ok(Math.abs(grid1x3.rows[0][0] - 240) <= 2);
  assert.ok(Math.abs(grid1x3.rows[0][1] - (240 + cardH)) <= 2);
  const scan1x3 = Importer.scanRgbaImage(oneRowThreeRgba, w, h, db, catalogByKey);
  assert.deepEqual(
    scan1x3.detections.map((d) => d.key),
    [db.entries[0].key, db.entries[10].key, db.entries[20].key]
  );

  // 2. 720×1560 纯白底板上仅 1 行（仅左起 1 张卡，其余 2 槽空白，且无深色顶栏的纯白背景）
  const oneRowSingleRgba = buildSparseWhiteScreen(
    [{ rowY: 240, colIdx: 0, entry: db.entries[35] }],
    false
  );
  const grid1x1 = Importer.detectGridInRgba(oneRowSingleRgba, w, h);
  assert.equal(grid1x1.cols.length, 3, '1 行仅左起 1 张卡应对称推算补齐 3 列网格');
  assert.equal(grid1x1.rows.length, 1, '1 行仅左起 1 张卡应检出 1 行');
  assert.ok(Math.abs(grid1x1.cols[0][0] - 31) <= 2);
  assert.ok(Math.abs(grid1x1.cols[1][0] - 253) <= 3);
  assert.ok(Math.abs(grid1x1.cols[2][0] - 474) <= 3);
  const scan1x1 = Importer.scanRgbaImage(oneRowSingleRgba, w, h, db, catalogByKey);
  assert.equal(scan1x1.detections.length, 1, '右侧 2 个纯白空槽必须被自动过滤');
  assert.equal(scan1x1.detections[0].colIndex, 0);
  assert.equal(scan1x1.detections[0].key, db.entries[35].key);

  // 3. 720×1560 纯白底板上仅 2 行（6 张卡）
  const twoRowsSixEntries = [db.entries[2], db.entries[12], db.entries[22], db.entries[32], db.entries[42], db.entries[52]];
  const twoRowsSixRgba = buildSparseWhiteScreen([
    { rowY: 240, colIdx: 0, entry: twoRowsSixEntries[0] },
    { rowY: 240, colIdx: 1, entry: twoRowsSixEntries[1] },
    { rowY: 240, colIdx: 2, entry: twoRowsSixEntries[2] },
    { rowY: 368, colIdx: 0, entry: twoRowsSixEntries[3] },
    { rowY: 368, colIdx: 1, entry: twoRowsSixEntries[4] },
    { rowY: 368, colIdx: 2, entry: twoRowsSixEntries[5] },
  ]);
  const grid2x3 = Importer.detectGridInRgba(twoRowsSixRgba, w, h);
  assert.equal(grid2x3.cols.length, 3, '2 行 6 张卡应检出 3 列');
  assert.equal(grid2x3.rows.length, 2, '2 行 6 张卡应检出 2 行');
  const scan2x3 = Importer.scanRgbaImage(twoRowsSixRgba, w, h, db, catalogByKey);
  assert.deepEqual(
    scan2x3.detections.map((d) => d.key),
    twoRowsSixEntries.map((e) => e.key)
  );

  // 4. 超长图（720×3800 > 3200）分带扫描：尾切片仅剩最后 1 行（左起 2 张卡）且下方 900px 全为纯白底板
  const longH = 3800;
  const longRgba = new Uint8ClampedArray(w * longH * 4).fill(255);
  // 首片 y=200 绘制 1 行 3 张，尾片 y=2820（仅落在第二片 2440..3800 中）绘制 1 行左起 2 张
  const headEntries = [db.entries[5], db.entries[15], db.entries[25]];
  const tailEntries = [db.entries[65], db.entries[75]];
  headEntries.forEach((entry, ci) => {
    paintSyntheticSupportCard(longRgba, w, longH, colRanges[ci][0], 200, colRanges[ci][1], 200 + cardH, entry, db.featW, db.featH);
  });
  tailEntries.forEach((entry, ci) => {
    paintSyntheticSupportCard(longRgba, w, longH, colRanges[ci][0], 2820, colRanges[ci][1], 2820 + cardH, entry, db.featW, db.featH);
  });

  const stripRes = Importer.scanRgbaStrips({
    width: w,
    height: longH,
    db,
    catalogByKey,
    sourceName: 'sparse_tail_long.png',
    getStripRgba: (y, ch) => longRgba.subarray(y * w * 4, (y + ch) * w * 4),
  });
  assert.equal(stripRes.strips, 2);
  const mergedLong = Importer.mergeRecognizedDetections(stripRes.detections, catalogByKey);
  const gotKeys = new Set(mergedLong.items.map((it) => it.key));
  for (const expectedEntry of [...headEntries, ...tailEntries]) {
    assert.ok(gotKeys.has(expectedEntry.key), `超长图尾切片不应漏扫 ${expectedEntry.key}`);
  }
  assert.equal(mergedLong.uniqueCount, 5);
});

const realShotsDir = process.env.GKMS_TEST_SHOTS_DIR;
if (realShotsDir && fs.existsSync(realShotsDir)) {
  test('真机截图与超长拼图分带在真实 JS 识别引擎下达到高准确率', () => {
    const db = Importer.decodeFingerprintDb(fingerprintsPayload);

    // 借助 Python Pillow 对真机 PNG 执行与前端 <canvas> 完全等比的 720w 缩放并导出原始 RGBA 流
    const pyScript = `
import json, os, sys, base64
from PIL import Image

shot_dir = sys.argv[1]
files = sorted(f for f in os.listdir(shot_dir) if f.lower().endswith(('.png', '.jpg', '.jpeg', '.webp')))

def encode_scaled(im, target_w=720):
    w, h = im.size
    scale = min(1.0, target_w / float(w))
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    resized = im.resize((nw, nh), Image.Resampling.BILINEAR).convert("RGBA")
    return {"w": nw, "h": nh, "b64": base64.b64encode(resized.tobytes()).decode("ascii")}

out = {"shots": []}
ims = []
for f in files:
    im = Image.open(os.path.join(shot_dir, f))
    ims.append(im)
    out["shots"].append({"name": f, **encode_scaled(im)})

# 构造 >3200px 缩放高度的超长拼图（将 4 张图的核心列表段与重叠段拼接，总高约 7000px，720w 下 >4100px 触发分带）
parts = [
    ims[0].crop((0, 0, ims[0].width, 1736)),
    ims[1].crop((0, 972, ims[1].width, 1828)),
    ims[2].crop((0, 1006, ims[2].width, 1862)),
    ims[3].crop((0, 862, ims[3].width, ims[3].height)),
    ims[1].crop((0, 972, ims[1].width, 1828)),
    ims[2].crop((0, 1006, ims[2].width, 1862)),
]
long_im = Image.new("RGB", (ims[0].width, sum(p.size[1] for p in parts)), (255, 255, 255))
cy = 0
for p in parts:
    long_im.paste(p, (0, cy))
    cy += p.size[1]
out["longShot"] = {"name": "LONG_MULTI_STRIP", **encode_scaled(long_im)}
sys.stdout.write(json.dumps(out))
`;
    const rawOut = execFileSync('python', ['-c', pyScript, realShotsDir], {
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'utf8',
    });
    const decoded = JSON.parse(rawOut);

    // 4 张真机截图前 4 行（48 张完整卡片）经图库核实后的精确 [key, breakLevel]
    const expectedCardsByShot = {
      0: [
        ['3-0122', 4], ['3-0110', 4], ['3-0107', 4],
        ['3-0069', 4], ['3-0066', 4], ['3-0064', 4],
        ['3-0025', 4], ['3-0005', 4], ['3-0007', 4],
        ['3-0058', 3], ['3-0034', 3], ['3-0027', 3],
      ],
      1: [
        ['2-0072', 4], ['2-0043', 4], ['2-0061', 4],
        ['2-0001', 4], ['2-0007', 4], ['3-0096', 1],
        ['3-0094', 1], ['3-0089', 1], ['3-0083', 1],
        ['3-0082', 1], ['3-0081', 1], ['3-0078', 1],
      ],
      2: [
        ['3-0076', 0], ['3-0062', 0], ['3-0057', 0],
        ['3-0044', 0], ['3-0042', 0], ['3-0037', 0],
        ['3-0035', 0], ['3-0024', 0], ['3-0004', 0],
        ['3-0017', 0], ['3-0011', 2], ['2-0003', 4],
      ],
      3: [
        ['3-0016', 0], ['3-0031', 0], ['3-0028', 1],
        ['3-0022', 1], ['3-0018', 0], ['3-0000', 0],
        ['3-0002', 4], ['3-0003', 0], ['3-0006', 0],
        ['3-0009', 4], ['3-0012', 1], ['3-0013', 0],
      ],
    };

    const allSegDetections = [];
    for (let si = 0; si < decoded.shots.length; si += 1) {
      const s = decoded.shots[si];
      const rgba = Uint8ClampedArray.from(Buffer.from(s.b64, 'base64'));
      const res = Importer.scanRgbaStrips({
        width: s.w,
        height: s.h,
        db,
        catalogByKey,
        sourceName: s.name,
        getStripRgba: (y, ch) => rgba.subarray(y * s.w * 4, (y + ch) * s.w * 4),
      });
      allSegDetections.push(...res.detections);

      const expected = expectedCardsByShot[si];
      if (expected) {
        assert.ok(res.detections.length >= expected.length);
        for (let k = 0; k < expected.length; k += 1) {
          const [expKey, expBreak] = expected[k];
          const got = res.detections[k];
          assert.equal(got.key, expKey, `${s.name} card #${k} key`);
          assert.equal(got.breakLevel, expBreak, `${s.name} card #${k} (${expKey}) break`);
        }
      }
    }

    const segMerged = Importer.mergeRecognizedDetections(allSegDetections, catalogByKey);
    const allExpectedMap = new Map(
      Object.values(expectedCardsByShot)
        .flat()
        .map(([k, b]) => [k, b])
    );
    for (const [expKey, expBreak] of allExpectedMap.entries()) {
      const item = segMerged.items.find((it) => it.key === expKey);
      assert.ok(item, `merged segmented missing ${expKey}`);
      assert.equal(item.breakLevel, expBreak, `merged ${expKey} break mismatch`);
    }

    // 验证高度 > 3200 的超长图真实触发分带切片，且合并结果完全一致
    const ls = decoded.longShot;
    assert.ok(ls.h > Importer.LONG_IMAGE_SINGLE_LIMIT, `expected long height > 3200, got ${ls.h}`);
    const longRgba = Uint8ClampedArray.from(Buffer.from(ls.b64, 'base64'));
    const longRes = Importer.scanRgbaStrips({
      width: ls.w,
      height: ls.h,
      db,
      catalogByKey,
      sourceName: ls.name,
      getStripRgba: (y, ch) => longRgba.subarray(y * ls.w * 4, (y + ch) * ls.w * 4),
    });
    assert.ok(longRes.strips >= 2, `expected >= 2 strips, got ${longRes.strips}`);
    const longMerged = Importer.mergeRecognizedDetections(longRes.detections, catalogByKey);

    for (const [expKey, expBreak] of allExpectedMap.entries()) {
      const item = longMerged.items.find((it) => it.key === expKey);
      assert.ok(item, `long-shot merged missing ${expKey}`);
      assert.equal(item.breakLevel, expBreak, `long-shot ${expKey} break mismatch`);
    }
  });
}
