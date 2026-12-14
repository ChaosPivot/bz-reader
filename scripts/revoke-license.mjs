#!/usr/bin/env node
/* ============================================================
 * revoke-license.mjs —— 停用 / 恢复一枚激活码
 *
 *   node scripts/revoke-license.mjs --init
 *   node scripts/revoke-license.mjs --id BZR-AF-2026-0021
 *   node scripts/revoke-license.mjs --unrevoke BZR-AF-2026-0021
 *   node scripts/revoke-license.mjs --code "BZR2...."     # 老码（BZR1 没有码号）
 *   node scripts/revoke-license.mjs --expired-trials [--dir <试用码留档目录>] [--dry-run]
 *   node scripts/revoke-license.mjs --list
 *
 * 改的是 docs/revoked.json：公开文件，**只写码号 / 摘要，不写码原文**。
 * 改完用发行方私钥重签，再自己 push（GitHub + 码云两条通道都要到，
 * 少一条就会有一半用户拉不到名单）。
 *
 * 几条硬规矩：
 *   · 码号必须在台账里出现过——手滑打错一个字符，名单里就会多一条
 *     永远命不中的死记录，而且看起来像封对了。
 *   · 同一码号在台账里出现多次 = 签过两枚码，封一个号会一起封掉，
 *     直接拒绝并让你先查清。
 *   · `updatedAt` 只增不减：插件拿它防重放，回退版本会让已封的码复活。
 * ============================================================ */
import { createHash, createPublicKey, createSign, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const listPath = join(root, 'docs', 'revoked.json');
const keyPath = join(here, 'keys', 'private.pem');
const ledgerPath = join(here, 'keys', 'issued', 'ledger.json');

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name) => args.includes(`--${name}`);

const ID_RE = /^BZR-[A-Z0-9][A-Z0-9-]{2,39}$/;

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

function warn(msg) {
  console.error(`! ${msg}`);
}

/** DER 签名（SEQUENCE{r,s}）→ IEEE-P1363 裸 r||s；与 issue-license.mjs 同一转换 */
function derToP1363(der) {
  if (der[0] !== 0x30) throw new Error('签名不是 DER SEQUENCE');
  let at = 2;
  const readInt = () => {
    if (der[at] !== 0x02) throw new Error('DER 里不是 INTEGER');
    const len = der[at + 1];
    const val = der.subarray(at + 2, at + 2 + len);
    at += 2 + len;
    const out = Buffer.alloc(32);
    let start = 0;
    while (start < val.length && val[start] === 0) start += 1;
    if (val.length - start > 32) throw new Error('INTEGER 比 32 字节还长');
    val.copy(out, 32 - (val.length - start), start);
    return out;
  };
  const r = readInt();
  const s = readInt();
  return Buffer.concat([r, s]);
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 签名串必须与 src/data/revoked.ts 的 revokedSignText 一字不差 */
function signText(doc) {
  const ids = [...doc.ids].map((x) => x.trim().toUpperCase()).sort();
  const hashes = [...doc.hashes].map((x) => x.trim().toLowerCase()).sort();
  return ['bzr-revoked', String(doc.v), String(doc.updatedAt), ids.join(','), hashes.join(',')].join('\n');
}

function sign(doc) {
  if (!existsSync(keyPath)) fail('找不到 scripts/keys/private.pem —— 没有私钥签不了名单');
  const signer = createSign('sha256');
  signer.update(Buffer.from(signText(doc), 'utf8'));
  return b64url(derToP1363(signer.sign({ key: readFileSync(keyPath), dsaEncoding: 'der' })));
}

function readList() {
  if (!existsSync(listPath)) return { v: 1, updatedAt: 0, ids: [], hashes: [] };
  let raw;
  try {
    raw = JSON.parse(readFileSync(listPath, 'utf8'));
  } catch {
    fail('docs/revoked.json 不是合法 JSON —— 先备份再修，别直接覆盖');
  }
  return {
    v: 1,
    updatedAt: Number(raw?.updatedAt) || 0,
    ids: Array.isArray(raw?.ids) ? raw.ids.filter((x) => typeof x === 'string') : [],
    hashes: Array.isArray(raw?.hashes) ? raw.hashes.filter((x) => typeof x === 'string') : [],
  };
}

/** 台账里每个码号出现几次；读不到返回 null（脚本仍可跑，只是少了这道校验） */
function ledgerCounts() {
  if (!existsSync(ledgerPath)) return null;
  try {
    const doc = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    const out = new Map();
    for (const batch of doc.batches || []) {
      for (const c of batch.codes || []) {
        if (typeof c.id !== 'string') continue;
        const id = c.id.trim().toUpperCase();
        out.set(id, (out.get(id) || 0) + 1);
      }
    }
    return out;
  } catch {
    return null;
  }
}

/* ── 过期试用码扫地（2026-12-13 作者定） ──────────────────────
 * 试用码号段 BZR-TR- 不进 ledger.json，`--id` 那道「台账里出现过」的
 * 校验会把它们挡在门外。所以这里换个来源：直接读试用码留档（必须用
 * --dir 或 BZ_TRIAL_DIR 指定目录，不写死本机路径），
 * 码号从**验过签的码本身**取，不手抄，不会打错字。
 * 判据只有一条：plan=trial 且 exp 已经过去。
 */
const TRIAL_DIR = arg('dir') || process.env.BZ_TRIAL_DIR || '';

function trialFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.txt$/i.test(name)) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** 从留档文本里抠出全部试用码：验签通过、plan=trial 的才收 */
function readTrialCodes(dir) {
  const codes = [];
  for (const file of trialFiles(dir)) {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      warn(`读不了 ${file}，跳过`);
      continue;
    }
    for (const m of text.matchAll(/BZR2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) {
      const [, p, s] = m[0].split('.');
      const payloadBytes = Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      const sig = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      let payload;
      try {
        payload = JSON.parse(payloadBytes.toString('utf8'));
      } catch {
        warn(`${file}: 有一枚码的 payload 解不开，跳过`);
        continue;
      }
      if (payload?.plan !== 'trial') continue;
      if (!existsSync(keyPath)) fail('找不到 scripts/keys/private.pem —— 验不了试用码留档');
      const pub = createPublicKey(readFileSync(keyPath));
      const ok = verify('sha256', payloadBytes, { key: pub, dsaEncoding: 'ieee-p1363' }, sig);
      if (!ok) fail(`${file}: 有一枚试用码验签不过，不拿它进名单`);
      if (typeof payload.id !== 'string' || !payload.id.trim()) {
        warn(`${file}: 有一枚试用码没有码号，跳过`);
        continue;
      }
      codes.push({ id: payload.id.trim().toUpperCase(), exp: Number(payload.exp) || 0, file });
    }
  }
  return codes;
}

function writeList(list) {
  list.updatedAt = Math.max(Date.now(), list.updatedAt + 1);
  const doc = {
    v: 1,
    updatedAt: list.updatedAt,
    ids: [...list.ids].map((x) => x.trim().toUpperCase()).sort(),
    hashes: [...list.hashes].map((x) => x.trim().toLowerCase()).sort(),
    sig: sign(list),
  };
  writeFileSync(listPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  return doc;
}

function summary(list) {
  console.log(`  停用码号 ${list.ids.length} 枚，摘要 ${list.hashes.length} 条`);
  console.log(`  版本 ${list.updatedAt}`);
  console.log('  下一步：');
  console.log('    git add docs/revoked.json && git commit -m "chore(license): 停用名单" && git push');
  console.log('    node scripts/push-gitee.mjs --code     # 码云镜像，两条通道都要到');
}

/* ── 入口 ─────────────────────────────────────────────────── */

const list = readList();

if (flag('init')) {
  const doc = writeList(list);
  console.log(`✓ 已生成 docs/revoked.json（空名单，版本 ${doc.updatedAt}）`);
  summary(list);
  process.exit(0);
}

if (flag('list') || args.length === 0) {
  console.log('docs/revoked.json');
  console.log(`  版本 ${list.updatedAt || '（还没生成）'}`);
  console.log(`  码号：${list.ids.length ? list.ids.join(', ') : '（无）'}`);
  console.log(`  摘要：${list.hashes.length ? list.hashes.join(', ') : '（无）'}`);
  if (args.length === 0) {
    console.log('\n用法：--init | --id <码号> | --unrevoke <码号> | --code <激活码> | --expired-trials [--dir <目录>] [--dry-run] | --list');
  }
  process.exit(0);
}

/* 过期试用码统一进停用名单：扫留档 → 验签 → 挑出 exp 已过的 → 追加 */
if (flag('expired-trials')) {
  const dry = flag('dry-run');
  if (!TRIAL_DIR) fail('缺少试用码目录：用 --dir 或 BZ_TRIAL_DIR 指定');
  if (!existsSync(TRIAL_DIR)) fail(`试用码留档目录不存在：${TRIAL_DIR}`);
  const now = Date.now();
  const seen = new Set();
  const add = [];
  for (const t of readTrialCodes(TRIAL_DIR)) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    if (!ID_RE.test(t.id)) {
      warn(`码号格式不对，跳过：${t.id}（${t.file}）`);
      continue;
    }
    if (!t.exp) {
      warn(`${t.id} 没有到期时间，不是试用码，跳过`);
      continue;
    }
    if (t.exp >= now) continue;
    if (list.ids.includes(t.id)) {
      console.log(`· ${t.id} 已过期，名单里已有`);
      continue;
    }
    add.push(t);
  }
  if (!add.length) {
    console.log(`✓ 没有需要新增的过期试用码（扫描 ${TRIAL_DIR}，码号 ${seen.size} 枚）`);
    summary(list);
    process.exit(0);
  }
  for (const t of add) {
    console.log(`${dry ? '将加入' : '加入'} ${t.id}（${new Date(t.exp).toLocaleDateString()} 到期）`);
  }
  if (dry) {
    console.log('（--dry-run：没有写文件）');
    process.exit(0);
  }
  for (const t of add) list.ids.push(t.id);
  writeList(list);
  console.log(`✓ 新增 ${add.length} 枚，docs/revoked.json 已重签`);
  summary(list);
  process.exit(0);
}

const id = (arg('id') || '').trim().toUpperCase();
const un = (arg('unrevoke') || '').trim().toUpperCase();
const code = (arg('code') || '').trim();

if (id && un) fail('--id 与 --unrevoke 不能同时用');
if (!id && !un && !code) fail('要么 --id / --unrevoke 一个码号，要么 --code 一枚老码');

let changed = false;

if (id) {
  if (!ID_RE.test(id)) fail(`码号格式不对：${id}`);
  const counts = ledgerCounts();
  if (!counts) {
    warn('读不到 scripts/keys/issued/ledger.json，跳过「码号是否存在」校验');
  } else {
    const n = counts.get(id) || 0;
    if (n === 0) {
      /* 试用码号段不进台账：留档里有这枚验过签的码就放行 */
      let inTrial = false;
      if (id.startsWith('BZR-TR-') && existsSync(TRIAL_DIR)) {
        try {
          inTrial = readTrialCodes(TRIAL_DIR).some((t) => t.id === id);
        } catch {
          inTrial = false;
        }
      }
      if (!inTrial) fail(`台账里没有 ${id} —— 确认是不是打错了`);
    }
    if (n > 1) fail(`${id} 在台账里出现 ${n} 次（同一码号签过多枚码），封一个会一起封掉，先查清`);
  }
  if (list.ids.includes(id)) fail(`${id} 已经在名单里了`);
  list.ids.push(id);
  changed = true;
}

if (un) {
  const i = list.ids.indexOf(un);
  if (i < 0) fail(`${un} 不在名单里`);
  list.ids.splice(i, 1);
  console.log(`✓ 已解封 ${un}（下次插件启动会拉到新名单，自动恢复）`);
  changed = true;
}

if (code) {
  if (!/^BZR[12]\./.test(code)) fail('--code 要完整的激活码（BZR1 / BZR2 开头）');
  /* 与插件端 codeHash 同口径：sha256(trim 后的码) 的十六进制前 16 位 */
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 16);
  if (list.hashes.includes(hash)) fail(`这枚码的摘要 ${hash} 已经在名单里了`);
  list.hashes.push(hash);
  console.log(`✓ 已停用一枚老码（摘要 ${hash}）`);
  changed = true;
}

if (id) console.log(`✓ 已停用 ${id}`);

if (!changed) fail('什么都没改');

writeList(list);
console.log('✓ docs/revoked.json 已重签');
summary(list);
