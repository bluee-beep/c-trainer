// ==================== 失败点 diff ====================
// 行级：定位首个不同行，各取 ±2 行上下文；再对该行做字符级差异段提取。

const CTX = 2;
const LINE_MAX = 200;

function clip(s) {
  return s.length > LINE_MAX ? `${s.slice(0, LINE_MAX)}…` : s;
}

// 入参须为已归一化（normalizeOutput）的字符串
export function buildDiff(actualStr, expectedStr) {
  const a = actualStr.split('\n');
  const e = expectedStr.split('\n');
  const n = Math.max(a.length, e.length);

  let first = 0;
  while (first < n && a[first] === e[first]) first++;
  if (first === n) return null;   // 归一化后相同（理论上不会走到）

  const from = Math.max(0, first - CTX);
  const to = Math.min(n, first + CTX + 1);
  const rows = [];
  for (let i = from; i < to; i++) {
    rows.push({
      no: i + 1,
      expected: i < e.length ? clip(e[i]) : null,   // null = 该行不存在（行数不一致）
      actual: i < a.length ? clip(a[i]) : null,
      diff: i === first,
    });
  }

  // 字符级：对首个不同行找公共前缀 / 后缀，取出中间差异段
  const el = e[first] ?? '';
  const al = a[first] ?? '';
  let p = 0;
  while (p < el.length && p < al.length && el[p] === al[p]) p++;
  let s = 0;
  while (s < el.length - p && s < al.length - p && el[el.length - 1 - s] === al[al.length - 1 - s]) s++;
  const charDiff = {
    at: p,   // 差异起始字符位置（0 起）
    expected: clip(el.slice(p, el.length - s)),
    actual: clip(al.slice(p, al.length - s)),
  };

  return { firstDiffLine: first + 1, rows, charDiff };
}
