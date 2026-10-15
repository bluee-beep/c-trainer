// ==================== c-trainer 单页应用 ====================
import { api } from './api.js';
import { loadStore, saveStore, exportStore, importStore, resetStore } from './storage.js';
import { createEditor } from './editor.js';
import { renderMarkdown } from './markdown.js';
import { renderDiffHTML } from './diffview.js';

// ---------- 全局状态 ----------
const app = document.getElementById('app');
const topProgress = document.getElementById('top-progress');
const topHealth = document.getElementById('top-health');
const toastEl = document.getElementById('toast');

const store = loadStore();
let indexCache = null;
let indexPromise = null;     // /api/problems 的在途请求
let currentCtrl = null;      // 在途判题/自测的 AbortController
let editorRef = null;        // 当前编辑器实例

const STARTER = '#include <stdio.h>\n\nint main()\n{\n    \n    return 0;\n}\n';

const VLABEL = {
  AC: '通过', WA: '答案错误', TLE: '运行超时', RE: '运行错误',
  CE: '编译错误', OLE: '输出超限', OK: '运行正常', CANCELLED: '已取消',
};

// ---------- 工具 ----------
const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function toast(msg, kind = 'ok') {
  toastEl.textContent = msg;
  toastEl.className = `show ${kind}`;
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => { toastEl.className = ''; }, 2600);
}

function errorBox(err) {
  return el('div', 'error-box', `⚠ ${err.message || err}`);
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ---------- 磁盘镜像（state/notes|drafts）----------
// localStorage 是唯一真源，磁盘只是"重装浏览器后能捡回来"的备份：写失败不打断作答，只影响能否捡回。
async function mirrorToDisk(kind, id, content) {
  try {
    await api('/api/backup', { method: 'POST', body: { kind, problemId: id, content }, timeoutMs: 5000 });
    return null;                 // null = 落盘成功
  } catch (e) {
    return e.message || '写入失败';
  }
}

// 用镜像补本地空缺：只补「键不存在」的，刻意清空的笔记不该被复活
function restoreMirror(data) {
  const added = { notes: 0, drafts: 0 };
  for (const kind of Object.keys(added)) {
    for (const [id, text] of Object.entries(data[kind] || {})) {
      if (store[kind][id] === undefined) { store[kind][id] = text; added[kind]++; }
    }
  }
  return added;
}

// ---------- 启动：环境检测 ----------
async function initHealth() {
  try {
    const d = await api('/api/health');
    if (d.gcc.available) {
      const vm = d.gcc.version.match(/(\d+\.\d+\.\d+)\s*$/);
      topHealth.textContent = `● gcc ${vm ? vm[1] : '可用'}`;
      topHealth.className = 'top-chip ok';
      topHealth.title = d.gcc.version + (d.gdb?.available ? `\ngdb: ${d.gdb.version}` : '\n⚠ 未检测到 gdb（逐步调试不可用）');
    } else {
      topHealth.textContent = '⚠ 未检测到 gcc';
      topHealth.className = 'top-chip bad';
      topHealth.title = d.gcc.error || '';
    }
  } catch (e) {
    topHealth.textContent = '⚠ 服务不可用';
    topHealth.className = 'top-chip bad';
  }
}

// ---------- 题单索引（进度与上下题导航共用同一份缓存） ----------
// 并发调用共享同一个在途请求；失败后允许下次重试
function loadIndex() {
  if (!indexCache) {
    indexPromise ??= api('/api/problems')
      .then((d) => (indexCache = d))
      .catch((e) => { indexPromise = null; throw e; });
  }
  return indexPromise;
}

// 扁平题序 = 章节顺序，也就是「上一题 / 下一题」的顺序
function flatProblems() {
  return indexCache ? indexCache.chapters.flatMap((c) => c.problems) : [];
}

// 相邻题；索引不可用或该题不在索引中时返回 null（本页就不显示导航）
function neighborsOf(id) {
  const all = flatProblems();
  const i = all.findIndex((p) => p.id === id);
  if (i < 0) return null;
  return { prev: all[i - 1] ?? null, next: all[i + 1] ?? null };
}

// ---------- 进度 ----------
async function refreshProgress() {
  try { await loadIndex(); } catch { return; }
  const all = flatProblems();
  const totalScore = all.reduce((n, p) => n + p.score, 0);
  const passed = all.filter((p) => store.passed[p.id]);
  const passedScore = passed.reduce((n, p) => n + p.score, 0);
  topProgress.textContent = `已通过 ${passed.length}/${all.length} · ${passedScore}/${totalScore} 分`;
}

// ---------- 路由 ----------
function route() {
  if (currentCtrl) { currentCtrl.abort(); currentCtrl = null; }
  editorRef = null;
  window.scrollTo(0, 0);        // 换页一律从头看起（换题后停在页尾会很困惑）
  const h = location.hash || '#/';
  if (h.startsWith('#/p/')) renderProblem(h.slice(4));
  else renderList();
}

window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', () => { if (currentCtrl) currentCtrl.abort(); });

// ==================== 题单页 ====================
function statusOf(pid) {
  if (store.passed[pid]) return { key: 'passed', label: '已通过' };
  if (store.unlocked[pid]?.solution) return { key: 'peeked', label: '看过答案' };
  if ((store.attempts[pid] || 0) > 0 || (store.drafts[pid] || '').trim()) return { key: 'tried', label: '尝试过' };
  return { key: 'new', label: '未做' };
}

async function renderList() {
  app.innerHTML = '';
  try { await loadIndex(); } catch (e) { app.appendChild(errorBox(e)); return; }
  refreshProgress();

  // 汇总行：进度条 + 操作按钮
  const all = flatProblems();
  const passedN = all.filter((p) => store.passed[p.id]).length;
  const summary = el('div', 'list-summary');
  const bar = el('div', 'progressbar');
  const fill = el('i');
  fill.style.width = `${Math.round((passedN / all.length) * 100)}%`;
  bar.appendChild(fill);
  summary.appendChild(bar);
  const actions = el('div', 'list-actions');
  const btnExport = el('button', null, '导出进度');
  btnExport.onclick = () => exportStore(store);
  const btnImport = el('button', null, '导入进度');
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json';
  fileInput.style.display = 'none';
  fileInput.onchange = async () => {
    if (!fileInput.files[0]) return;
    try {
      const data = await importStore(fileInput.files[0]);
      Object.keys(store).forEach((k) => delete store[k]);
      Object.assign(store, data);
      saveStore(store);
      toast('进度已导入');
      route();
    } catch (e) { toast(e.message, 'bad'); }
    fileInput.value = '';
  };
  btnImport.onclick = () => fileInput.click();
  const btnRestore = el('button', null, '从磁盘恢复');
  btnRestore.title = '把 state/notes、state/drafts 里的内容补回本地（只补本地没有的条目，不覆盖现有内容）';
  btnRestore.onclick = async () => {
    btnRestore.disabled = true;
    try {
      const added = restoreMirror(await api('/api/backup'));
      if (added.notes + added.drafts > 0) {
        saveStore(store);
        toast(`已从磁盘补回：笔记 ${added.notes} 条、草稿 ${added.drafts} 份`);
        route();
      } else {
        toast('本地没有空缺，无需补回');
      }
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      btnRestore.disabled = false;
    }
  };
  const btnReset = el('button', 'danger', '重置');
  btnReset.onclick = () => {
    if (!confirm('重置会清空全部草稿、解锁记录与通过记录，确定？')) return;
    resetStore();
    Object.keys(store).forEach((k) => delete store[k]);
    Object.assign(store, loadStore());
    toast('已重置');
    route();
  };
  actions.append(btnExport, btnImport, btnRestore, btnReset, fileInput);
  summary.appendChild(actions);
  app.appendChild(summary);

  for (const ch of indexCache.chapters) {
    const sec = el('section', 'chapter');
    sec.appendChild(el('h2', null, ch.title));
    for (const p of ch.problems) {
      const st = statusOf(p.id);
      const row = el('a', 'problem-row');
      row.href = `#/p/${p.id}`;
      row.appendChild(el('span', 'pid', p.id));
      row.appendChild(el('span', 'title', p.title));
      // 顺序即对齐契约：笔记标必须排在分数之前（每行是独立 grid，宽度按行各算；
      // 标在分数之后会把「有笔记」行的分数列整体挤左——配合 CSS 的固定列宽，竖向才齐）
      const note = (store.notes[p.id] || '').trim();
      const mark = el('span', 'note-mark', note ? '📝' : '');
      if (note) mark.title = '写过笔记';
      row.appendChild(mark);
      row.appendChild(el('span', 'score', `${p.score} 分`));
      row.appendChild(el('span', `badge ${st.key === 'new' ? '' : st.key}`, st.label));
      sec.appendChild(row);
    }
    app.appendChild(sec);
  }
}

// ==================== 上下题导航 ====================
// 一侧链接：箭头 + 方向词 + 相邻题号与标题（标题由 CSS 决定是否显示）
function pagerLink(p, dir) {
  const isPrev = dir === 'prev';
  const a = el('a', `pager-link ${dir}${p ? '' : ' off'}`);
  if (p) a.href = `#/p/${p.id}`;
  a.title = p ? `${p.id} ${p.title}` : (isPrev ? '已经是第一题了' : '已经是最后一题了');
  a.append(
    el('span', 'pager-arrow', isPrev ? '‹' : '›'),
    el('span', 'pager-label', isPrev ? '上一题' : '下一题'),
    el('span', 'pager-title', p ? `${p.id} ${p.title}` : ''),
  );
  return a;
}

// 没有相邻题的一侧渲染为置灰占位，两侧布局不跳动
function pager(prev, next) {
  const nav = el('nav', 'pager');
  nav.append(pagerLink(prev, 'prev'), pagerLink(next, 'next'));
  return nav;
}

// ==================== 题目页 ====================
async function renderProblem(id) {
  app.innerHTML = '';
  let p;
  try {
    ({ problem: p } = await api(`/api/problems/${encodeURIComponent(id)}`));
  } catch (e) { app.appendChild(errorBox(e)); return; }

  // 题单索引只服务上下题导航；拉取失败则不显示导航，不影响本题作答
  await loadIndex().catch(() => {});
  const nav = neighborsOf(id);

  // ---- 页头 ----
  const head = el('div', 'problem-head');
  const back = el('a', 'back-link', '← 题单');
  back.href = '#/';
  head.appendChild(back);
  head.appendChild(el('h1', null, `${p.id} ${p.title}`));
  const metaParts = [`${p.score} 分`, `PTA 限时 ${p.origin.timeLimitMs} ms`, `本地超时 ${p.judge.timeoutMs} ms`];
  if (p.origin.author) metaParts.push(p.origin.author);
  head.appendChild(el('span', 'meta', metaParts.join(' · ')));
  const st = statusOf(p.id);
  if (st.key === 'passed') {
    const b = el('span', 'badge passed', '已通过');
    b.id = 'head-status';
    head.appendChild(b);
  }
  if (nav) head.appendChild(pager(nav.prev, nav.next));   // 页头导航：靠右
  app.appendChild(head);

  // ---- 布局 ----
  const layout = el('div', 'problem-layout');
  const left = el('section', 'panel');
  const right = el('section', 'workbench');
  layout.append(left, right);
  app.appendChild(layout);

  // ---- 左：题面 ----
  renderStatement(left, p);

  // ---- 右：工作台 ----
  renderWorkbench(right, p);

  // ---- 我的笔记（常驻展开，先于可折叠的解锁卡片）----
  renderNotes(p);

  // ---- 解锁区 ----
  renderUnlock(p);

  // ---- 页尾导航：做完一题顺势进入下一题（带题号与标题） ----
  if (nav) app.appendChild(pager(nav.prev, nav.next));
}

function renderStatement(panel, p) {
  panel.appendChild(el('h3', null, '题目'));
  for (const s of p.statement) {
    if (s.type === 'label') panel.appendChild(el('div', 'stmt-label', s.text));
    else if (s.type === 'pre') panel.appendChild(el('pre', 'stmt-pre', s.text));
    else panel.appendChild(el('p', 'stmt-p', s.text));
  }
  if (p.samples.length) {
    panel.appendChild(el('div', 'stmt-label', '样例：'));
    p.samples.forEach((s, i) => {
      const box = el('div', 'sample-box');
      const head = el('div', 'sample-head');
      head.appendChild(el('span', null, s.label || `样例 ${i + 1}`));
      const fillBtn = el('button', null, '填入自测');
      fillBtn.onclick = () => {
        const area = $('#selftest-area');
        if (area) { area.value = s.input.replace(/\n$/, ''); toast('已填入自测输入'); }
      };
      head.appendChild(fillBtn);
      const body = el('div', 'sample-body');
      body.appendChild(el('div', 'io-label', '输入'));
      body.appendChild(el('pre', null, s.input.replace(/\n$/, '')));
      body.appendChild(el('div', 'io-label', '输出'));
      body.appendChild(el('pre', null, s.expected.replace(/\n$/, '')));
      box.append(head, body);
      panel.appendChild(box);
    });
  }
  panel.appendChild(el('div', 'limits-line',
    `PTA 标注：${p.origin.timeLimitMs} ms / ${p.origin.memoryLimitKb} kB · 出题：${p.origin.author || '（原文未署名）'}`));
  if (p.warnings?.length) {
    panel.appendChild(el('div', 'limits-line', `注：${p.warnings.join('；')}`));
  }
}

// ---------- 工作台（编辑器 + 自测 + 判题） ----------
function renderWorkbench(root, p) {
  const id = p.id;

  // 工具条
  const bar = el('div', 'workbar');
  const btnRun = el('button', null, '自测运行');
  const btnJudge = el('button', 'primary', '提交判题');
  const btnDebug = el('button', null, '逐步调试');
  btnDebug.title = '用「自测输入」作为 stdin 在 gdb 里逐条语句执行：每一步显示停在哪一行、各变量当前是多少（最多 500 步）';
  const btnCancel = el('button', 'danger', '取消');
  btnCancel.style.display = 'none';
  const spacer = el('span', 'spacer');
  const btnDownload = el('button', null, '下载 .c');
  btnDownload.onclick = () => {
    const blob = new Blob([editorRef.getValue()], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${id}.c`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  bar.append(btnRun, btnJudge, btnDebug, btnCancel, spacer, btnDownload);
  root.appendChild(bar);

  // 编辑器
  const shell = el('div', 'editor-shell');
  root.appendChild(shell);
  const draft = store.drafts[id];
  const saveDraft = debounce((v) => {
    store.drafts[id] = v;
    saveStore(store);
    mirrorToDisk('drafts', id, v);
  }, 600);
  editorRef = createEditor(shell, {
    value: draft !== undefined ? draft : STARTER,
    onChange: saveDraft,
  });

  // 自测输入
  const selftest = el('div', 'selftest');
  const stHead = el('div', 'selftest-head');
  stHead.appendChild(el('span', 'io-label', '自测输入（stdin）'));
  selftest.appendChild(stHead);
  const stArea = el('textarea');
  stArea.id = 'selftest-area';
  stArea.spellcheck = false;
  stArea.value = p.samples[0]?.input?.replace(/\n$/, '') ?? '';
  selftest.appendChild(stArea);
  root.appendChild(selftest);

  // 结果面板
  const result = el('div', 'result-panel panel');
  root.appendChild(result);

  const setBusy = (busy) => {
    btnRun.disabled = !!busy;
    btnJudge.disabled = !!busy;
    btnDebug.disabled = !!busy;
    btnCancel.style.display = busy ? '' : 'none';
  };

  btnCancel.onclick = () => { if (currentCtrl) currentCtrl.abort(); };

  // ---- 自测运行 ----
  btnRun.onclick = async () => {
    setBusy('run');
    result.className = 'result-panel panel show';
    result.innerHTML = '<div class="result-summary"><span class="spinner"></span> 编译并运行中…</div>';
    const ctrl = new AbortController();
    currentCtrl = ctrl;
    try {
      const d = await api('/api/run', {
        method: 'POST',
        body: { code: editorRef.getValue(), stdin: stArea.value, timeoutMs: 5000 },
        timeoutMs: 60000,
        signal: ctrl.signal,
      });
      renderRunResult(result, d, p);
    } catch (e) {
      result.innerHTML = '';
      result.appendChild(errorBox(e));
    } finally {
      setBusy(null);
      if (currentCtrl === ctrl) currentCtrl = null;
    }
  };

  // ---- 提交判题 ----
  btnJudge.onclick = async () => {
    store.attempts[id] = (store.attempts[id] || 0) + 1;
    saveStore(store);
    setBusy('judge');
    result.className = 'result-panel panel show';
    result.innerHTML = '<div class="result-summary"><span class="spinner"></span> 正在编译并逐个测试点运行…</div>';
    const ctrl = new AbortController();
    currentCtrl = ctrl;
    try {
      const d = await api('/api/judge', {
        method: 'POST',
        body: { problemId: id, code: editorRef.getValue() },
        timeoutMs: 180000,
        signal: ctrl.signal,
      });
      renderJudgeResult(result, d, p);
      if (d.verdict === 'AC') {
        const first = !store.passed[id];
        store.passed[id] = { at: Date.now(), points: `${d.summary.passed}/${d.summary.total}` };
        saveStore(store);
        refreshProgress();
        if (!document.getElementById('head-status')) {
          const head = document.querySelector('.problem-head');
          if (head) {
            const b = el('span', 'badge passed', '已通过');
            b.id = 'head-status';
            head.appendChild(b);
          }
        }
        toast(first ? '🎉 全部通过！' : '又通过一次 ✓');
        showAcBanner(result, store.unlocked[id]?.explain);
      }
    } catch (e) {
      result.innerHTML = '';
      result.appendChild(errorBox(e));
    } finally {
      setBusy(null);
      if (currentCtrl === ctrl) currentCtrl = null;
    }
  };

  // ---- 逐步调试（gdb 单步追踪：看每一步算出来是什么）----
  btnDebug.onclick = async () => {
    setBusy('debug');
    result.className = 'result-panel panel show';
    result.innerHTML = '<div class="result-summary"><span class="spinner"></span> 正在逐步执行（gdb 单步追踪）…</div>';
    const ctrl = new AbortController();
    currentCtrl = ctrl;
    try {
      const d = await api('/api/debug', {
        method: 'POST',
        body: { code: editorRef.getValue(), stdin: stArea.value },
        timeoutMs: 120000,
        signal: ctrl.signal,
      });
      renderDebugResult(result, d);
    } catch (e) {
      result.innerHTML = '';
      result.appendChild(errorBox(e));
    } finally {
      setBusy(null);
      if (currentCtrl === ctrl) currentCtrl = null;
    }
  };
}

// ---------- 结果渲染：自测 ----------
function lintHTML(lint) {
  if (!lint?.length) return '';
  const items = lint.map((h) => `<li><span class="ln">L${h.line}</span>${esc(h.message)}</li>`).join('');
  return `<div class="lint-banner"><div class="lint-title">⚠ PTA 可移植性提示（不影响本地运行）</div><ul style="margin:.2rem 0 0 1.1rem;padding:0">${items}</ul></div>`;
}

function renderRunResult(root, d, p) {
  root.innerHTML = '';
  const sum = el('div', 'result-summary');
  if (!d.compile.ok) {
    sum.innerHTML = `<span class="verdict-badge v-CE">编译错误</span><span class="muted">编译用时 ${d.compile.ms} ms</span>`;
    root.appendChild(sum);
    const diag = el('div', 'diag', d.compile.diagnostics || '（无诊断信息）');
    root.appendChild(diag);
    root.insertAdjacentHTML('beforeend', lintHTML(d.lint));
    return;
  }
  const r = d.run;
  if (!r) {   // 客户端断开/取消
    sum.innerHTML = '<span class="verdict-badge v-CANCELLED">已取消</span>';
    root.appendChild(sum);
    return;
  }
  sum.innerHTML = `<span class="verdict-badge v-${r.verdict}">${VLABEL[r.verdict] || r.verdict}</span>
    <span class="muted">自测 · 编译 ${d.compile.ms} ms${d.compile.warningCount ? `（${d.compile.warningCount} 个警告）` : ''} · 实测 ${r.wallMs} ms（净 ${r.netMs} ms）· PTA 标注 ${p.origin.timeLimitMs} ms</span>`;
  root.appendChild(sum);
  if (d.compile.diagnostics) root.appendChild(el('div', 'diag', d.compile.diagnostics));
  if (r.reason) root.appendChild(el('div', 'diag', r.reason));
  root.appendChild(el('div', 'io-label', `程序输出（stdout，${r.stdoutBytes} 字节${r.stdoutTruncated ? '，已截断' : ''}）`));
  const out = el('pre', 'out-ok', r.stdout === '' ? '（无输出）' : r.stdout);
  root.appendChild(out);
  if (r.stderr) {
    root.appendChild(el('div', 'io-label', '程序错误流（stderr，不参与判题）'));
    root.appendChild(el('pre', 'diag', r.stderr));
  }
  root.insertAdjacentHTML('beforeend', lintHTML(d.lint));
}

// ---------- 结果渲染：逐步调试 ----------
const DEBUG_END = {
  exit: ['v-OK', '运行结束'],
  crash: ['v-RE', '程序崩溃'],
  truncated: ['v-OLE', '追踪截断'],
  timeout: ['v-TLE', '调试超时'],
  cancelled: ['v-CANCELLED', '已取消'],
  error: ['v-CANCELLED', '未能调试'],
};

function renderDebugResult(root, d) {
  root.innerHTML = '';
  const sum = el('div', 'result-summary');
  if (!d.compile.ok) {
    sum.innerHTML = `<span class="verdict-badge v-CE">编译错误</span><span class="muted">调试版编译用时 ${d.compile.ms} ms</span>`;
    root.appendChild(sum);
    root.appendChild(el('div', 'diag', d.compile.diagnostics || '（无诊断信息）'));
    root.insertAdjacentHTML('beforeend', lintHTML(d.lint));
    return;
  }

  const [cls, label] = DEBUG_END[d.end] || ['v-CANCELLED', d.end];
  sum.innerHTML = `<span class="verdict-badge ${cls}">${label}</span>
    <span class="muted">追踪 ${d.stepCount} 步 · 编译 ${d.compile.ms} ms${d.compile.warningCount ? `（${d.compile.warningCount} 个警告）` : ''} · 调试用时 ${d.ms} ms</span>`;
  root.appendChild(sum);
  if (d.endNote) {
    const bad = d.end === 'crash' || d.end === 'timeout';
    root.appendChild(el('div', `debug-note${bad ? ' bad' : ''}`, d.endNote));
  }
  if (d.rawTail) root.appendChild(el('div', 'diag', d.rawTail));
  if (d.compile.diagnostics) root.appendChild(el('div', 'diag', `编译警告：\n${d.compile.diagnostics}`));

  // 程序输出（gdb 会话中被重定向到文件、单独读回；程序未正常结束时缓冲可能未刷盘）
  const pending = d.end === 'truncated' || d.end === 'timeout' || d.end === 'crash';
  const emptyNote = pending ? '（无输出：程序未正常结束，stdout 缓冲可能未写盘）' : '（无输出）';
  root.appendChild(el('div', 'io-label', `程序输出（stdout${d.stdoutTruncated ? '，已截断' : ''}）`));
  root.appendChild(el('pre', 'out-ok', d.stdout === '' ? emptyNote : d.stdout));

  // 逐步追踪：每步 = 位置 + 源码行 + 当前变量（与上一步不同的变量标蓝，一眼看见「算出了什么」）
  const hasRep = d.steps.some((s) => (s.repeat || 1) > 1);
  root.appendChild(el('div', 'io-label',
    `逐步追踪（${d.stepCount} 步${hasRep ? '，连续重复的状态已合并' : ''}；蓝色 = 与上一步相比发生变化）`));
  const trace = el('div', 'trace');
  let prev = null;
  for (const s of d.steps) {
    const step = el('div', `trace-step${s.note ? ' crash' : ''}`);
    const where = s.line ? `main.c:${s.line}` : (s.func ? `${s.func}()（库函数内部，无源码行）` : '未知位置');
    const head = el('div', 'trace-head', `第 ${s.n} 步 · ${s.func ? `${s.func}() · ` : ''}${where}`);
    if ((s.repeat || 1) > 1) head.appendChild(el('span', 'trace-rep', ` ×${s.repeat}`));
    step.appendChild(head);
    if (s.text) step.appendChild(el('div', 'trace-src', s.text));
    const vars = el('div', 'trace-vars');
    if (!s.vars.length) {
      vars.appendChild(el('span', null, '（此位置无可见变量）'));
    } else {
      const cur = new Map();
      for (const v of s.vars) {
        cur.set(v.name, v.value);
        const span = el('span', prev && prev.get(v.name) !== v.value ? 'chg' : '');
        span.textContent = `${v.name} = ${v.value}`;
        vars.appendChild(span);
      }
      prev = cur;   // 无变量的位置不重置基线（回到 main 时不该全标蓝）
    }
    step.appendChild(vars);
    if (s.note) step.appendChild(el('div', 'trace-note', `⚠ ${s.note}`));
    trace.appendChild(step);
  }
  root.appendChild(trace);
  root.insertAdjacentHTML('beforeend', lintHTML(d.lint));
}

// ---------- 结果渲染：判题 ----------
function renderJudgeResult(root, d, p) {
  root.innerHTML = '';
  const sum = el('div', 'result-summary');
  const total = d.summary.total;
  const timeNote = `用时 ${d.summary.totalMs} ms（含编译 ${d.compile.ms} ms 与每题测试开销，baseline ≈ ${d.baselineMs ?? 0} ms）`;
  sum.innerHTML = `<span class="verdict-badge v-${d.verdict}">${VLABEL[d.verdict] || d.verdict}</span>
    <span class="muted">通过 ${d.summary.passed}/${total} 个测试点 · ${timeNote}</span>`;
  root.appendChild(sum);

  if (!d.compile.ok) {
    root.appendChild(el('div', 'diag', d.compile.diagnostics || '（无诊断信息）'));
    root.insertAdjacentHTML('beforeend', lintHTML(d.lint));
    return;
  }
  if (d.compile.diagnostics) root.appendChild(el('div', 'diag', `编译警告：\n${d.compile.diagnostics}`));

  const list = el('div');
  for (const pt of d.points) {
    const row = el('div', `point-row${pt.verdict === 'AC' ? '' : ' fail'}`);
    const label = el('span', 'plabel', `${pt.label}${pt.note ? ` · ${pt.note}` : ''}`);
    row.appendChild(label);
    row.appendChild(el('span', 'ptime', `实测 ${pt.wallMs} ms · 净 ${pt.netMs} ms`));
    row.appendChild(el('span', `verdict-badge v-${pt.verdict}`, VLABEL[pt.verdict] || pt.verdict));
    list.appendChild(row);

    if (pt.verdict !== 'AC') {
      const det = el('div', 'point-detail');
      let html = '';
      if (pt.reason) html += `<div class="io-label">判定原因</div><pre>${esc(pt.reason)}</pre>`;
      html += `<div class="io-label">输入${pt.inputTruncated ? '（截断）' : ''}</div><pre>${esc(pt.input ?? '')}</pre>`;
      html += `<div class="io-label">期望输出${pt.expectedTruncated ? '（截断）' : ''}</div><pre>${esc(pt.expected ?? '')}</pre>`;
      html += `<div class="io-label">实际输出${pt.actualTruncated ? '（截断）' : ''}</div><pre>${esc(pt.actual ?? '')}</pre>`;
      if (pt.stderr) html += `<div class="io-label">stderr</div><pre>${esc(pt.stderr)}</pre>`;
      if (pt.diff) html += `<div class="io-label">逐行对比</div>${renderDiffHTML(pt.diff)}`;
      det.innerHTML = html;
      list.appendChild(det);
      row.onclick = () => det.classList.toggle('open');
    }
  }
  root.appendChild(list);
  root.insertAdjacentHTML('beforeend', lintHTML(d.lint));
}

function showAcBanner(root, seenExplain) {
  if (seenExplain) return;
  const b = el('div', 'hint-banner', '🎉 全部测试点通过！推荐继续打开下方「完整讲解」对照复盘——看看自己的思路和易错点清单是否都覆盖了。');
  root.appendChild(b);
}

// ==================== 我的笔记 ====================
// 每题一块：易错点、卡壳的坑、复盘反思。默认收起（页面干净），点标题行或按钮展开。
// 输入即入内存，停顿或失焦即落盘。
function renderNotes(p) {
  const id = p.id;
  const wrap = el('section', 'notes');
  const head = el('div', 'notes-head');
  const left = el('div');
  left.appendChild(el('div', 't', '📝 我的笔记'));
  left.appendChild(el('div', 'd', '易错点、卡壳的坑、下次怎么避开——随手写，自动保存'));
  const status = el('span', 'notes-status', '');
  const btn = el('button', null, '显示');
  head.append(left, status, btn);

  const body = el('div', 'notes-body');
  const area = el('textarea', 'notes-area');
  area.spellcheck = false;
  area.value = store.notes[id] || '';
  body.appendChild(area);
  wrap.append(head, body);

  let open = false;   // 默认收起：题做得越多，笔记越不该占地方
  const applyOpen = (v) => {
    open = v;
    body.classList.toggle('open', open);
    btn.textContent = open ? '收起' : '显示';
  };
  const toggle = () => applyOpen(!open);
  btn.onclick = toggle;
  head.onclick = (e) => { if (!e.target.closest('button')) toggle(); };   // 点标题行也能开合

  const flush = async () => {
    saveStore(store);
    const err = await mirrorToDisk('notes', id, area.value);
    status.textContent = err ? '已存浏览器（未落盘）' : '已保存 ✓';
    status.title = err ? `磁盘镜像写入失败：${err}` : '已同步到 state/notes/';
  };
  const flushLater = debounce(flush, 600);
  area.addEventListener('input', () => {
    store.notes[id] = area.value;     // 先进内存：此刻换题/关页也不丢内容
    status.textContent = '保存中…';
    flushLater();
  });
  area.addEventListener('blur', flush);   // 点到别处就落盘，不等防抖

  app.appendChild(wrap);
}

// ==================== 解锁区 ====================
function renderUnlock(p) {
  const id = p.id;
  const wrap = el('section', 'unlock');

  wrap.appendChild(unlockCard({
    id, p, part: 'hint', title: '💡 思路提示',
    desc: '卡住的时候看一眼——只说方向，不剧透实现',
    available: p.content.hintAvailable, render: 'markdown',
  }));
  wrap.appendChild(unlockCard({
    id, p, part: 'explain', title: '📖 完整讲解',
    desc: '做完再对照：核心思想、关键陷阱、易错点、参考代码点评',
    available: p.content.explainAvailable, render: 'markdown',
  }));
  wrap.appendChild(unlockCard({
    id, p, part: 'solution', title: '🧾 参考代码',
    desc: '强烈建议先自己写出来再看',
    available: p.content.solutionAvailable, render: 'code',
    confirmText: '看参考代码的收获远小于自己写一遍——确定现在就看吗？',
  }));

  app.appendChild(wrap);
}

function unlockCard({ id, p, part, title, desc, available, render, confirmText }) {
  const card = el('div', 'unlock-card');
  const head = el('div', 'unlock-head');
  const left = el('div');
  left.appendChild(el('div', 't', title));
  left.appendChild(el('div', 'd', desc));
  const btn = el('button', null, '显示');
  head.append(left, btn);
  const body = el('div', 'unlock-body');
  card.append(head, body);
  head.onclick = (e) => { if (!e.target.closest('button')) btn.click(); };   // 光标已是手型，点标题行就该开合

  let unlocked = !!store.unlocked[id]?.[part];
  let opened = unlocked;

  const loadAndShow = async () => {
    btn.disabled = true;
    btn.textContent = '加载中…';
    try {
      const d = await api(`/api/problems/${encodeURIComponent(id)}/${part}`);
      body.innerHTML = '';
      if (render === 'code') {
        if (d.note) body.appendChild(el('p', null, `说明：${d.note}`));
        body.appendChild(el('pre', 'stmt-pre', d.content));
      } else {
        const md = el('div', 'md');
        md.innerHTML = renderMarkdown(d.content);
        body.appendChild(md);
      }
      body.classList.add('open');
      if (!store.unlocked[id]) store.unlocked[id] = {};
      store.unlocked[id][part] = true;
      saveStore(store);
      unlocked = true;   // 本次会话内不再重复确认
      btn.textContent = '收起';
      btn.disabled = false;
    } catch (e) {
      body.innerHTML = '';
      body.appendChild(errorBox(e));
      body.classList.add('open');
      btn.textContent = '重试';
      btn.disabled = false;
    }
  };

  btn.onclick = async () => {
    if (body.classList.contains('open')) {
      body.classList.remove('open');
      btn.textContent = '显示';
      opened = false;
      return;
    }
    // 二次确认（仅首次，且仅在未通过时）——通过之后看参考代码是复盘，不再拦
    if (!unlocked && confirmText && !opened && !store.passed[id]) {
      body.innerHTML = '';
      const row = el('div', 'confirm-row');
      row.appendChild(el('span', null, `⚠ ${confirmText}`));
      const yes = el('button', 'danger', '确定，看');
      const no = el('button', null, '再想想');
      no.onclick = () => { body.classList.remove('open'); btn.textContent = '显示'; };
      yes.onclick = () => loadAndShow();
      row.append(yes, no);
      body.appendChild(row);
      body.classList.add('open');
      btn.textContent = '收起';
      opened = true;
      return;
    }
    if (unlocked) {   // 已解锁过：直接显示，无需再请求
      const d = await api(`/api/problems/${encodeURIComponent(id)}/${part}`).catch(() => null);
      if (d) {
        body.innerHTML = '';
        if (render === 'code') {
          if (d.note) body.appendChild(el('p', null, `说明：${d.note}`));
          body.appendChild(el('pre', 'stmt-pre', d.content));
        } else {
          const md = el('div', 'md');
          md.innerHTML = renderMarkdown(d.content);
          body.appendChild(md);
        }
      }
      body.classList.add('open');
      btn.textContent = '收起';
      return;
    }
    loadAndShow();
  };

  if (unlocked) {
    // 已解锁过：默认收起，点击时加载
    btn.textContent = '显示';
  }
  return card;
}

// ==================== 启动 ====================
initHealth();
refreshProgress();
route();
