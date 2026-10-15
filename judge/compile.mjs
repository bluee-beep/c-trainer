// ==================== gcc 编译 ====================
import { spawn } from 'node:child_process';
import { registerChild, killTree } from './process-tree.mjs';

// 终稿编译参数——每一项都有实测依据（见 CLAUDE.md），修改前先读「Windows/MinGW 已知坑」
export const GCC_FLAGS = [
  '-std=gnu11',
  '-O2',
  '-Wall',
  '-fmax-errors=20',
  '-pipe',
  '-D__USE_MINGW_ANSI_STDIO=1',   // 本机 MinGW 走 msvcrt 格式化族，不加则 %lld 不可用
];

// 调试版参数：-O0 + -g —— 可停在每一条语句、变量不被优化掉；其余与判题版保持一致
export const GCC_DEBUG_FLAGS = [
  '-std=gnu11',
  '-O0',
  '-g',
  '-Wall',
  '-fmax-errors=20',
  '-pipe',
  '-D__USE_MINGW_ANSI_STDIO=1',
];

const DIAG_LIMIT = 8 * 1024;

// 诊断清洗：统一换行、滤掉 gcc 内部面包屑、截断
function cleanDiagnostics(text) {
  let t = text.replace(/\r\n/g, '\n');
  t = t.split('\n').filter((l) => !/^<command-line>|^<built-in>/.test(l)).join('\n').trimEnd();
  const warningCount = (t.match(/warning:/g) || []).length;
  const errorCount = (t.match(/error:/g) || []).length;
  let truncated = false;
  if (t.length > DIAG_LIMIT) {
    t = `${t.slice(0, DIAG_LIMIT)}\n…（诊断信息过长，已截断）`;
    truncated = true;
  }
  return { text: t, warningCount, errorCount, truncated };
}

// 编译：cwd=workDir + 相对路径 → 诊断显示 main.c:N:M 而非临时路径
// extraSources：额外的翻译单元（逐步调试的预置文件用；判题/自测不传）
export function compile({ workDir, srcName = 'main.c', exeName = 'main.exe', timeoutMs = 30000, flags = GCC_FLAGS, extraSources = [] }) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const child = registerChild(spawn('gcc', [...flags, srcName, ...extraSources, '-o', exeName, '-lm'], {
      cwd: workDir,
      windowsHide: true,
    }));

    let out = '';
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);

    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false, exitCode: null, timedOut: false, ms: 0,
        diagnostics: `无法启动 gcc：${err.message}（请确认 MinGW 已安装并在 PATH 中）`,
        truncated: false, warningCount: 0, errorCount: 1, spawnError: true,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const ms = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
      const cleaned = cleanDiagnostics(out);
      resolve({
        ok: code === 0 && !timedOut,
        exitCode: code,
        timedOut,
        ms,
        diagnostics: timedOut ? `编译超过 ${timeoutMs} ms，已终止\n${cleaned.text}` : cleaned.text,
        truncated: cleaned.truncated,
        warningCount: cleaned.warningCount,
        errorCount: cleaned.errorCount,
      });
    });
  });
}
