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

// ---------- 启动：环境检测 ----------
async function initHealth() {
  try {
    const d = await api('/api/health');
    if (d.gcc.available) {
      const vm = d.gcc.version.match(/(\d+\.\d+\.\d+)\s*$/);
      topHealth.textContent = `● gcc ${vm ? vm[1] : '可用'}`;
      topHealth.className = 'top-chip ok';
      topHealth.title = d.gcc.version;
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

// ---------- 进度 ----------
async function refreshProgress() {
  if (!indexCache) {
    try { indexCache = await api('/api/problems'); } catch { return; }
  }
  const all = indexCache.chapters.flatMap((c) => c.problems);
  const totalScore = all.reduce((n, p) => n + p.score, 0);
  const passed = all.filter((p) => store.passed[p.id]);
  const passedScore = passed.reduce((n, p) => n + p.score, 0);
  topProgress.textContent = `已通过 ${passed.length}/${all.length} · ${passedScore}/${totalScore} 分`;
}

// ---------- 路由 ----------
function route() {
  if (currentCtrl) { currentCtrl.abort(); currentCtrl = null; }
  editorRef = null;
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
  if (!indexCache) {
    try { indexCache = await api('/api/problems'); } catch (e) { app.appendChild(errorBox(e)); return; }
  }
  refreshProgress();

  // 汇总行：进度条 + 操作按钮
  const all = indexCache.chapters.flatMap((c) => c.problems);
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
  const btnReset = el('button', 'danger', '重置');
  btnReset.onclick = () => {
    if (!confirm('重置会清空全部草稿、解锁记录与通过记录，确定？')) return;
    resetStore();
    Object.keys(store).forEach((k) => delete store[k]);
    Object.assign(store, loadStore());
    toast('已重置');
    route();
  };
  actions.append(btnExport, btnImport, btnReset, fileInput);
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
      row.appendChild(el('span', 'score', `${p.score} 分`));
      row.appendChild(el('span', `badge ${st.key === 'new' ? '' : st.key}`, st.label));
      sec.appendChild(row);
    }
    app.appendChild(sec);
  }
}

// ==================== 题目页 ====================
async function renderProblem(id) {
  app.innerHTML = '';
  let p;
  try {
    ({ problem: p } = await api(`/api/problems/${encodeURIComponent(id)}`));
  } catch (e) { app.appendChild(errorBox(e)); return; }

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

  // ---- 解锁区 ----
  renderUnlock(p);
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
  bar.append(btnRun, btnJudge, btnCancel, spacer, btnDownload);
  root.appendChild(bar);

  // 编辑器
  const shell = el('div', 'editor-shell');
  root.appendChild(shell);
  const draft = store.drafts[id];
  editorRef = createEditor(shell, {
    value: draft !== undefined ? draft : STARTER,
    onChange: debounce((v) => { store.drafts[id] = v; saveStore(store); }, 600),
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
    if (!unlocked && confirmText && !opened) {
      // 二次确认（仅首次）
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
