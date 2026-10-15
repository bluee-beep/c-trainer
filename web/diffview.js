// ==================== 失败点 diff 渲染 ====================
// 消费服务端 judge/diff.mjs 的产物：{ firstDiffLine, rows[], charDiff }
// rows: [{ no, expected|null, actual|null, diff }]

function cell(text) {
  if (text === null || text === undefined) return '<td class="missing">（无此行）</td>';
  return `<td>${esc(text)}</td>`;
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderDiffHTML(diff) {
  if (!diff) return '';
  const rows = diff.rows.map((r) => `
    <tr class="${r.diff ? 'rdiff' : ''}">
      <td class="no">${r.no}</td>
      ${cell(r.expected)}
      ${cell(r.actual)}
    </tr>`).join('');
  const cd = diff.charDiff;
  const charLine = cd
    ? `<div class="chardiff">首个差异行：第 ${cd.at + 1} 个字符起 —— 期望 <b class="exp">${esc(cd.expected)}</b>，实际 <b class="act">${esc(cd.actual)}</b></div>`
    : '';
  return `
    <table class="diff-table">
      <thead><tr><th>行</th><th>期望输出</th><th>实际输出</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${charLine}`;
}
