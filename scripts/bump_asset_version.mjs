#!/usr/bin/env node
/**
 * 统一升级 web/public 静态资源版本号，并刷新 scripts/asset-version.lock.json。
 *
 * 用法：
 *   node scripts/bump_asset_version.mjs [新版本，如 20261203-v10]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'web', 'public');
const I18N_PATH = path.join(PUBLIC_DIR, 'arena', 'arena-i18n.js');
const LOCK_PATH = path.join(ROOT, 'scripts', 'asset-version.lock.json');

const VER_RE = /^\d{8}-v(\d+)$/;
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

function formatLocalYmd(date) {
  const y = String(date.getFullYear());
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function readCurrentVersion() {
  const src = fs.readFileSync(I18N_PATH, 'utf8');
  const m = src.match(/export const ASSET_VER = ['"]([^'"]+)['"]/);
  if (!m || !VER_RE.test(m[1])) {
    throw new Error(`无法从 ${I18N_PATH} 解析合法的 ASSET_VER（需匹配 YYYYMMDD-vN）`);
  }
  return m[1];
}

function main() {
  const curVer = readCurrentVersion();
  const curNum = Number(curVer.match(VER_RE)[1]);
  const argVer = process.argv[2] ? String(process.argv[2]).trim() : '';
  const nextVer = argVer || `${formatLocalYmd(new Date())}-v${curNum + 1}`;
  if (!VER_RE.test(nextVer)) {
    console.error(`版本号格式错误: ${nextVer}（应为 YYYYMMDD-vN）`);
    process.exit(1);
  }

  const rewriteTargets = walkPublicFiles(PUBLIC_DIR, new Set(['.html', '.js', '.css']));
  let changedFiles = 0;

  for (const filePath of rewriteTargets) {
    const orig = fs.readFileSync(filePath, 'utf8');
    let next = orig.replace(/\?v=\d{8}-v\d+/g, `?v=${nextVer}`);
    if (path.resolve(filePath) === path.resolve(I18N_PATH)) {
      next = next.replace(
        /(export const ASSET_VER = ['"])\d{8}-v\d+(['"])/,
        `$1${nextVer}$2`
      );
    }
    if (next !== orig) {
      fs.writeFileSync(filePath, next, 'utf8');
      changedFiles += 1;
    }
  }

  const hashTargets = walkPublicFiles(PUBLIC_DIR, new Set(['.js', '.css']));
  const pairs = hashTargets.map((filePath) => {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    const normalized = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
    const digest = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
    return [rel, digest];
  });
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const lockObj = {
    version: nextVer,
    files: Object.fromEntries(pairs),
  };
  fs.writeFileSync(LOCK_PATH, `${JSON.stringify(lockObj, null, 2)}\n`, 'utf8');

  console.log(`已升级版本: ${curVer} -> ${nextVer}，改动 ${changedFiles} 个文件，已锁定 ${pairs.length} 个 JS/CSS 文件。`);
}

main();
