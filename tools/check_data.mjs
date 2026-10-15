// ==================== 题库数据完整性校验 ====================
// 用法：node tools/check_data.mjs
// 门禁规则：
//   - 每题必查：字段齐全、id 与文件名一致、题面块类型合法、样例 input 以 \n 结尾、
//     扩展测试点必须 reviewed:true 且有 verifiedBy（样例点豁免）
//   - 参考解文件必须存在
//   - index.json 与 problems/ 必须双向一致（38 题一题不漏）
// 说明：hints/explain 缺失只警告不报错（内容层在讲解阶段补齐）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const ID_RE = /^\d{2}-\d$/;
const STMT_TYPES = new Set(['para', 'label', 'pre']);

const errors = [];
const warnings = [];

function err(msg) { errors.push(msg); }
function warn(msg) { warnings.push(msg); }

function checkProblem(file) {
  const id = path.basename(file, '.json');
  let p;
  try {
    p = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    err(`${id}: JSON 解析失败 - ${e.message}`);
    return null;
  }

  if (!ID_RE.test(id)) err(`${id}: 文件名不符合 NN-N 格式`);
  if (p.id !== id) err(`${id}: id 字段(${p.id})与文件名不一致`);
  if (p.chapter !== id.slice(0, 2)) err(`${id}: chapter 与编号不符`);
  if (typeof p.order !== 'number') err(`${id}: order 缺失`);
  if (!p.title) err(`${id}: title 缺失`);
  if (typeof p.score !== 'number') err(`${id}: score 缺失`);
  if (!p.origin || typeof p.origin.timeLimitMs !== 'number') err(`${id}: origin.timeLimitMs 缺失`);
  if (!p.judge || typeof p.judge.timeoutMs !== 'number') err(`${id}: judge.timeoutMs 缺失`);

  if (!Array.isArray(p.statement) || p.statement.length === 0) err(`${id}: statement 为空`);
  else {
    for (const s of p.statement) {
      if (!STMT_TYPES.has(s.type)) err(`${id}: 非法题面块类型 ${s.type}`);
      if (typeof s.text !== 'string' || !s.text) err(`${id}: 题面块缺 text`);
    }
  }

  if (!Array.isArray(p.tests) || p.tests.length === 0) {
    err(`${id}: tests 为空`);
  } else {
    const seen = new Set();
    for (const t of p.tests) {
      if (seen.has(t.index)) err(`${id}: 测试点 index 重复 ${t.index}`);
      seen.add(t.index);
      if (t.origin === 'sample') {
        // 样例豁免 reviewed 门禁
      } else if (t.reviewed !== true) {
        err(`${id}: 扩展测试点 [${t.label}] 未标记 reviewed`);
      }
      if (t.origin !== 'sample' && !t.verifiedBy) err(`${id}: 扩展测试点 [${t.label}] 缺 verifiedBy`);
      if (typeof t.input !== 'string' || !t.input) err(`${id}: 测试点 [${t.label}] 缺 input`);
      else if (!t.input.endsWith('\n')) err(`${id}: 测试点 [${t.label}] input 未以 \\n 结尾`);
      if (typeof t.expected !== 'string') err(`${id}: 测试点 [${t.label}] 缺 expected`);
    }
    if (!p.tests.some((t) => t.origin === 'sample')) warn(`${id}: 没有任何样例测试点`);
  }

  // 参考解文件必须存在
  const sol = path.join(DATA, 'solutions', `${id}.c`);
  if (!fs.existsSync(sol)) err(`${id}: 参考解文件缺失 solutions/${id}.c`);
  else if (fs.readFileSync(sol, 'utf8').trim().length < 30) err(`${id}: 参考解内容异常（过短）`);

  // 讲解层：只警告
  if (!fs.existsSync(path.join(DATA, 'hints', `${id}.md`))) warn(`${id}: hints/${id}.md 尚未编写`);
  if (!fs.existsSync(path.join(DATA, 'explain', `${id}.md`))) warn(`${id}: explain/${id}.md 尚未编写`);

  return p;
}

function main() {
  const problemsDir = path.join(DATA, 'problems');
  const files = fs.readdirSync(problemsDir).filter((f) => f.endsWith('.json')).sort();
  const problems = new Map();
  for (const f of files) {
    const p = checkProblem(path.join(problemsDir, f));
    if (p) problems.set(p.id, p);
  }

  // index.json 双向一致
  let index = null;
  try {
    index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
  } catch (e) {
    err(`index.json 解析失败 - ${e.message}`);
  }
  if (index) {
    const inIndex = new Set();
    for (const ch of index.chapters) {
      for (const it of ch.problems) {
        inIndex.add(it.id);
        if (!problems.has(it.id)) err(`index.json 含不存在的题目 ${it.id}`);
        const p = problems.get(it.id);
        if (p && p.title !== it.title) err(`${it.id}: index 标题(${it.title})与题目文件(${p.title})不一致`);
        if (p && p.score !== it.score) err(`${it.id}: index 分值(${it.score})与题目文件(${p.score})不一致`);
      }
    }
    for (const id of problems.keys()) {
      if (!inIndex.has(id)) err(`题目 ${id} 不在 index.json 中`);
    }
  }

  // ---- 报告 ----
  console.log(`题目文件：${files.length} 份`);
  console.log(`索引章节：${index ? index.chapters.length : '?'} 章 / ${index ? index.chapters.reduce((n, c) => n + c.problems.length, 0) : '?'} 题`);
  if (warnings.length) {
    console.log(`\n警告（${warnings.length}）：`);
    for (const w of warnings) console.log(`  ⚠ ${w}`);
  }
  if (errors.length) {
    console.log(`\n错误（${errors.length}）：`);
    for (const e of errors) console.log(`  ✗ ${e}`);
    console.log('\n校验未通过');
    process.exit(1);
  }
  console.log('\n校验通过 ✓');
}

main();
