// ==================== 题库数据读取 ====================
// 只读 data/ 目录；id 白名单校验；文件均很小，按需读取（本地工具不需要缓存层）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const ID_RE = /^\d{2}-\d$/;

const PART_FILES = {
  hint: ['hints', 'md'],
  explain: ['explain', 'md'],
  solution: ['solutions', 'c'],
};

// 题目编号规则只有这一处；服务端拼文件路径前也必须过它
export function isValidId(id) {
  return ID_RE.test(String(id));
}

function assertId(id) {
  if (!isValidId(id)) {
    throw Object.assign(new Error(`题目编号不合法：${id}`), { status: 400 });
  }
}

export function loadIndex() {
  return JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
}

export function loadProblem(id) {
  assertId(id);
  const file = path.join(DATA, 'problems', `${id}.json`);
  if (!fs.existsSync(file)) {
    throw Object.assign(new Error(`题目不存在：${id}`), { status: 404 });
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// 题面视图：只带样例（扩展测试点仅在判题失败时揭示）
export function problemView(id) {
  const p = loadProblem(id);
  return {
    id: p.id,
    chapter: p.chapter,
    order: p.order,
    title: p.title,
    score: p.score,
    origin: p.origin,
    judge: { timeoutMs: p.judge?.timeoutMs ?? 2000 },
    statement: p.statement,
    warnings: p.warnings ?? [],
    samples: p.tests
      .filter((t) => t.origin === 'sample')
      .map((t) => ({ label: t.label, input: t.input, expected: t.expected })),
    content: {
      hintAvailable: fs.existsSync(path.join(DATA, 'hints', `${id}.md`)),
      explainAvailable: fs.existsSync(path.join(DATA, 'explain', `${id}.md`)),
      solutionAvailable: fs.existsSync(path.join(DATA, 'solutions', `${id}.c`)),
    },
  };
}

export function loadPart(id, part) {
  assertId(id);
  const entry = PART_FILES[part];
  if (!entry) {
    throw Object.assign(new Error(`未知内容分区：${part}`), { status: 404 });
  }
  const [dir, ext] = entry;
  const file = path.join(DATA, dir, `${id}.${ext}`);
  if (!fs.existsSync(file)) {
    throw Object.assign(new Error(`内容不存在：${id}/${part}`), { status: 404 });
  }
  return fs.readFileSync(file, 'utf8');
}

export function solutionNote(id) {
  try {
    return loadProblem(id).content?.solutionNote ?? '';
  } catch {
    return '';
  }
}
