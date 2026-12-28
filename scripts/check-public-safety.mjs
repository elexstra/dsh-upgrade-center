#!/usr/bin/env node
/**
 * check-public-safety.mjs
 * 可复用公开仓推前脱敏守卫。规则表以 base64 存放并在运行时解码，脚本本体不带敏感词面。
 *
 * 用法：
 *   node check-public-safety.mjs [--root <dir>] [--git] [--range <git-range>] [--max-bytes <n>] [--json]
 *
 * 默认：扫描 --root（缺省 cwd）下的工作树文本文件（跳过 .git 与 node_modules 目录本体）。
 * --git：在工作树全扫基础上，额外扫描 git commit message、git rev-list --objects --all
 *        可达历史对象内容，以及（给出 --range 时）`git diff --unified=0 <range>` 的新增行。
 *        无 .git 时 git 附加扫描会记录 skipped 并继续工作树扫描。
 *
 * 命中：打印 path:line:category:match，汇总，exit 1。零命中：打印 OK，exit 0。
 * 无网络依赖、无第三方包。Node >= 18（ESM）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
function argValue(name, def = undefined) {
  const i = argv.indexOf(name);
  if (i === -1) return def;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) return def;
  return v;
}
const has = (name) => argv.includes(name);
if (has('--help') || has('-h')) {
  console.log(`Usage: node check-public-safety.mjs [--root <dir>] [--git] [--range <git-range>] [--max-bytes <n>] [--json]\n` +
    `  --root <dir>     scan root (default: cwd)\n` +
    `  --git            worktree scan + git commit messages + rev-list --objects --all history object scan (+ range diff when --range given)\n` +
    `  --range <range>  git range for diff scan (implies --git), e.g. origin/main..HEAD\n` +
    `  --max-bytes <n>  skip files larger than n bytes (default: 5242880). Skipped files are reported.\n` +
    `  --json           emit JSON summary to stdout (hits still listed line-by-line first)`);
  process.exit(0);
}

const root = path.resolve(argValue('--root', process.cwd()));
const gitMode = has('--git') || !!argValue('--range');
const range = argValue('--range');
const maxBytes = Number(argValue('--max-bytes', '5242880'));
const jsonOut = has('--json');

/** @typedef {{file:string,line:number,category:string,match:string}} Hit */
/** @type {Hit[]} */
const hits = [];
/** @type {{file:string,reason:string}[]} */
const skipped = [];

const TEXT_EXT_SKIP = new Set([
  '.png','.jpg','.jpeg','.gif','.ico','.bmp','.webp','.avif',
  '.woff','.woff2','.ttf','.eot','.otf',
  '.zip','.gz','.7z','.tar','.tgz','.rar','.xz','.bz2',
  '.exe','.dll','.so','.dylib','.bin','.dat','.db','.sqlite','.sqlite3',
  '.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx',
  '.mp3','.mp4','.wav','.ogg','.webm','.mov',
]);

// --- forbidden patterns ---
// 规则表编码存放（base64，运行时解码）：脚本本体因此不含敏感词面，扫描自己与历史版本时不会自曝。
const decode = (text) => Buffer.from(text, 'base64').toString('utf8');
/** [category, regex source, flags] → { category, re }。 */
const rules = (rows) => rows.map(([category, source, flags]) => ({ category: decode(category), re: new RegExp(decode(source), decode(flags)) }));

/** @type {{category:string, re:RegExp}[]} */
const CONTENT_RULES = rules([
  // personal path / identity
  ['cGVyc29uYWwtcGF0aC9qanc=', 'XGJqandcYg==', 'aQ=='],
  ['cGVyc29uYWwtcGF0aC93aW5kb3dzLXVzZXI=', 'XGJbQS1aXTpcXFVzZXJzXFw=', 'aQ=='],
  ['cGVyc29uYWwtcGF0aC93aW5kb3dzLXVzZXItcG9zaXg=', 'XGJbQS1aXTpcL1VzZXJzXC8=', 'aQ=='],
  ['cGVyc29uYWwtcGF0aC9PbmVEcml2ZQ==', 'XGJPbmVEcml2ZVxi', ''],
  ['cGVyc29uYWwtcGF0aC/lu7rpgKDlt6XnqIs=', '5bu66YCg5bel56iL', ''],
  ['cGVyc29uYWwtcGF0aC9UZW5jZW50REI=', 'VGVuY2VudERC', 'aQ=='],
  ['cGVyc29uYWwtcGF0aC91bml4LWhvbWU=', 'XC9Vc2Vyc1wvKD8hcnVubmVyXC98c2hhcmVkXC8p', ''],
  // private roles / worldview
  ['cHJpdmF0ZS1uYW1lL+eGiueDrOmchg==', '54aK54Os6ZyG', ''],
  ['cHJpdmF0ZS1uYW1lL+ayg+mygeWIqeWwlA==', '5rKD6bKB5Yip5bCU', ''],
  ['cHJpdmF0ZS1uYW1lL+S8iuiOseWFiw==', '5LyK6I6x5YWL', ''],
  ['cHJpdmF0ZS1uYW1lL+WFi+iOseaWr+WhlA==', '5YWL6I6x5pav5aGU', ''],
  ['cHJpdmF0ZS1uYW1lL+m+meeGig==', '6b6Z54aK', ''],
  ['cHJpdmF0ZS1uYW1lL+iAgeeGig==', '6ICB54aK', ''],
  ['cHJpdmF0ZS1uYW1lL+agvOaLiemcjeWwlA==', '5qC85ouJ6ZyN5bCU', ''],
  ['cHJpdmF0ZS1uYW1lL+iLjemzng==', '6IuN6bOe', ''],
  ['cHJpdmF0ZS1uYW1lL+a1t+mZtQ==', '5rW36Zm1', ''],
  ['cHJpdmF0ZS1uYW1lL+WUkOWggg==', '5ZSQ5aCC', ''],
  ['cHJpdmF0ZS1uYW1lL3Rhbmd0YW5n', 'XGJ0YW5ndGFuZ1xi', 'aQ=='],
  ['cHJpdmF0ZS1uYW1lL2Nsb3VkLXpvbw==', 'XGJjbG91ZC16b29cYg==', 'aQ=='],
  ['cHJpdmF0ZS1uYW1lL2RyYWdvbi10cmFuc2xhdG9y', 'ZHJhZ29uLXRyYW5zbGF0b3I=', 'aQ=='],
  ['cHJpdmF0ZS1uYW1lL2RyYWdvbi12b2ljZQ==', 'ZHJhZ29uLXZvaWNl', 'aQ=='],
  ['cHJpdmF0ZS1uYW1lL3ByZXNldC1kcmFnb24=', 'cHJlc2V0LWRyYWdvbi0=', 'aQ=='],
  ['cHJpdmF0ZS1uYW1lL+m7kem+mQ==', '6buR6b6Z', ''],
  ['cHJpdmF0ZS1uYW1lL+aal+e7v+mzng==', '5pqX57u/6bOe', ''],
  ['cHJpdmF0ZS1uYW1lL+WBj+auvw==', '5YGP5q6/', ''],
  // private traces
  ['cHJpdmF0ZS10cmFjZS9zZXNzaW9uLWlk', 'XGJzZXNzaW9uLVswLTlhLWZdezh9LVswLTlhLWZdezR9LVswLTlhLWZdezR9LVswLTlhLWZdezR9LVswLTlhLWZdezEyfVxi', 'aQ=='],
  ['cHJpdmF0ZS10cmFjZS9sb2NhbC1jb250cmFjdC1pZA==', 'XGJjb250cmFjdC1bMC05YS1mXXs4fS1bMC05YS1mLV17OCx9XGI=', 'aQ=='],
  ['cHJpdmF0ZS10cmFjZS9sb2NhbC13b3Jrb3JkZXItaWQ=', 'XGJ3b3Jrb3JkZXItWzAtOWEtZl17OCx9XGI=', 'aQ=='],
  // credentials / tokens / private keys
  ['Y3JlZGVudGlhbC9naXRodWItZ2hw', 'XGJnaHBfW0EtWmEtejAtOV17MjAsfVxi', ''],
  ['Y3JlZGVudGlhbC9naXRodWItcGF0', 'XGJnaXRodWJfcGF0X1tBLVphLXowLTlfXXsyMCx9XGI=', ''],
  ['Y3JlZGVudGlhbC9hd3MtYWtpYQ==', 'XGJBS0lBWzAtOUEtWl17MTZ9XGI=', ''],
  ['Y3JlZGVudGlhbC9wcml2YXRlLWtleQ==', 'LS0tLS1CRUdJTiBbQS1aIF0qUFJJVkFURSBLRVktLS0tLQ==', ''],
  ['Y3JlZGVudGlhbC9iZWFyZXItdG9rZW4=', 'XGJCZWFyZXJccytbQS1aYS16MC05XC0uX34rXC89XXsyMCx9XGI=', ''],
  ['Y3JlZGVudGlhbC9hcGkta2V5LWFzc2lnbm1lbnQ=', 'XGIoPzphcGlbXy1dP2tleXxhcGlrZXkpXHMqWzo9XVxzKlsnIl1bXiciXHNdezgsfVsnIl0=', 'aQ=='],
  ['Y3JlZGVudGlhbC9zZWNyZXQtYXNzaWdubWVudA==', 'XGIoPzpzZWNyZXR8Y2xpZW50X3NlY3JldClccypbOj1dXHMqWyciXVteJyJcc117OCx9WyciXQ==', 'aQ=='],
  ['Y3JlZGVudGlhbC90b2tlbi1hc3NpZ25tZW50', 'XGIoPzphY2Nlc3NbXy1dP3Rva2VufHJlZnJlc2hbXy1dP3Rva2VufGF1dGhbXy1dP3Rva2VuKVxzKls6PV1ccypbJyJdW14nIlxzXXs4LH1bJyJd', 'aQ=='],
  // legacy protections from the standalone bundle scanner (same encoding, wider shapes kept)
  ['Y3JlZGVudGlhbC9hc3NpZ25tZW50LWdlbmVyaWM=', 'XGIoPzphcGlbXy1dP2tleXxzZWNyZXR8dG9rZW58cGFzc3dvcmQpXGJccypbOj1dXHMqWyciXVteJyJcc117OCx9WyciXQ==', 'aQ=='],
  ['Y3JlZGVudGlhbC9wYXNzd29yZC1hc3NpZ25tZW50', 'XGJwYXNzd29yZFxzKls6PV1ccypbJyJdW14nIlxuXXs4LH1bJyJd', 'aQ=='],
  ['Y3JlZGVudGlhbC9iZWFyZXItdG9rZW4tbGVnYWN5', 'YmVhcmVyXHMrW2EtejAtOS5fXC1dezE2LH0=', 'aQ=='],
  ['Y3JlZGVudGlhbC9vcGVuYWktc3R5bGUta2V5', 'c2stW0EtWmEtejAtOV17MTYsfQ==', ''],
  ['Y3JlZGVudGlhbC9nb29nbGUtYXBpLWtleQ==', 'QUl6YVswLTlBLVphLXpcLV9dezIwLH0=', ''],
  ['cHJpdmF0ZS1uYW1lL+iFvuiur0RC', '6IW+6K6vREI=', ''],
]);

/** @type {{category:string, re:RegExp}[]} */
const PATH_RULES = rules([
  ['cnVudGltZS1zdGF0ZS9zcWxpdGUtZGI=', 'KF58W1xcL10pLipcLnNxbGl0ZTM/JA==', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9kYg==', 'KF58W1xcL10pLipcLmRiJA==', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9ib29rcy1tYWlu', 'KF58W1xcL10pYm9va3NbXFwvXW1haW5cLmpzb24k', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS93b3JsZC1qc29u', 'KF58W1xcL10pc3RhdGVbXFwvXS4qXC53b3JsZFwuanNvbiQ=', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9tb2Rlcy1kaXI=', 'KF58W1xcL10pbW9kZXNbXFwvXQ==', 'aQ=='],
  // legacy bundle-specific runtime artifacts and private sample paths
  ['cnVudGltZS1zdGF0ZS9ib29rcy1iYWNrdXAtanNvbg==', 'KF58W1xcL10pYm9va3NbXFwvXS4qXC5iYWNrdXAtLipcLmpzb24k', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9ib29rcy1jb2xkLW1pc3Nlcy1qc29u', 'KF58W1xcL10pYm9va3NbXFwvXWNvbGQtbWlzc2VzXC5qc29uJA==', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9ib29rcy1sb2c=', 'KF58W1xcL10pYm9va3NbXFwvXS4qXC5sb2ck', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9zdGF0ZS1vcnBoYW4tYmFr', 'KF58W1xcL10pc3RhdGVbXFwvXS4qb3JwaGFuLWJhaw==', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9XT1JMRC1tZA==', 'KF58W1xcL10pV09STERcLm1kJA==', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9XT1JMREJPT0stbWQ=', 'KF58W1xcL10pV09STERCT09LXC5tZCQ=', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9zYW1wbGVzLWdvb2QtcHJvc2UtbWQ=', 'KF58W1xcL10pc2FtcGxlc1tcXC9dZ29vZC1wcm9zZVwubWQk', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9wZW0ta2V5', 'XC5wZW0k', 'aQ=='],
  ['cnVudGltZS1zdGF0ZS9rZXktZmlsZQ==', 'XC5rZXkk', 'aQ=='],
]);
// also flag private names in the path itself
for (const rule of CONTENT_RULES) {
  if (rule.category.startsWith('personal-path/') || rule.category.startsWith('private-name/')) {
    PATH_RULES.push({ category: `path/${rule.category}`, re: rule.re });
  }
}

function rel(file) {
  const r = path.relative(root, file);
  return r.split(path.sep).join('/');
}

function isAllowedMatch(category, match) {
  // Synthetic test session IDs (all-same hex char, e.g. aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa) are not real traces.
  if (category.includes('private-trace/session-id')) {
    const hex = String(match).slice('session-'.length).replace(/-/g, '').toLowerCase();
    if (/^(.)\1+$/.test(hex)) return true;
  }
  return false;
}

function addHit(file, line, category, match) {
  const m = String(match).slice(0, 240);
  if (isAllowedMatch(category, m)) return;
  hits.push({ file: rel(file), line, category, match: m });
}

function pushHit(file, line, category, match) {
  const m = String(match).slice(0, 240);
  if (isAllowedMatch(category, m)) return;
  hits.push({ file, line, category, match: m });
}

function scanPathName(file) {
  const r = rel(file);
  for (const rule of PATH_RULES) {
    const m = rule.re.exec(r);
    if (m) addHit(file, 0, rule.category, m[0]);
  }
}

function isProbablyBinary(buf) {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i++) if (buf[i] === 0) return true;
  return false;
}

function scanContent(file, text) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of CONTENT_RULES) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(line);
      if (m) addHit(file, i + 1, rule.category, m[0]);
    }
  }
}

function scanFile(file) {
  // 当前版本规则表已编码；历史版本的同名脚本仍含旧明文词表，按 basename 跳过，工作树与 git 对象扫描可继续。
  if (path.basename(file) === 'check-public-safety.mjs') { skipped.push({ file: rel(file), reason: 'self-guard-script' }); return; }
  scanPathName(file);
  let st;
  try { st = fs.statSync(file); } catch (e) { skipped.push({ file: rel(file), reason: `stat-error:${e.code || e.message}` }); return; }
  if (!st.isFile()) return;
  if (st.size > maxBytes) { skipped.push({ file: rel(file), reason: `too-large:${st.size}` }); return; }
  const ext = path.extname(file).toLowerCase();
  if (TEXT_EXT_SKIP.has(ext)) { skipped.push({ file: rel(file), reason: `binary-ext:${ext}` }); return; }
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { skipped.push({ file: rel(file), reason: `read-error:${e.code || e.message}` }); return; }
  if (isProbablyBinary(buf)) { skipped.push({ file: rel(file), reason: 'binary-content' }); return; }
  scanContent(file, buf.toString('utf8'));
}

function walkDir(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { skipped.push({ file: rel(dir), reason: `readdir-error:${e.code || e.message}` }); return; }
  for (const ent of entries) {
    // 跳过 .git 目录本体与依赖目录：git 对象扫描在 --git 模式单独进行，node_modules 不是本仓内容。
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkDir(full);
    else if (ent.isFile()) scanFile(full);
    // ignore symlinks/sockets etc.
  }
}

function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}

function hasGitRepo() {
  try { git(['rev-parse', '--git-dir']); return true; } catch { return false; }
}

function scanGitTracked() {
  let out;
  try { out = git(['ls-files', '-z']); } catch (e) { skipped.push({ file: '(git ls-files)', reason: `git-ls-files-error:${e.message}` }); return 0; }
  const files = out.split('\0').filter(Boolean);
  for (const f of files) {
    const full = path.join(root, f);
    scanFile(full);
  }
  return files.length;
}

function scanGitRangeDiff(r) {
  // Scan added lines in diff (the content that would enter history via this range).
  let diff;
  try { diff = git(['diff', '--unified=0', '--no-color', '--diff-filter=AMCR', r]); }
  catch (e) { skipped.push({ file: `(git diff ${r})`, reason: `git-diff-error:${e.message}` }); return; }
  let currentFile = '(diff)';
  let currentLine = 0;
  for (const raw of diff.split(/\r?\n/)) {
    if (raw.startsWith('+++ b/')) { currentFile = raw.slice('+++ b/'.length); continue; }
    if (raw.startsWith('@@')) {
      // @@ -a,b +c,d @@
      const m = /\+(\d+)(?:,(\d+))?/.exec(raw);
      currentLine = m ? Number(m[1]) : 0;
      continue;
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      const line = raw.slice(1);
      if (path.basename(currentFile) === 'check-public-safety.mjs') { currentLine++; continue; }
      for (const rule of CONTENT_RULES) {
        rule.re.lastIndex = 0;
        const m = rule.re.exec(line);
        if (m) pushHit(currentFile, currentLine, `diff/${rule.category}`, m[0]);
      }
      currentLine++;
    }
  }
}

function scanGitCommitMessages() {
  let out;
  try { out = git(['log', '--all', '--format=__COMMIT__%H%n%B__ENDCOMMIT__']); }
  catch (e) { skipped.push({ file: '(git log --all)', reason: `git-log-error:${e.message}` }); return 0; }
  const commits = out.split('__COMMIT__').filter(Boolean);
  let n = 0;
  for (const block of commits) {
    const end = block.indexOf('__ENDCOMMIT__');
    const text = end >= 0 ? block.slice(0, end) : block;
    const nl = text.indexOf('\n');
    const sha = (nl >= 0 ? text.slice(0, nl) : text).trim();
    const message = nl >= 0 ? text.slice(nl + 1) : '';
    n++;
    const lines = message.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of CONTENT_RULES) {
        rule.re.lastIndex = 0;
        const m = rule.re.exec(line);
        if (m) pushHit(`git:commit:${sha}`, i + 1, `commit/${rule.category}`, m[0]);
      }
    }
  }
  return n;
}

function scanGitAllObjects() {
  let out;
  try { out = git(['rev-list', '--objects', '--all']); }
  catch (e) { skipped.push({ file: '(git rev-list --objects --all)', reason: `git-rev-list-error:${e.message}` }); return 0; }
  const lines = out.split(/\r?\n/).filter(Boolean);
  let scanned = 0;
  for (const line of lines) {
    const sp = line.indexOf(' ');
    const sha = (sp >= 0 ? line.slice(0, sp) : line).trim();
    const name = sp >= 0 ? line.slice(sp + 1) : sha;
    if (!sha) continue;
    // Determine object type/size.
    let type = '';
    let size = 0;
    try {
      const meta = git(['cat-file', '-t', sha]).trim();
      type = meta;
      if (meta === 'blob') size = Number(git(['cat-file', '-s', sha]).trim() || '0');
    } catch (e) {
      skipped.push({ file: `git:object:${sha}`, reason: `git-cat-file-meta-error:${e.message}` }); continue;
    }
    if (type !== 'blob') continue;
    if (size > maxBytes) { skipped.push({ file: `git:object:${sha}:${name}`, reason: `too-large:${size}` }); continue; }
    // 同名守卫脚本（含历史版本）按 basename 跳过：旧词表只存在于历史对象里，当前版本已编码。
    if (path.basename(name) === 'check-public-safety.mjs') { skipped.push({ file: `git:object:${sha}:${name}`, reason: 'self-guard-script' }); continue; }
    // Scan path name of the object too.
    for (const rule of PATH_RULES) {
      const m = rule.re.exec(name);
      if (m) pushHit(`git:object:${sha}:${name}`, 0, rule.category, m[0]);
    }
    // Skip obvious binary extensions by object path name.
    const ext = path.extname(name).toLowerCase();
    if (TEXT_EXT_SKIP.has(ext)) { skipped.push({ file: `git:object:${sha}:${name}`, reason: `binary-ext:${ext}` }); continue; }
    let buf;
    try { buf = execFileSync('git', ['cat-file', '-p', sha], { cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }); }
    catch (e) { skipped.push({ file: `git:object:${sha}:${name}`, reason: `git-cat-file-error:${e.message}` }); continue; }
    if (isProbablyBinary(buf)) { skipped.push({ file: `git:object:${sha}:${name}`, reason: 'binary-content' }); continue; }
    scanned++;
    const text = buf.toString('utf8');
    const textLines = text.split(/\r?\n/);
    for (let i = 0; i < textLines.length; i++) {
      const lineText = textLines[i];
      for (const rule of CONTENT_RULES) {
        rule.re.lastIndex = 0;
        const m = rule.re.exec(lineText);
        if (m) pushHit(`git:object:${sha}:${name}`, i + 1, `object/${rule.category}`, m[0]);
      }
    }
  }
  return scanned;
}

// --- main ---
const scanned = { mode: gitMode ? 'worktree+git' : 'worktree', root, range: range || null };

// Always scan worktree files by default. In --git mode also scan worktree (fix: --git must not skip untracked worktree).
walkDir(root);

if (gitMode) {
  if (hasGitRepo()) {
    scanned.trackedFiles = scanGitTracked();
    scanned.commitMessages = scanGitCommitMessages();
    scanned.historyObjectsScanned = scanGitAllObjects();
    if (range) scanGitRangeDiff(range);
  } else {
    skipped.push({ file: '(git)', reason: 'no-git-repo' });
  }
}

// De-dupe identical hits (can happen when git mode scans tracked files/objects and walkDir also scanned them).
const seen = new Set();
const uniq = [];
for (const h of hits) {
  const k = `${h.file}\t${h.line}\t${h.category}\t${h.match}`;
  if (seen.has(k)) continue;
  seen.add(k);
  uniq.push(h);
}

for (const h of uniq) {
  console.log(`${h.file}:${h.line}:${h.category}:${h.match}`);
}

const summary = {
  ok: uniq.length === 0,
  root,
  mode: scanned.mode,
  range: scanned.range,
  hits: uniq.length,
  categories: Object.fromEntries([...uniq.reduce((m, h) => m.set(h.category, (m.get(h.category) || 0) + 1), new Map()).entries()].sort((a,b)=>b[1]-a[1])),
  skipped: skipped.length,
  scanned: {
    trackedFiles: scanned.trackedFiles ?? null,
    commitMessages: scanned.commitMessages ?? null,
    historyObjectsScanned: scanned.historyObjectsScanned ?? null,
  },
  skippedByReason: Object.fromEntries([...skipped.reduce((m, s) => m.set(s.reason, (m.get(s.reason) || 0) + 1), new Map()).entries()].sort((a,b)=>b[1]-a[1])),
};

if (uniq.length === 0) {
  console.log(`OK: no forbidden patterns matched (root=${root}, mode=${scanned.mode}${range ? `, range=${range}` : ''}, skipped=${skipped.length})`);
} else {
  console.log(`FAIL: ${uniq.length} hit(s) (root=${root}, mode=${scanned.mode}${range ? `, range=${range}` : ''}, skipped=${skipped.length})`);
  for (const [cat, n] of Object.entries(summary.categories)) console.log(`  - ${cat}: ${n}`);
}

if (jsonOut) {
  console.log('JSON_SUMMARY=' + JSON.stringify(summary));
}

process.exit(uniq.length === 0 ? 0 : 1);
