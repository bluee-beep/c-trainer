// ==================== 一次提交的编排 ====================
// 必须在 queue.enqueue 内调用（串行不变式）。不感知 http、不感知数据来源。
import fs from 'node:fs';
import path from 'node:path';
import { compile } from './compile.mjs';
import { runOnce } from './runpoint.mjs';
import { outputsMatch, normalizeOutput } from './compare.mjs';
import { buildDiff } from './diff.mjs';
import { aggregate, V } from './verdict.mjs';
import { consumeCancel, resetCancel } from './process-tree.mjs';
import { lintCode } from '../lint/portability.mjs';

const SRC = 'main.c';
const EXE = 'main.exe';
const BASELINE_SRC = 'baseline.c';
const BASELINE_EXE = 'baseline.exe';
const DISPLAY_LIMIT = 4 * 1024;   // 展示截断（输入/期望/实际各 4KB）

// ---------- baseline 计时（懒加载 + 缓存） ----------
// 含义：node spawn + Windows 进程创建 + 运行 + close 事件 的全链路固定开销（本机实测 ≈ 80ms）。
// 展示时给出「wall（含开销）」与「net = wall − baseline」两个数。
let baselineMs = null;

async function getBaseline(workDir) {
  if (baselineMs !== null) return baselineMs;
  try {
    fs.writeFileSync(path.join(workDir, BASELINE_SRC), 'int main(void){return 0;}\n', 'utf8');
    const c = await compile({ workDir, srcName: BASELINE_SRC, exeName: BASELINE_EXE });
    if (!c.ok) { baselineMs = 0; return baselineMs; }
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const r = await runOnce({ workDir, exeName: BASELINE_EXE, input: '', timeoutMs: 3000 });
      samples.push(r.wallMs);
    }
    samples.sort((a, b) => a - b);
    baselineMs = samples[Math.floor(samples.length / 2)] ?? 0;
  } catch {
    baselineMs = 0;
  }
  return baselineMs;
}

// ---------- 辅助 ----------
function displayBuf(buf, limit = DISPLAY_LIMIT) {
  if (buf.length <= limit) return { text: buf.toString('utf8'), truncated: false };
  return { text: buf.subarray(0, limit).toString('utf8'), truncated: true };
}

function netOf(wall, baseline) {
  return Math.max(0, wall - baseline);
}

// ---------- 自测：编译 + 单次运行（不比对） ----------
export async function runSubmission({ workDir, code, stdin = '', timeoutMs = 3000 }) {
  resetCancel();
  const lint = lintCode(code);

  fs.writeFileSync(path.join(workDir, SRC), code, 'utf8');
  const comp = await compile({ workDir, srcName: SRC, exeName: EXE });
  if (!comp.ok) return { compile: comp, lint, run: null };

  if (consumeCancel()) return { compile: comp, lint, run: null, cancelled: true };

  const baseline = await getBaseline(workDir);
  const r = await runOnce({ workDir, exeName: EXE, input: stdin, timeoutMs });
  const out = displayBuf(r.stdoutBuf);
  const err = displayBuf(r.stderrBuf);

  return {
    compile: comp,
    lint,
    run: {
      verdict: r.verdict,
      reason: r.reason,
      exitCode: r.exitCode,
      wallMs: r.wallMs,
      netMs: netOf(r.wallMs, baseline),
      baselineMs: baseline,
      stdout: out.text,
      stdoutTruncated: out.truncated,
      stdoutBytes: r.stdoutBytes,
      stderr: err.text,
      stderrTruncated: err.truncated,
      cancelled: consumeCancel(),
    },
  };
}

// ---------- 判题：编译 + 热身 + 逐测试点 ----------
export async function judgeSubmission({ workDir, problem, code }) {
  resetCancel();
  const lint = lintCode(code);
  const t0 = Date.now();
  const total = problem.tests.length;

  fs.writeFileSync(path.join(workDir, SRC), code, 'utf8');
  const comp = await compile({ workDir, srcName: SRC, exeName: EXE });
  if (!comp.ok) {
    return { verdict: V.CE, compile: comp, lint, points: [], summary: { passed: 0, total, totalMs: Date.now() - t0 } };
  }

  const baseline = await getBaseline(workDir);
  const timeoutMs = problem.judge?.timeoutMs ?? 2000;
  const maxBytes = problem.judge?.outputLimitBytes ?? (1 << 20);

  // 热身：用第一个测试点不计时跑一次（预热 Defender / 加载器，避免首点误判 TLE）
  if (problem.judge?.warmup !== false && total > 0) {
    await runOnce({
      workDir, exeName: EXE, input: problem.tests[0].input,
      timeoutMs: Math.max(timeoutMs, 3000), maxBytes,
    });
  }

  const points = [];
  let cancelled = false;

  for (const [i, t] of problem.tests.entries()) {
    if (consumeCancel()) { cancelled = true; break; }
    const r = await runOnce({ workDir, exeName: EXE, input: t.input, timeoutMs, maxBytes });
    if (consumeCancel()) { cancelled = true; break; }   // 运行中被取消：丢弃该点结果

    const verdict = r.verdict === 'OK'
      ? (outputsMatch(r.stdoutBuf, t.expected) ? V.AC : V.WA)
      : r.verdict;

    const point = {
      index: t.index ?? i,
      label: t.label ?? `测试点 ${i + 1}`,
      origin: t.origin ?? 'extra',
      verdict,
      wallMs: r.wallMs,
      netMs: netOf(r.wallMs, baseline),
      reason: r.reason ?? null,
    };

    // 失败点附 输入/期望/实际 + diff —— 学习价值所在
    if (verdict !== V.AC) {
      const inD = displayBuf(Buffer.from(String(t.input ?? ''), 'utf8'));
      const expD = displayBuf(Buffer.from(String(t.expected ?? ''), 'utf8'));
      const actD = displayBuf(r.stdoutBuf);
      point.input = inD.text;
      point.inputTruncated = inD.truncated;
      point.expected = expD.text;
      point.expectedTruncated = expD.truncated;
      point.actual = actD.text;
      point.actualTruncated = actD.truncated;
      if (t.note) point.note = t.note;
      if (verdict === V.WA) {
        point.diff = buildDiff(normalizeOutput(r.stdoutBuf), normalizeOutput(t.expected));
      }
      if (r.verdict === 'RE') {
        const st = displayBuf(r.stderrBuf);
        point.stderr = st.text;
        point.stderrTruncated = st.truncated;
      }
    }
    points.push(point);
  }

  return {
    verdict: cancelled ? 'CANCELLED' : aggregate(points),
    compile: comp,
    lint,
    points,
    summary: {
      passed: points.filter((p) => p.verdict === V.AC).length,
      total,
      totalMs: Date.now() - t0,
    },
    baselineMs: baseline,
    cancelled,
  };
}
