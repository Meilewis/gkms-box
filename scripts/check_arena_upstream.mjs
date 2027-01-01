import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const remote = 'https://github.com/gakumas-tools/gakumas-tools.git';
const relevantPaths = [
  'packages/gakumas-data',
  'packages/gakumas-engine',
  'packages/gakumas-loadout',
  'gakumas-tools/simulator',
  'gakumas-tools/utils',
  'gakumas-tools/components/SimulatorStats',
];
const { revision } = JSON.parse(readFileSync(new URL('../web/public/arena/meta.json', import.meta.url), 'utf8'));
if (typeof revision !== 'string' || !/^[a-f0-9]{7,40}$/.test(revision)) throw new Error('竞技场发布版本不合法');
if (!process.argv[2]) throw new Error('缺少候选更新的输出目录');

const output = resolve(process.argv[2]);
const work = mkdtempSync(join(tmpdir(), 'gkms-arena-upstream-'));
const checkout = join(work, 'upstream');
const gitConfig = process.platform === 'win32' ? ['-c', 'http.sslBackend=openssl'] : [];
const git = (...args) => execFileSync('git', [...gitConfig, ...args], {
  encoding: 'utf8',
  timeout: 180_000,
  maxBuffer: 4 * 1024 * 1024,
}).trim();

try {
  git('clone', '--filter=blob:none', '--no-checkout', '--single-branch', '--branch', 'master', '--no-tags', remote, checkout);
  const from = git('-C', checkout, 'rev-parse', '--verify', revision + '^{commit}');
  const to = git('-C', checkout, 'rev-parse', '--verify', 'HEAD^{commit}');
  const changedFiles = git('-C', checkout, 'diff', '--name-only', '--no-renames', from, to, '--', ...relevantPaths);
  const changed = changedFiles.length > 0;
  const message = changed
    ? '发现竞技场相关变更，已保存候选数据，等待核对中文场地说明与模拟结果。'
    : '没有竞技场相关变更。';
  const lines = ['## 竞技场上游同步', '', '已发布版本 ' + from, '上游版本 ' + to, '', message];
  if (changed) {
    mkdirSync(output, { recursive: true });
    git('-C', checkout, 'archive', '--format=tar.gz', '--output', join(output, 'upstream-source.tar.gz'),
      to, 'LICENSE', ...relevantPaths);
    writeFileSync(join(output, 'changed-files.txt'), changedFiles + '\n');
    writeFileSync(join(output, 'upstream-commit.txt'), to + '\n');
    lines.push('', '变更文件详见候选包内的 changed-files.txt。');
  }
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'changed=' + changed + '\ncommit=' + to + '\n');
} finally {
  rmSync(work, { recursive: true, force: true });
}
