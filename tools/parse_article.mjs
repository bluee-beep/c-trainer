// ==================== 内容管线：CSDN 文章文本 → 题库 JSON ====================
// 用法：node tools/parse_article.mjs [--force] [--dry]
//
// 输入：data/source/csdn_text.txt（纯 CRLF 文本，含 \xa0 分隔行与样例标签变体）
// 输出：
//   data/_parsed/<id>.json   解析审计（每次覆盖）
//   data/_parsed/_report.md  解析审查报告（每次覆盖）
//   data/problems/<id>.json  题库数据【默认不覆盖已存在文件；--force 强制重生成】
//   data/solutions/<id>.c    参考代码【同上】
//   data/index.json          题单索引【同上】
//
// 已知文本噪声（均已处理，见各函数注释）：
//   - 纯 \xa0 分隔行不可靠（04-2 后是普通空格、10-2 后无分隔）→ 块终止一律用下一个题号标题
//   - 03-2 的代码写作 "# include"（# 后有空格）
//   - 04-4 的代码混入 HTML 实体损坏："×" 实为 "&times"（变量名 times）
//   - 03-1/03-2/04-4 无「作者」字段；07-0/07-1/10-0 的「输入格式：」与内容同行
//   - 04-4 题面有一处硬折行；03-4/04-2/05-2 含必须保留的多行块
//   - 文末有 CSDN 编辑整理版权尾注（需剔除）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_FILE = path.join(ROOT, 'data', 'source', 'csdn_text.txt');
const OUT = {
  problems: path.join(ROOT, 'data', 'problems'),
  solutions: path.join(ROOT, 'data', 'solutions'),
  parsed: path.join(ROOT, 'data', '_parsed'),
};
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry');

// ---------- 常量 ----------
const HEAD_RE = /^(\d{2}-\d)\.\s*(.+?)[（(](\d+)[）)]\s*$/;
const META_LABELS = ['时间限制', '内存限制', '代码长度限制', '判题程序', '作者'];
const FOOTER_RE = /此汇总由|编辑整理|批评指教|fjinhao@qq\.com|blog\.csdn\.net/;

const isBlank = (l) => l == null || l.replace(/[\u00a0\s]/g, '') === '';
const rtrim = (l) => l.replace(/[\s\u00a0]+$/, '');

function ensureNl(s) {
  if (!s) return s;
  return s.endsWith('\n') ? s : `${s}\n`;
}

// 时间限制 → 本地超时：min(max(2000, 8×limit), 10000)
function localTimeout(limitMs) {
  return Math.min(Math.max(2000, Math.round(limitMs * 8)), 10000);
}

// ---------- 代码去缩进：只剥公共空白前缀，不动相对缩进 ----------
function dedent(codeLines) {
  const nonBlank = codeLines.filter((l) => l.trim() !== '');
  let common = Infinity;
  for (const l of nonBlank) {
    common = Math.min(common, (l.match(/^ */) || [''])[0].length);
  }
  if (!Number.isFinite(common) || common === 0) return codeLines;
  return codeLines.map((l) => (l.trim() === '' ? '' : l.slice(common)));
}

// ---------- 块内切分 ----------
function splitBlocks(lines) {
  const heads = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(HEAD_RE);
    if (m) heads.push({ id: m[1], title: m[2].trim(), score: Number(m[3]), line: i });
  }
  return heads.map((h, k) => ({
    ...h,
    body: lines.slice(h.line + 1, k + 1 < heads.length ? heads[k + 1].line : lines.length),
  }));
}

// ---------- 元数据区（时间限制 / … / 作者；作者可能缺省、字段顺序可能不齐） ----------
function parseMeta(body) {
  const meta = {};
  let i = 0;
  while (i < body.length) {
    const t = body[i].trim();
    if (isBlank(t)) { i++; continue; }
    if (!META_LABELS.includes(t)) break;
    let j = i + 1;
    while (j < body.length && isBlank(body[j])) j++;
    const value = j < body.length ? body[j].trim() : '';
    if (t === '时间限制') { const m = value.match(/^(\d+)\s*ms$/); meta.time = m ? Number(m[1]) : null; }
    else if (t === '内存限制') { const m = value.match(/^(\d+)\s*kB$/); meta.memory = m ? Number(m[1]) : null; }
    else if (t === '代码长度限制') { const m = value.match(/^(\d+)\s*B$/); meta.codeBytes = m ? Number(m[1]) : null; }
    else if (t === '判题程序') meta.judgeProgram = value;
    else if (t === '作者') meta.author = value;
    i = j + 1;
  }
  return { meta, bodyStart: i };
}

// ---------- 正文区：描述 / 输入输出格式 / 样例 / 代码 ----------
function parseBody(body, bodyStart, flags) {
  const descLines = [];
  const fmt = { input: [], output: [] };
  const samplesRaw = {};   // key: 'in' | 'out' | 'in1' | 'out1' | …
  const sampleOrder = [];
  const codeLines = [];
  let mode = 'desc';
  let sampleKey = '';

  const pushLine = (l) => {
    if (mode === 'desc') descLines.push(l);
    else if (mode === 'inputfmt') fmt.input.push(l);
    else if (mode === 'outputfmt') fmt.output.push(l);
    else if (mode === 'sample') samplesRaw[sampleKey].push(l);
    else if (mode === 'code') codeLines.push(l);
  };

  for (let i = bodyStart; i < body.length; i++) {
    const t = rtrim(body[i]);

    // 代码模式：其后全部归代码（代码内可能有中文注释与空行），仅末尾剔除尾注
    if (mode === 'code') { codeLines.push(t); continue; }

    if (isBlank(t)) { pushLine(''); continue; }

    const tt = t.trim();
    let m;
    if ((m = tt.match(/^输入样例([12])?[：:]\s*(.*)$/))) {
      mode = 'sample'; sampleKey = `in${m[1] ?? ''}`;
      if (!samplesRaw[sampleKey]) { samplesRaw[sampleKey] = []; sampleOrder.push(sampleKey); }
      if (m[2]) samplesRaw[sampleKey].push(m[2]);
      continue;
    }
    if ((m = tt.match(/^输出样例([12])?[：:]\s*(.*)$/))) {
      mode = 'sample'; sampleKey = `out${m[1] ?? ''}`;
      if (!samplesRaw[sampleKey]) { samplesRaw[sampleKey] = []; sampleOrder.push(sampleKey); }
      if (m[2]) samplesRaw[sampleKey].push(m[2]);
      continue;
    }
    if ((m = tt.match(/^输入格式[：:]\s*(.*)$/))) {
      mode = 'inputfmt';
      if (m[1]) fmt.input.push(m[1]);
      continue;
    }
    if ((m = tt.match(/^输出格式[：:]\s*(.*)$/))) {
      mode = 'outputfmt';
      if (m[1]) fmt.output.push(m[1]);
      continue;
    }
    if (/^\s*#\s*include\b/.test(t)) {   // 兼容 "# include" 写法
      mode = 'code';
      codeLines.push(t);
      continue;
    }
    pushLine(mode === 'desc' ? tt : t);
  }

  // ---- 收尾处理 ----
  const trimEdges = (arr) => {
    let a = 0; let b = arr.length;
    while (a < b && isBlank(arr[a])) a++;
    while (b > a && isBlank(arr[b - 1])) b--;
    return arr.slice(a, b);
  };

  // 描述 → 分块（空行分段；多行块按 pre 保留并标记人工复核）
  const descChunks = [];
  {
    let cur = [];
    for (const l of trimEdges(descLines)) {
      if (isBlank(l)) { if (cur.length) { descChunks.push(cur); cur = []; } }
      else cur.push(l);
    }
    if (cur.length) descChunks.push(cur);
  }

  const statement = [];
  for (const chunk of descChunks) {
    if (chunk.length === 1) {
      statement.push({ type: 'para', text: chunk[0].trim() });
    } else {
      statement.push({ type: 'pre', text: chunk.map(rtrim).join('\n') });
      flags.push(`多行题面块（${chunk.length} 行）按 pre 保留，请人工确认是列表还是硬折行`);
    }
  }

  const inputFmt = trimEdges(fmt.input).map((l) => l.trim()).filter(Boolean).join('\n');
  const outputFmt = trimEdges(fmt.output).map((l) => l.trim()).filter(Boolean).join('\n');
  if (inputFmt) {
    statement.push({ type: 'label', text: '输入格式：' });
    statement.push({ type: 'para', text: inputFmt });
  } else flags.push('缺少输入格式段落');
  if (outputFmt) {
    statement.push({ type: 'label', text: '输出格式：' });
    statement.push({ type: 'para', text: outputFmt });
  } else flags.push('缺少输出格式段落');

  // 样例配对：in1/out1、in2/out2；无编号则 in/out
  const buildSample = (label, inKey, outKey) => {
    const input = trimEdges(samplesRaw[inKey] ?? []).join('\n');
    const expected = trimEdges(samplesRaw[outKey] ?? []).join('\n');
    return { label, input, expected };
  };
  const samples = [];
  if (samplesRaw.in1 || samplesRaw.out1) {
    samples.push(buildSample('样例1', 'in1', 'out1'));
    if (samplesRaw.in2 || samplesRaw.out2) samples.push(buildSample('样例2', 'in2', 'out2'));
  } else if (samplesRaw.in || samplesRaw.out) {
    samples.push(buildSample('样例', 'in', 'out'));
  }
  for (const s of samples) {
    if (!s.input) flags.push(`${s.label} 缺少输入`);
    if (!s.expected) flags.push(`${s.label} 缺少输出`);
  }
  if (samples.length === 0) flags.push('未解析到任何样例');

  // 代码：剥尾注、去缩进、修 04-4 实体损坏
  let code = trimEdges(codeLines).filter((l) => !FOOTER_RE.test(l)).join('\n');
  code = dedent(code.split('\n')).join('\n').trimEnd();
  if (code.includes('×')) {
    code = code.replace(/×/g, '&times');
    flags.push('代码含 HTML 实体损坏（× 实为 &times，已修复）');
  }
  if (!code) flags.push('未解析到参考代码');

  return { statement, samples, code, hasAuthor: false };
}

// ---------- 主流程 ----------
function main() {
  if (!fs.existsSync(SRC_FILE)) {
    console.error(`[解析失败] 找不到输入文件：${SRC_FILE}`);
    process.exit(1);
  }
  const raw = fs.readFileSync(SRC_FILE, 'utf8');
  const lines = raw.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').split('\n');
  const blocks = splitBlocks(lines);

  const report = ['# 解析审查报告', '', `- 共解析 ${blocks.length} 题`, `- 生成时间：${new Date().toISOString()}`, ''];
  const problems = [];

  for (const b of blocks) {
    const flags = [];
    const { meta, bodyStart } = parseMeta(b.body);
    if (!meta.author) flags.push('无「作者」字段（原文缺失）');
    if (!meta.time) flags.push('时间限制缺失，按 400ms 兜底');

    const { statement, samples, code } = parseBody(b.body, bodyStart, flags);

    const problemJson = {
      id: b.id,
      chapter: b.id.slice(0, 2),
      order: Number(b.id.slice(3)),
      title: b.title,
      score: b.score,
      origin: {
        timeLimitMs: meta.time ?? 400,
        memoryLimitKb: meta.memory ?? 65536,
        codeLimitBytes: meta.codeBytes ?? 8000,
        judge: meta.judgeProgram ?? 'Standard',
        author: meta.author ?? null,
      },
      judge: {
        timeoutMs: localTimeout(meta.time ?? 400),
        outputLimitBytes: 1048576,
        warmup: true,
      },
      statement,
      warnings: flags,
      tests: samples.map((s, i) => ({
        index: i,
        origin: 'sample',
        label: s.label,
        visible: true,
        input: ensureNl(s.input),
        expected: ensureNl(s.expected),
        note: '',
      })),
      content: {
        hintFile: `hints/${b.id}.md`,
        explainFile: `explain/${b.id}.md`,
        solutionFile: `solutions/${b.id}.c`,
        solutionNote: '',
      },
      status: { solutionVerified: false, testsReviewed: false, lastVerified: null },
    };

    const solutionC = `// ${b.id} ${b.title} —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）\n${code}\n`;

    // ---- 写文件（problems / solutions 默认不覆盖；_parsed 每次覆盖） ----
    const writeIfAllowed = (file, content) => {
      if (DRY) return 'dry';
      if (fs.existsSync(file) && !FORCE) return 'skip';
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
      return 'write';
    };
    const stP = writeIfAllowed(path.join(OUT.problems, `${b.id}.json`), `${JSON.stringify(problemJson, null, 2)}\n`);
    const stS = writeIfAllowed(path.join(OUT.solutions, `${b.id}.c`), solutionC);
    if (!DRY) {
      fs.mkdirSync(OUT.parsed, { recursive: true });
      fs.writeFileSync(
        path.join(OUT.parsed, `${b.id}.json`),
        `${JSON.stringify({ ...problemJson, solutionRaw: code }, null, 2)}\n`,
        'utf8',
      );
    }

    // ---- 报告 ----
    const stmtKinds = statement.reduce((acc, s) => { acc[s.type] = (acc[s.type] || 0) + 1; return acc; }, {});
    const codeLines = code ? code.split('\n').length : 0;
    report.push(
      `## ${b.id} ${b.title}（${b.score} 分）`,
      `- 限额：${problemJson.origin.timeLimitMs}ms / ${problemJson.origin.memoryLimitKb}kB / 本地超时 ${problemJson.judge.timeoutMs}ms`,
      `- 作者：${meta.author ?? '（缺）'}`,
      `- 题面块：${Object.entries(stmtKinds).map(([k, v]) => `${k}×${v}`).join(' ') || '（空）'}`,
      `- 样例：${samples.length} 组${samples.map((s) => `「${(s.input || '∅').slice(0, 20).replace(/\n/g, '⏎')} → ${(s.expected || '∅').slice(0, 30).replace(/\n/g, '⏎')}」`).join(' ')}`,
      `- 代码：${codeLines} 行，首行 ${code ? JSON.stringify(code.split('\n')[0]) : '（无）'}`,
      `- 写入：problems=${stP} solutions=${stS}`,
      flags.length ? `- ⚠ 标记：\n${flags.map((f) => `  - ${f}`).join('\n')}` : '- ✓ 无标记',
      '',
    );

    problems.push(problemJson);
  }

  // ---- index.json ----
  const chapterTitle = (c) => `${c} · 待定主题`;
  const byChapter = new Map();
  for (const p of problems) {
    if (!byChapter.has(p.chapter)) byChapter.set(p.chapter, []);
    byChapter.get(p.chapter).push(p);
  }
  const index = {
    chapters: [...byChapter.entries()].map(([cid, ps]) => ({
      id: cid,
      title: chapterTitle(cid),
      problems: ps
        .sort((a, b) => a.order - b.order)
        .map((p) => ({ id: p.id, title: p.title, score: p.score })),
    })),
    note: '由 tools/parse_article.mjs 生成；章节主题名待在人工核对时定稿',
  };
  const indexPath = path.join(ROOT, 'data', 'index.json');
  let stI = 'dry';
  if (!DRY) {
    if (fs.existsSync(indexPath) && !FORCE) stI = 'skip';
    else { fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8'); stI = 'write'; }
  }
  report.push(`## 索引`, `- data/index.json：${stI}`, '');

  if (!DRY) {
    fs.mkdirSync(OUT.parsed, { recursive: true });
    fs.writeFileSync(path.join(OUT.parsed, '_report.md'), report.join('\n'), 'utf8');
  }
  console.log(report.join('\n'));
  console.log(`（报告已写入 data/_parsed/_report.md${FORCE ? '；--force 已覆盖 problems/solutions' : ''}）`);
}

main();
