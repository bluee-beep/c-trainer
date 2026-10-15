// ==================== 子进程登记与杀灭 ====================
// 不变式：所有 spawn 的子进程都必须经 registerChild 登记；
// 支持超时杀进程树（taskkill 兜底）与进程退出时同步清场。
import { spawn, spawnSync } from 'node:child_process';

const live = new Set();
let cancelFlag = false;

export function registerChild(child) {
  live.add(child);
  child.on('close', () => live.delete(child));
  return child;
}

// 杀进程树：先温和 kill，300ms 后 taskkill /F /T 兜底（Windows 稳妥路径）
export function killTree(child, { graceMs = 300 } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try { child.kill(); } catch { /* 已退出 */ }
  const timer = setTimeout(() => {
    try {
      spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
    } catch { /* 忽略 */ }
  }, graceMs);
  timer.unref();
  child.once('close', () => clearTimeout(timer));
}

// 取消当前判题任务：置标志 + 杀掉所有在册子进程
export function requestCancel() {
  cancelFlag = true;
  for (const c of live) killTree(c);
}

// 读取并清除取消标志（worker 在步骤之间轮询）
export function consumeCancel() {
  const v = cancelFlag;
  cancelFlag = false;
  return v;
}

export function resetCancel() {
  cancelFlag = false;
}

export function liveCount() {
  return live.size;
}

// ---------- 进程退出兜底（'exit' 中不能跑异步，用 spawnSync） ----------
function cleanupAll() {
  for (const c of live) {
    try {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(c.pid)], { windowsHide: true, stdio: 'ignore', timeout: 2000 });
    } catch { /* 忽略 */ }
  }
  live.clear();
}

process.on('exit', cleanupAll);
process.on('SIGINT', () => { cleanupAll(); process.exit(130); });
process.on('SIGTERM', () => { cleanupAll(); process.exit(143); });
