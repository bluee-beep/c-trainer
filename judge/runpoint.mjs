// ==================== 单测试点运行 ====================
// 职责：写入 stdin（EPIPE 吞噬 + 必须 end）、计时、超时 kill、输出上限 kill、退出码转判定。
// 判定只信自己的状态标志（timedOut / overLimit）——kill 之后退出码不可信。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { registerChild, killTree } from './process-tree.mjs';
import { exitReason } from './verdict.mjs';

export const DEFAULT_MAX_OUTPUT = 1 << 20;   // 1MB 输出上限
export const MAX_INPUT = 64 << 10;           // 64KB 输入上限

export function runOnce({
  workDir,
  exeName = 'main.exe',
  input = '',
  timeoutMs = 3000,
  maxBytes = DEFAULT_MAX_OUTPUT,
}) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const child = registerChild(spawn(path.join(workDir, exeName), [], {
      cwd: workDir,
      windowsHide: true,
    }));

    const outChunks = [];
    const errChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let overLimit = false;
    let settled = false;

    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);

    // stdin：EPIPE 必须吞掉（程序不读输入就退出时的必然现象），且必须 end() 送达 EOF
    child.stdin.on('error', () => {});
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input ?? ''), 'utf8');
    const payload = buf.length === 0 || buf[buf.length - 1] === 0x0a
      ? buf
      : Buffer.concat([buf, Buffer.from('\n')]);
    child.stdin.end(payload.subarray(0, MAX_INPUT));

    child.stdout.on('data', (b) => {
      stdoutBytes += b.length;
      if (stdoutBytes <= maxBytes * 2) outChunks.push(b);   // 已注定 OLE，停止堆积
      if (stdoutBytes > maxBytes && !overLimit) {
        overLimit = true;
        killTree(child);
      }
    });
    child.stderr.on('data', (b) => {
      stderrBytes += b.length;
      if (stderrBytes <= maxBytes) errChunks.push(b);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        verdict: 'RE', reason: `无法启动程序：${err.message}（可能被杀软拦截或删除）`,
        exitCode: null, signal: null, wallMs: 0,
        stdoutBuf: Buffer.alloc(0), stderrBuf: Buffer.alloc(0),
        stdoutBytes: 0, stderrBytes: 0,
        timedOut: false, overLimit: false,
      });
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const wallMs = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
      let verdict;
      let reason = null;
      if (timedOut) {
        verdict = 'TLE';
        reason = `运行超过 ${timeoutMs} ms`;
      } else if (overLimit) {
        verdict = 'OLE';
        reason = `输出超过 ${Math.round(maxBytes / 1048576)} MB`;
      } else if (code !== 0) {
        verdict = 'RE';
        reason = exitReason(code);
      } else {
        verdict = 'OK';
      }
      resolve({
        verdict, reason, exitCode: code, signal, wallMs,
        stdoutBuf: Buffer.concat(outChunks),
        stderrBuf: Buffer.concat(errChunks),
        stdoutBytes, stderrBytes, timedOut, overLimit,
      });
    });
  });
}
