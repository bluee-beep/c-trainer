// ==================== 逐步调试（gdb 逐语句停靠） ====================
// 必须在 queue.enqueue 内调用（串行不变式）。不感知 http、不感知数据来源。
//
// 原理：用调试版参数（-O0 -g）编译 → 从 DWARF 行表（objdump --dwarf=decodedline）
// 取出 main.c 的每一条语句入口地址 → 在 gdb 里逐个下断点 → continue 循环逐停，
// 每步抓取 frame（函数 / 文件:行）+ info args + info locals；
// 程序 stdout 经 gdb 的 run 重定向写入文件、事后单独读回。
//
// 为什么不用 gdb 的 step/next：
//   1) 它们的语义是「执行到不同的源码行」——单行写法的循环（for (i=0;i<n;i++) s+=i;）
//      整段循环只报一步，迭代全被吞掉；紧凑死循环（while(1) i++;）行号永不变，
//      gdb 在内部无限单步旋转，命令永不返回（实测卡死到外部超时）；
//   2) 断点-继续没有上述问题：每个语句入口停一次（迭代逐次可见），
//      死循环也按步数上限截断，且速度更快（实测 78 步 429ms）。
// 为什么不用 -ex "break main.c:L"：gdb 8.1 对选项参数的解析会吞掉空格后的部分
// （Git Bash 的 MSYS 路径转换还会改写 file:line），地址断点则完全无歧义。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { compile, GCC_DEBUG_FLAGS } from './compile.mjs';
import { registerChild, killTree, consumeCancel, resetCancel } from './process-tree.mjs';
import { lintCode } from '../lint/portability.mjs';
import { exitReason } from './verdict.mjs';

const SRC = 'main.c';
const EXE = 'main.dbg.exe';
const PRELUDE = 'debug_prelude.c';
const GDB_SCRIPT = 'debug.gdb';
const DBG_STDIN = 'debug_in.txt';
const DBG_STDOUT = 'debug_out.txt';

export const MAX_STEPS_DEFAULT = 500;
export const MAX_STEPS_LIMIT = 2000;
const SESSION_TIMEOUT_MS = 20000;   // 整个 gdb 会话上限（500 步正常 ≈ 1s；慢机器留足余量）
const OBJDUMP_TIMEOUT_MS = 15000;
const MAX_BREAKPOINTS = 2000;       // 行表入口上限（防御性；练习题量级 ≈ 每行 1~5 个）
const RAW_LIMIT = 256 * 1024;       // gdb 原始输出上限（正常 500 步 ≈ 60KB）
const STDOUT_LIMIT = 64 * 1024;     // 程序输出展示上限
const RAW_TAIL = 1200;              // 异常时回传的原始输出尾巴（诊断用）

// 调试预置（独立翻译单元，仅调试版参与链接——判题与自测完全不受影响）：
// 调试时程序 stdout 重定向到文件，默认全缓冲，程序崩溃/被终止时缓冲内容会整段丢失；
// 改为不缓冲后每次 printf 立即落盘，崩溃现场也能看到已经打印的输出。
// （MSVCRT 的 _IOLBF 实际按全缓冲处理，必须用 _IONBF）
const PRELUDE_SRC = `/* c-trainer 调试预置：与 main.c 分开编译、仅逐步调试时链接 */
#include <stdio.h>

static void __attribute__((constructor)) ct_dbg_unbuffered_stdout(void)
{
    setvbuf(stdout, NULL, _IONBF, 0);
}
`;

// ---------- DWARF 行表 → 语句入口地址 ----------
// gdb 依赖的行表由编译器写进可执行文件；objdump 离线读出来最可靠（无 inferior、无解析歧义）
function readLineEntries(workDir, exe, srcName) {
  return new Promise((resolve) => {
    const child = registerChild(spawn('objdump', ['--dwarf=decodedline', exe], {
      cwd: workDir,
      windowsHide: true,
    }));
    let out = '';
    let settled = false;
    let overflow = false;
    const timer = setTimeout(() => killTree(child), OBJDUMP_TIMEOUT_MS);

    child.stdout.on('data', (b) => {
      if (overflow) return;
      out += b;
      if (out.length > 4 << 20) { overflow = true; killTree(child); }
    });
    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ addrs: [], error: '无法启动 objdump（请确认 MinGW 的 binutils 已安装并在 PATH 中）' });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0 && !out) {
        resolve({ addrs: [], error: 'objdump 未能读取调试行表' });
        return;
      }
      const addrs = [];
      const seen = new Set();
      for (const line of out.replace(/\r\n/g, '\n').split('\n')) {
        const m = /^(\S+)\s+(\d+)\s+(0x[0-9a-fA-F]+)/.exec(line.trim());
        if (!m || m[1] !== srcName || Number(m[2]) === 0) continue;   // 只收本文件、跳过 line 0（编译器生成）
        if (seen.has(m[3])) continue;
        seen.add(m[3]);
        addrs.push(m[3]);
        if (addrs.length >= MAX_BREAKPOINTS) break;
      }
      resolve({ addrs, error: null });
    });
  });
}

// ---------- gdb 批处理脚本 ----------
// 关键实测（勿凭记忆改动）：
//   - 行表地址断点不依赖符号解析，程序未加载也不会失败；
//   - `run < in > out` 把程序 stdout 重定向到文件，与追踪输出彻底分离；
//   - 程序退出/崩溃后，下一轮 frame 以 "No stack." 报错终止脚本（解析层容忍，见 parseTrace）；
//   - @@STEP@@ 标记机器可读；路径为项目保证的纯 ASCII 无空格，无需引号。
function buildGdbScript({ workDir, maxSteps, addrs }) {
  const toGdbPath = (p) => p.replace(/\\/g, '/');
  const stdinPath = toGdbPath(path.join(workDir, DBG_STDIN));
  const stdoutPath = toGdbPath(path.join(workDir, DBG_STDOUT));
  return `# 由 c-trainer 自动生成：逐步调试脚本（每条语句入口一个断点，continue 逐停）
set pagination off
set confirm off
set width 0
set height 0
set print pretty off
set print elements 32
${addrs.map((a) => `break *${a}`).join('\n')}
run < ${stdinPath} > ${stdoutPath}
set $step = 0
while $step < ${maxSteps}
  set $step = $step + 1
  printf "@@STEP@@%d\\n", $step
  frame
  info args
  info locals
  continue
end
printf "@@TRUNCATED@@\\n"
kill
quit
`;
}

// ---------- gdb 输出的增量解析 ----------
// 输入是原样文本流；输出是结构化步骤。对「脚本半途报错退出」是容忍的：
// 看到信号/退出行就准备收手——信号后再收一格（那一格才是崩溃现场帧），
// 其后的一切（重复回放、脚本报错）只用于补充结束信息。
const STEP_RE = /^@@STEP@@(\d+)$/;
const FRAME_RE = /^(?:0x[0-9a-fA-F]+\s+in\s+)?(.+?)\s+at\s+(.+):(\d+)\s*$/;
const VAR_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s+=\s?(.*)$/;
const SIGNAL_RE = /\breceived signal ([A-Z0-9]+)/;
const EXIT_RE = /\[Inferior \d+ \(process \d+\) (exited normally|exited with code ([0-9a-fA-Fx]+)|killed)\]/;

// gdb 打印退出码用八进制（Windows 异常码 030000000005 → 0xC0000005）
function parseExitCode(s) {
  if (/^0x/i.test(s)) return parseInt(s, 16);
  if (/^0[0-7]+$/.test(s)) return parseInt(s, 8);
  return parseInt(s, 10);
}

export function parseTrace(raw, { code = '' } = {}) {
  const srcLines = String(code).split('\n');
  const steps = [];
  let cur = null;
  let truncated = false;
  let exit = null;
  let signal = null;
  let remaining = -1;   // -1 正常收集；1 信号后再收一格（崩溃现场）；0 停止收集

  for (const line of (raw || '').replace(/\r\n/g, '\n').split('\n')) {
    const sm = STEP_RE.exec(line);
    if (sm) {
      if (remaining === 0) continue;
      cur = { n: Number(sm[1]), func: null, line: null, text: '', vars: [], note: null, repeat: 1 };
      steps.push(cur);
      if (remaining === 1) remaining = 0;
      continue;
    }
    if (line === '@@TRUNCATED@@') { truncated = true; continue; }

    const em = EXIT_RE.exec(line);
    if (em) {
      exit = em[1] === 'exited normally' ? { kind: 'exit', code: 0 }
        : em[1] === 'killed' ? { kind: 'killed', code: null }
          : { kind: 'exit', code: parseExitCode(em[2]) };
      continue;
    }
    if (remaining === 0) continue;

    const sig = SIGNAL_RE.exec(line);
    if (sig) { signal = sig[1]; remaining = 1; continue; }
    if (!cur) continue;   // 前奏（断点命中提示、线程消息）一律丢弃

    const body = line.startsWith('#0') ? line.replace(/^#0\s+/, '') : null;
    if (body !== null) {
      const fm = FRAME_RE.exec(body);
      if (fm) {
        cur.func = fm[1].replace(/\s*\(.*$/, '').trim() || null;
        const ln = Number(fm[3]);
        cur.line = ln;
        const text = srcLines[ln - 1];
        cur.text = text != null ? text.trimEnd() : '';   // 源码行以本地 main.c 为准，不解析 gdb 回声
      }
      continue;
    }
    const vm = VAR_RE.exec(line);
    if (vm) cur.vars.push({ name: vm[1], value: vm[2] });
  }

  // 程序退出后 stderr 里那格空步骤（只有标记没有内容）丢掉
  while (steps.length) {
    const last = steps[steps.length - 1];
    if (last.line == null && !last.vars.length && !last.note) steps.pop();
    else break;
  }
  return { steps, truncated, exit, signal };
}

// 收敛噪声：相邻两步若「位置与变量完全相同」（循环里同一条语句的多个入口），
// 合并为一条并用 repeat 记次——蓝色高亮处才是真正在变的东西
function collapseRepeats(steps) {
  const out = [];
  const sameVars = (a, b) => a.length === b.length && a.every((v, i) => v.name === b[i].name && v.value === b[i].value);
  for (const s of steps) {
    const prev = out[out.length - 1];
    if (prev && prev.line === s.line && prev.func === s.func && sameVars(prev.vars, s.vars)) {
      prev.repeat += 1;
      continue;
    }
    out.push(s);
  }
  return out;
}

// ---------- 结束方式 → 人话 ----------
function describeEnd({ end, exit, signal, maxSteps }) {
  if (end === 'cancelled') return '已取消';
  if (end === 'timeout') return `调试超过 ${SESSION_TIMEOUT_MS / 1000} 秒未结束，已终止（某一次停靠后程序长时间未返回，例如卡在等待输入）；已展示此前的步骤`;
  if (end === 'truncated') return `已达 ${maxSteps} 步上限，追踪就此截断——程序仍可能在运行（若怀疑死循环，可缩小输入规模再看）`;
  if (end === 'crash') {
    const reason = exit?.code != null ? exitReason(exit.code) : null;
    return `程序崩溃：${signal}${reason ? ` · ${reason}` : ''}`;
  }
  if (end === 'exit') return exit?.code ? `程序结束，退出码 ${exit.code}` : '程序正常结束（退出码 0）';
  return '调试会话异常结束（gdb 未报告程序退出）';
}

// ---------- gdb 会话（批量运行整个脚本，一次收全） ----------
function runGdb(workDir, timeoutMs) {
  return new Promise((resolve) => {
    const child = registerChild(spawn('gdb', ['-batch', '-x', GDB_SCRIPT, EXE], {
      cwd: workDir,
      windowsHide: true,
    }));

    const chunks = [];      // 按 Buffer 收（源文件/字符串变量可能含中文，多字节不能跨片解码）
    let size = 0;
    let settled = false;
    let timedOut = false;
    let rawFull = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);

    const onData = (b) => {
      chunks.push(b);
      size += b.length;
      if (size > RAW_LIMIT) { rawFull = true; killTree(child); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    const done = (spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ raw: Buffer.concat(chunks).toString('utf8'), timedOut, rawFull, spawnError });
    };
    child.on('error', (err) => done(err.message));
    child.on('close', () => done(null));
  });
}

function emptyResult({ comp, lint, limit, t0, end, endNote, cancelled = false, extra = {} }) {
  return {
    compile: comp, lint, steps: [], stepCount: 0, maxSteps: limit, truncated: false,
    end, endNote, stdout: '', stdoutTruncated: false, stdoutBytes: 0,
    ms: Date.now() - t0, cancelled, ...extra,
  };
}

// ---------- 对外入口：一次逐步调试 ----------
export async function debugSubmission({ workDir, code, stdin = '', maxSteps } = {}) {
  resetCancel();
  const lint = lintCode(code);
  const limit = Math.min(Math.max(Number(maxSteps) || MAX_STEPS_DEFAULT, 10), MAX_STEPS_LIMIT);
  const t0 = Date.now();

  fs.writeFileSync(path.join(workDir, SRC), code, 'utf8');
  fs.writeFileSync(path.join(workDir, PRELUDE), PRELUDE_SRC, 'utf8');
  const comp = await compile({
    workDir, srcName: SRC, exeName: EXE,
    flags: GCC_DEBUG_FLAGS, extraSources: [PRELUDE],
  });
  if (!comp.ok) {
    return emptyResult({ comp, lint, limit, t0, end: 'error', endNote: '未编译通过，无法调试', cancelled: consumeCancel() });
  }
  if (consumeCancel()) {
    return emptyResult({ comp, lint, limit, t0, end: 'cancelled', endNote: '已取消', cancelled: true });
  }

  // 语句入口地址（DWARF 行表）
  const table = await readLineEntries(workDir, EXE, SRC);
  if (consumeCancel()) {
    return emptyResult({ comp, lint, limit, t0, end: 'cancelled', endNote: '已取消', cancelled: true });
  }
  if (!table.addrs.length) {
    return emptyResult({
      comp, lint, limit, t0, end: 'error',
      endNote: table.error || '调试信息里没有 main.c 的语句行（objdump 读取失败）',
    });
  }

  // 输入与脚本就位；清掉上一轮的程序输出，程序未产出时文件不存在 = 无输出
  fs.writeFileSync(path.join(workDir, DBG_STDIN), stdin, 'utf8');
  fs.rmSync(path.join(workDir, DBG_STDOUT), { force: true });
  fs.writeFileSync(path.join(workDir, GDB_SCRIPT), buildGdbScript({ workDir, maxSteps: limit, addrs: table.addrs }), 'utf8');

  const g = await runGdb(workDir, SESSION_TIMEOUT_MS);
  const cancelled = consumeCancel();
  const trace = parseTrace(g.raw, { code });
  const rawSteps = trace.steps.length;      // 截断判定口径：gdb 实际停靠次数
  trace.steps = collapseRepeats(trace.steps);

  // 程序输出（独立文件，UTF-8 直读）
  let out = { text: '', truncated: false, bytes: 0 };
  try {
    const buf = fs.readFileSync(path.join(workDir, DBG_STDOUT));
    out = { text: buf.subarray(0, STDOUT_LIMIT).toString('utf8'), truncated: buf.length > STDOUT_LIMIT, bytes: buf.length };
  } catch { /* 程序未运行或未产出 */ }

  let end;
  if (cancelled) end = 'cancelled';
  else if (g.spawnError) end = 'error';
  else if (g.timedOut) end = 'timeout';
  else if (trace.truncated || g.rawFull) end = 'truncated';
  else if (trace.signal) end = 'crash';
  else if (trace.exit) end = 'exit';
  else end = 'error';

  // 崩溃时最后收集到的那一步就是出事现场（信号后的第一格）
  if (end === 'crash' && trace.steps.length) {
    trace.steps[trace.steps.length - 1].note = `在此崩溃：${trace.signal}`;
  }

  const endNote = g.spawnError
    ? `无法启动 gdb：${g.spawnError}（请确认 MinGW 自带 gdb.exe 已安装并在 PATH 中）`
    : describeEnd({ end, exit: trace.exit, signal: trace.signal, maxSteps: limit });

  return {
    compile: comp,
    lint,
    steps: trace.steps,
    stepCount: rawSteps,
    maxSteps: limit,
    truncated: end === 'truncated',
    end,
    endNote,
    stdout: out.text,
    stdoutTruncated: out.truncated,
    stdoutBytes: out.bytes,
    ms: Date.now() - t0,
    cancelled,
    rawTail: end === 'error' ? g.raw.slice(-RAW_TAIL) : undefined,
  };
}
