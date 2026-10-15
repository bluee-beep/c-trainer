// ==================== 原始 HTML → 纯文本提取（v2） ====================
// 用法：node tools/extract_article_text.mjs
//
// 背景（v1 缺陷，2026-10-15 修复）：
//   v1 对整个正文执行了 "多空格/制表符 → 单空格" 的折叠，导致：
//   - 样例输出里的对齐空格被破坏（如 04-2 九九表的 "%-4d" 对齐）
//   - 参考代码的缩进被压扁
//   v2 将 <pre> 块（含嵌套在外层 <pre> 内的 <pre><code> 代码块）整体保护，
//   只对普通正文做空白清理。
//
// 输入：data/source/csdn_raw.html
// 输出：data/source/csdn_text.txt（LF）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_FILE = path.join(ROOT, 'data', 'source', 'csdn_raw.html');
const OUT_FILE = path.join(ROOT, 'data', 'source', 'csdn_text.txt');

const raw = fs.readFileSync(RAW_FILE, 'utf8');

// ---------- 定位正文区 #content_views（平衡扫描 div） ----------
const anchor = raw.indexOf('id="content_views"');
if (anchor < 0) {
  console.error('[提取失败] 未找到 id="content_views"');
  process.exit(1);
}
const start = raw.indexOf('>', anchor) + 1;
let depth = 1;
let end = raw.length;
const divRe = /<div\b|<\/div>/gi;
divRe.lastIndex = start;
let m;
while (depth > 0 && (m = divRe.exec(raw))) {
  depth += m[0].toLowerCase().startsWith('<div') ? 1 : -1;
  if (depth === 0) end = m.index;
}
const body = raw.slice(start, end);

// ---------- 实体还原（含数字实体，CSDN 大量使用 &#61; &#xff1a; 等） ----------
function unescapeHtml(s) {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/&amp;/g, '&');
}

// ---------- 保护 pre 块（先内层代码块，后外层 pre） ----------
const blocks = [];
const protect = (s) => {
  blocks.push(s);
  return `\u0000PRE${blocks.length - 1}\u0000`;
};
const cleanPreInner = (inner) =>
  unescapeHtml(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));

// 1) 代码块 <pre><code …>…</code></pre>（常见于外层 <pre> 内部嵌套）
let text = body.replace(/<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_, inner) => protect(cleanPreInner(inner)));
// 2) 其余 <pre>…</pre> 原样块（样例输入输出、口诀表、拼音表等）
text = text.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => protect(cleanPreInner(inner)));

// ---------- 普通正文：换行化 + 去标签 + 实体还原 ----------
text = text
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|table|section|dd|dt)>/gi, '\n')
  .replace(/<[^>]+>/g, '');
text = unescapeHtml(text);

// 正文空白清理（pre 已保护为单个占位符，不受影响）
const lines = text.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').replace(/[ \t]+$/, ''));
const out = [];
let blankRun = 0;
for (const l of lines) {
  if (l === '') {
    blankRun++;
    if (blankRun > 1) continue;   // 连续空行压缩为 1
  } else blankRun = 0;
  out.push(l);
}
text = out.join('\n');

// ---------- 还原 pre 块（降序：外层先还原，其中嵌套的代码块后还原） ----------
for (let i = blocks.length - 1; i >= 0; i--) {
  text = text.split(`\u0000PRE${i}\u0000`).join(blocks[i]);
}

fs.writeFileSync(OUT_FILE, text, 'utf8');   // LF

// ---------- 自检 ----------
const heads = (text.match(/^\d{2}-\d\.\s/gm) || []).length;
console.log(`已写入 ${path.relative(ROOT, OUT_FILE)}`);
console.log(`  题目标题数：${heads}（应为 38）`);
console.log(`  pre 块保护数：${blocks.length}`);
if (heads !== 38) {
  console.error('⚠ 标题数异常，请检查提取逻辑');
  process.exit(1);
}
