// ==================== c-trainer 本地服务入口 ====================
// 职责：127.0.0.1 HTTP 服务 —— 静态文件（web/）+ JSON API
// 约束：零依赖（仅 Node 内置模块）；不承载判题逻辑（见 judge/）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { enqueue, stats as queueStats } from './judge/queue.mjs';
import { runSubmission, judgeSubmission } from './judge/worker.mjs';
import { debugSubmission, MAX_STEPS_DEFAULT, MAX_STEPS_LIMIT } from './judge/debug.mjs';
import { requestCancel } from './judge/process-tree.mjs';
import { loadIndex, loadProblem, problemView, loadPart, solutionNote, isValidId } from './content/store.mjs';

// ---------- 路径与常量 ----------
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(ROOT, 'web');
const WORK_DIR = path.join(ROOT, '.work');
const PORT = Number(process.env.PORT || 8790);
const HOST = '127.0.0.1';
const OPEN_BROWSER = process.argv.includes('--open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

// ---------- 启动日志 ----------
// 双击启动器时窗口可能瞬间消失，日志是事后唯一的线索；写日志失败不影响服务
const STATE_DIR = path.join(ROOT, 'state');
const LOG_FILE = path.join(STATE_DIR, 'launch.log');

function appendLog(text) {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  try {
    fs.appendFileSync(LOG_FILE, `[${stamp}] ${text}\n`);
  } catch { /* 忽略：日志不可写不应阻断服务 */ }
}

function log(text) { console.log(text); appendLog(text); }
function logError(text) { console.error(text); appendLog(text); }

try { fs.mkdirSync(STATE_DIR, { recursive: true }); } catch { /* 已存在或不可建 */ }
appendLog(`--- 会话开始（pid ${process.pid}，node ${process.version}）---`);

// 崩溃兜底：先落日志再退出（process-tree 的 exit 钩子仍会清场子进程）
process.on('uncaughtException', (err) => {
  logError(`[崩溃] 未捕获异常：${err?.stack || err}`);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logError(`[崩溃] 未处理的 Promise 拒绝：${reason?.stack || reason}`);
  process.exit(1);
});

// ---------- 浏览器状态的磁盘镜像 ----------
// localStorage 才是唯一真源，这里只是"能捡回来"的备份：文件是普通文本（笔记 .md / 草稿 .c），
// 可以直接用编辑器翻。写失败不回滚前端——前端那份才是正在用的数据。
const MIRROR = {
  notes: { dir: path.join(STATE_DIR, 'notes'), ext: '.md' },
  drafts: { dir: path.join(STATE_DIR, 'drafts'), ext: '.c' },
};
const MIRROR_MAX = 64 * 1024;

for (const m of Object.values(MIRROR)) {
  try { fs.mkdirSync(m.dir, { recursive: true }); } catch { /* 已存在或不可建 */ }
}

// 读回全部镜像；只认白名单 id 命名的文件，其余杂物一律忽略
function readMirror() {
  const out = {};
  for (const [kind, m] of Object.entries(MIRROR)) {
    out[kind] = {};
    let names = [];
    try { names = fs.readdirSync(m.dir); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith(m.ext)) continue;
      const id = name.slice(0, -m.ext.length);
      if (!isValidId(id)) continue;
      try { out[kind][id] = fs.readFileSync(path.join(m.dir, name), 'utf8'); } catch { /* 单个读失败不拖累其余 */ }
    }
  }
  return out;
}

// ---------- 启动自检 ----------
// MinGW 工具链对非 ASCII / 含空格路径不可靠：启动前强制校验
function assertPortablePath(p, label) {
  if (!/^[!-~]+$/.test(p)) {   // 仅可见 ASCII 且不含空格（0x21–0x7E）
    logError(`[启动失败] ${label} 含非 ASCII 字符或空格：${p}`);
    logError('请把项目移动到纯 ASCII 且无空格的路径下再启动。');
    process.exit(1);
  }
}
assertPortablePath(ROOT, '项目根目录');
assertPortablePath(WORK_DIR, '编译工作目录');

// 清空编译工作目录（若残留进程占用句柄导致失败，忽略即可——启动清场是尽力而为）
try {
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
} catch { /* 忽略占用 */ }
fs.mkdirSync(WORK_DIR, { recursive: true });

// ---------- gcc / gdb 环境探测（缓存） ----------
function detectTool(bin, missingHint) {
  const ver = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (ver.error || ver.status !== 0) {
    return { available: false, version: null, path: null, error: missingHint };
  }
  const version = (ver.stdout || '').split('\n')[0].trim();
  const where = spawnSync('where', [bin], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  const binPath = where.status === 0 ? (where.stdout || '').split('\n')[0].trim() : null;
  return { available: true, version, path: binPath, error: null };
}

let gccInfo = null;
function detectGcc() {
  return detectTool('gcc', '未找到可用的 gcc，请确认 MinGW 已安装并在 PATH 中');
}

let gdbInfo = null;
function detectGdb() {
  return detectTool('gdb', '未找到可用的 gdb（逐步调试需要），请确认 MinGW 自带 gdb.exe 已安装并在 PATH 中');
}

// ---------- 响应工具 ----------
function sendJson(res, status, obj) {
  if (res.writableEnded || res.destroyed) return;   // 客户端已断开（取消场景），不再写响应
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } });
}

// 收集请求体（限 1MB；API 一律要求 application/json）
function readBody(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    const ct = String(req.headers['content-type'] || '');
    if (!ct.includes('application/json')) {
      reject(Object.assign(new Error('请求体必须为 application/json'), { status: 415 }));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (b) => {
      size += b.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体超过 1MB'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(b);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ---------- 代码校验 ----------
function validateCode(raw) {
  const code = String(raw ?? '');
  if (!code.trim()) return { bad: true, status: 400, code: 'EMPTY_CODE', message: '代码不能为空' };
  if (code.length > 64 * 1024) return { bad: true, status: 413, code: 'CODE_TOO_LARGE', message: '代码超过 64KB' };
  return { bad: false, code };
}

function clamp(n, lo, hi) {
  return Math.min(Math.max(n, lo), hi);
}

// ---------- API 路由 ----------
// 返回 true 表示已处理；未命中由分发层回 404
async function handleApi(req, res, pathname) {
  // 健康检查
  if (req.method === 'GET' && pathname === '/api/health') {
    if (!gccInfo) gccInfo = detectGcc();
    if (!gdbInfo) gdbInfo = detectGdb();
    sendJson(res, 200, {
      ok: true,
      node: process.version,
      gcc: gccInfo,
      gdb: gdbInfo,
      workDir: WORK_DIR,
      queue: queueStats(),
    });
    return true;
  }

  // 题单索引
  if (req.method === 'GET' && pathname === '/api/problems') {
    sendJson(res, 200, { ok: true, ...loadIndex() });
    return true;
  }

  // 浏览器状态的磁盘镜像（笔记 / 草稿）
  if (pathname === '/api/backup') {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, ...readMirror() });
      return true;
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const m = MIRROR[body.kind];
      if (!m) {
        sendError(res, 400, 'BAD_KIND', `kind 只能是 ${Object.keys(MIRROR).join(' / ')}`);
        return true;
      }
      if (!isValidId(body.problemId)) {
        sendError(res, 400, 'BAD_PROBLEM_ID', `题目编号不合法：${body.problemId}`);
        return true;
      }
      const content = String(body.content ?? '');
      if (content.length > MIRROR_MAX) {
        sendError(res, 413, 'CONTENT_TOO_LARGE', `内容超过 ${MIRROR_MAX / 1024}KB`);
        return true;
      }
      await fs.promises.writeFile(path.join(m.dir, `${body.problemId}${m.ext}`), content, 'utf8');
      sendJson(res, 200, { ok: true, kind: body.kind, problemId: body.problemId, bytes: Buffer.byteLength(content) });
      return true;
    }
    sendError(res, 405, 'METHOD_NOT_ALLOWED', `不支持的方法：${req.method}`);
    return true;
  }

  // 题目视图 / 分级内容
  const m = pathname.match(/^\/api\/problems\/([^/]+)(?:\/([^/]+))?$/);
  if (req.method === 'GET' && m) {
    const [, id, part] = m;
    if (!part) {
      sendJson(res, 200, { ok: true, problem: problemView(id) });
      return true;
    }
    if (part === 'hint' || part === 'explain' || part === 'solution') {
      const payload = { ok: true, id, part, content: loadPart(id, part) };
      if (part === 'solution') payload.note = solutionNote(id);
      sendJson(res, 200, payload);
      return true;
    }
    sendError(res, 404, 'PART_NOT_FOUND', `无此内容分区：${part}`);
    return true;
  }

  // 自测运行（编译 + 单次运行，不比对）
  if (req.method === 'POST' && pathname === '/api/run') {
    const body = await readBody(req);
    const v = validateCode(body.code);
    if (v.bad) { sendError(res, v.status, v.code, v.message); return true; }
    const stdin = String(body.stdin ?? '');
    if (stdin.length > 64 * 1024) {
      sendError(res, 413, 'STDIN_TOO_LARGE', '自测输入超过 64KB');
      return true;
    }
    const timeoutMs = clamp(Number(body.timeoutMs) || 3000, 500, 10000);
    const result = await enqueue(() => runSubmission({ workDir: WORK_DIR, code: v.code, stdin, timeoutMs }));
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  // 逐步调试（gdb 单步追踪：每步位置 + 变量；程序输出单独回传）
  if (req.method === 'POST' && pathname === '/api/debug') {
    const body = await readBody(req);
    const v = validateCode(body.code);
    if (v.bad) { sendError(res, v.status, v.code, v.message); return true; }
    const stdin = String(body.stdin ?? '');
    if (stdin.length > 64 * 1024) {
      sendError(res, 413, 'STDIN_TOO_LARGE', '自测输入超过 64KB');
      return true;
    }
    const maxSteps = clamp(Number(body.maxSteps) || MAX_STEPS_DEFAULT, 10, MAX_STEPS_LIMIT);
    const result = await enqueue(() => debugSubmission({ workDir: WORK_DIR, code: v.code, stdin, maxSteps }));
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  // 提交判题（编译 + 全部测试点）
  if (req.method === 'POST' && pathname === '/api/judge') {
    const body = await readBody(req);
    const v = validateCode(body.code);
    if (v.bad) { sendError(res, v.status, v.code, v.message); return true; }
    const problem = loadProblem(body.problemId);   // 非法 id 抛出 400/404，由外层统一处理
    const result = await enqueue(() => judgeSubmission({ workDir: WORK_DIR, problem, code: v.code }));
    sendJson(res, 200, { ok: true, problemId: problem.id, ...result });
    return true;
  }

  return false;
}

// ---------- 静态文件 ----------
function serveStatic(req, res, pathname) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(pathname);
  } catch {
    sendError(res, 400, 'BAD_URL', 'URL 解码失败');
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';

  const filePath = path.resolve(path.join(WEB_DIR, urlPath));
  const webRoot = path.resolve(WEB_DIR) + path.sep;
  if (!filePath.startsWith(webRoot)) {
    sendError(res, 403, 'FORBIDDEN', '路径越界');
    return;
  }

  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    sendError(res, 404, 'NOT_FOUND', '资源不存在');
    return;
  }
  if (!st.isFile()) {
    sendError(res, 404, 'NOT_FOUND', '资源不存在');
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-cache',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

// ---------- 请求分发 ----------
const server = http.createServer(async (req, res) => {
  try {
    // Host 白名单：防 DNS rebinding / 跨站直连
    const host = String(req.headers.host || '');
    const allowed = [`${HOST}:${PORT}`, `localhost:${PORT}`];
    if (!allowed.includes(host)) {
      sendError(res, 403, 'BAD_HOST', `仅允许通过 http://${HOST}:${PORT} 访问（当前 Host: ${host}）`);
      return;
    }

    const pathname = new URL(req.url, `http://${HOST}`).pathname;

    if (pathname.startsWith('/api/')) {
      // 客户端断开（刷新 / 点取消）→ 杀掉正在跑的判题进程
      res.on('close', () => {
        if (!res.writableEnded) requestCancel();
      });
      const hit = await handleApi(req, res, pathname);
      if (!hit) sendError(res, 404, 'API_NOT_FOUND', `无此接口：${req.method} ${pathname}`);
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
      return;
    }
    sendError(res, 405, 'METHOD_NOT_ALLOWED', `不支持的请求方法：${req.method}`);
  } catch (err) {
    if (!res.headersSent) sendError(res, err.status || 500, 'INTERNAL', err.message || '服务器内部错误');
    else res.destroy();
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logError(`[启动失败] 端口 ${PORT} 已被占用——可能已有一个 c-trainer 在运行。`);
    logError(`请先关闭旧实例，或直接打开：http://${HOST}:${PORT}`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  if (!gccInfo) gccInfo = detectGcc();
  if (!gdbInfo) gdbInfo = detectGdb();
  log(`c-trainer 已启动： http://${HOST}:${PORT}`);
  log(`gcc: ${gccInfo.available ? gccInfo.version : '⚠ 未检测到 gcc！'}`);
  log(`gdb: ${gdbInfo.available ? gdbInfo.version : '⚠ 未检测到 gdb（逐步调试不可用）'}`);
  log('（Ctrl+C 退出）');
  if (OPEN_BROWSER) {
    spawnSync('cmd', ['/c', 'start', '', `http://${HOST}:${PORT}`], { windowsHide: true });
  }
});
