// ==================== 输出归一化与比对（PTA 风格） ====================
// 规则：\r\n → \n；逐行去行尾空白；去末尾空行。两侧对称应用。
// Windows CRT 文本模式会让程序 stdout 天然带 \r\n（管道也如此）——此归一化是必需的。

export function normalizeOutput(input) {
  const s = Buffer.isBuffer(input) ? input.toString('utf8') : String(input ?? '');
  const lines = s
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

export function outputsMatch(actual, expected) {
  return normalizeOutput(actual) === normalizeOutput(expected);
}
