// ==================== 参考解 × 测试点 全量校验 ====================
// 用法：node tools/verify_solutions.mjs [题目id ...] [--mark]
//   - 不传 id 则校验全部题目
//   - --mark 在全部通过后，把各题 status.solutionVerified 置为 true（记录日期）
// 说明：使用独立工作目录 .work-verify，不与运行中的服务争用 .work
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '../judge/compile.mjs';
import { runOnce } from '../judge/runpoint.mjs';
import { outputsMatch, normalizeOutput } from '../judge/compare.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const WORK = path.join(ROOT, '.work-verify');
const MARK = process.argv.includes('--mark');
const only = process.argv.slice(2).filter((a) => /^\d{2}-\d$/.test(a));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

const ids = fs.readdirSync(path.join(DATA, 'problems'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -5))
  .sort()
  .filter((id) => only.length === 0 || only.includes(id));

let totalProblems = 0;
let green = 0;
let totalPoints = 0;
let passedPoints = 0;
const failures = [];
const greenIds = [];

for (const id of ids) {
  const pFile = path.join(DATA, 'problems', `${id}.json`);
  const problem = JSON.parse(fs.readFileSync(pFile, 'utf8'));
  const src = fs.readFileSync(path.join(DATA, 'solutions', `${id}.c`), 'utf8');
  fs.writeFileSync(path.join(WORK, 'main.c'), src, 'utf8');
  totalProblems++;

  const comp = await compile({ workDir: WORK });
  if (!comp.ok) {
    failures.push({ id, kind: 'CE', label: '', detail: comp.diagnostics.split('\n').slice(0, 8).join('\n') });
    console.log(`✗ ${id} ${problem.title} —— 编译失败`);
    continue;
  }

  let allOk = true;
  for (const t of problem.tests) {
    totalPoints++;
    const r = await runOnce({
      workDir: WORK,
      input: t.input,
      timeoutMs: Math.max(problem.judge?.timeoutMs ?? 2000, 2000),
    });
    const ok = r.verdict === 'OK' && outputsMatch(r.stdoutBuf, t.expected);
    if (ok) {
      passedPoints++;
    } else {
      allOk = false;
      failures.push({
        id,
        kind: r.verdict === 'OK' ? 'WA' : r.verdict,
        label: t.label,
        detail: [
          `输入 ${JSON.stringify(normalizeOutput(t.input))}`,
          `期望 ${JSON.stringify(normalizeOutput(t.expected))}`,
          `实际 ${JSON.stringify(normalizeOutput(r.stdoutBuf))}`,
          r.reason ? `原因 ${r.reason}` : '',
        ].filter(Boolean).join('\n'),
      });
    }
  }

  if (allOk) {
    green++;
    greenIds.push(id);
    console.log(`✓ ${id} ${problem.title}（${problem.tests.length} 点，编译 ${comp.ms}ms${comp.warningCount ? `，警告 ${comp.warningCount}` : ''}）`);
  } else {
    const bad = failures.filter((f) => f.id === id).length;
    console.log(`✗ ${id} ${problem.title} —— ${bad}/${problem.tests.length} 点失败`);
  }
}

console.log('\n========== 汇总 ==========');
console.log(`全绿题目：${green}/${totalProblems}；通过测试点：${passedPoints}/${totalPoints}`);

if (failures.length) {
  console.log('\n失败明细：');
  for (const f of failures) {
    console.log(`\n--- ${f.id} [${f.kind}]${f.label ? ` ${f.label}` : ''} ---`);
    console.log(f.detail);
  }
  console.log('\n校验未通过');
  process.exit(1);
}

if (MARK) {
  const today = new Date().toISOString().slice(0, 10);
  for (const id of greenIds) {
    const pFile = path.join(DATA, 'problems', `${id}.json`);
    const problem = JSON.parse(fs.readFileSync(pFile, 'utf8'));
    problem.status.solutionVerified = true;
    problem.status.lastVerified = today;
    fs.writeFileSync(pFile, `${JSON.stringify(problem, null, 2)}\n`, 'utf8');
  }
  console.log(`\n已标记 ${greenIds.length} 题的 solutionVerified=true（${today}）`);
}

console.log('全部通过 ✓');
