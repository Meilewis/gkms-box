import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'web', 'public');
const I18N_PATH = path.join(PUBLIC_DIR, 'arena', 'arena-i18n.js');
const LOCK_PATH = path.join(ROOT, 'scripts', 'asset-version.lock.json');
const BUILD_SCRIPT_PATH = path.join(ROOT, 'scripts', 'build_arena_bundle.mjs');

const EXCLUDED_DIRS = new Set(['data', 'assets']);

function walkPublicFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const relTop = path.relative(PUBLIC_DIR, full).split(path.sep)[0];
      if (EXCLUDED_DIRS.has(relTop)) continue;
      walkPublicFiles(full, exts, out);
    } else if (entry.isFile()) {
      if (exts.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  return out;
}

function getAssetVer() {
  const src = fs.readFileSync(I18N_PATH, 'utf8');
  const m = src.match(/export const ASSET_VER = ['"](\d{8}-v\d+)['"]/);
  assert.ok(m, 'arena-i18n.js 中必须存在合法格式的 ASSET_VER');
  return m[1];
}

test('web/public 下所有静态资源版本号引用必须与 ASSET_VER 一致', () => {
  const assetVer = getAssetVer();
  const files = walkPublicFiles(PUBLIC_DIR, new Set(['.html', '.js', '.css']));
  const mismatch = [];
  for (const filePath of files) {
    const text = fs.readFileSync(filePath, 'utf8');
    for (const match of text.matchAll(/\?v=(\d{8}-v\d+)/g)) {
      if (match[1] !== assetVer) {
        mismatch.push(`${path.relative(ROOT, filePath)}: 发现 ?v=${match[1]}，期望 ?v=${assetVer}`);
      }
    }
  }
  assert.deepEqual(mismatch, [], `版本号未统一:\n${mismatch.join('\n')}`);
});

test('HTML 与 ES 模块中的所有本地 JS/CSS 引用必须带 ?v= 版本参数', () => {
  const htmlFiles = [
    path.join(PUBLIC_DIR, 'index.html'),
    path.join(PUBLIC_DIR, 'arena', 'index.html'),
  ];
  const missing = [];
  for (const htmlPath of htmlFiles) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    for (const m of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["'][^>]*>/gi)) {
      const ref = m[1];
      if (/^(?:https?:|data:|mailto:|#)/i.test(ref)) continue;
      const cleanRef = ref.split('#')[0];
      const basePath = cleanRef.split('?')[0];
      if (!/\.(?:js|css)$/i.test(basePath)) continue;
      if (!/\?v=\d{8}-v\d+$/.test(cleanRef)) {
        missing.push(`${path.relative(ROOT, htmlPath)} -> ${ref}`);
      }
    }
  }

  const jsFiles = walkPublicFiles(PUBLIC_DIR, new Set(['.js']));
  for (const jsPath of jsFiles) {
    if (path.basename(jsPath) === 'core.bundle.js') continue;
    const text = fs.readFileSync(jsPath, 'utf8');
    for (const m of text.matchAll(/\b(?:from|import)\s+(['"])(\.\.?\/[^'"]+)\1/g)) {
      const spec = m[2];
      if (!/\?v=\d{8}-v\d+$/.test(spec)) {
        missing.push(`${path.relative(ROOT, jsPath)} -> ${spec}`);
      }
    }
    for (const m of text.matchAll(/\bimport\s*\(\s*(['"])(\.\.?\/[^'"]+)\1\s*\)/g)) {
      const spec = m[2];
      if (!/\?v=\d{8}-v\d+$/.test(spec)) {
        missing.push(`${path.relative(ROOT, jsPath)} -> import(${spec})`);
      }
    }
  }

  assert.deepEqual(missing, [], `存在未带 ?v= 的本地静态资源引用:\n${missing.join('\n')}`);
});

test('JS/CSS 改动防呆：asset-version.lock.json 哈希校验必须通过', () => {
  const assetVer = getAssetVer();
  assert.ok(fs.existsSync(LOCK_PATH), '缺少 scripts/asset-version.lock.json，请运行 node scripts/bump_asset_version.mjs');
  const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  assert.equal(
    lock.version,
    assetVer,
    'asset-version.lock.json 中的 version 与 ASSET_VER 不一致，请运行 node scripts/bump_asset_version.mjs'
  );

  const hashTargets = walkPublicFiles(PUBLIC_DIR, new Set(['.js', '.css']));
  const currentMap = {};
  for (const filePath of hashTargets) {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    const normalized = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
    currentMap[rel] = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
  }

  const lockKeys = Object.keys(lock.files || {}).sort();
  const currKeys = Object.keys(currentMap).sort();
  assert.deepEqual(
    currKeys,
    lockKeys,
    '静态资源文件列表已变化，请运行 node scripts/bump_asset_version.mjs'
  );

  const dirty = [];
  for (const key of currKeys) {
    if (currentMap[key] !== lock.files[key]) {
      dirty.push(key);
    }
  }
  assert.deepEqual(
    dirty,
    [],
    `静态资源内容已变更但版本号未升级，请运行 node scripts/bump_asset_version.mjs:\n${dirty.join('\n')}`
  );
});

test('scripts/build_arena_bundle.mjs 不得硬编码静态资源版本号', () => {
  const src = fs.readFileSync(BUILD_SCRIPT_PATH, 'utf8');
  assert.equal(
    /\?v=\d{8}-v\d+/.test(src),
    false,
    'build_arena_bundle.mjs 中不应硬编码 ?v=YYYYMMDD-vN'
  );
});
