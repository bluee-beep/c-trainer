// ==================== PTA 可移植性检查 ====================
// 目的：本地 MinGW 全绿、PTA（Linux/gcc 严格环境）全红的写法，提交前预警。
// 只提示、不阻断。level: warn = 基本必错；info = 可能有问题。

const RULES = [
  { id: 'conio-h',   level: 'warn', re: /#\s*include\s*[<"]conio\.h[>"]/,        message: 'conio.h 是 Windows 特有头文件，PTA 环境没有它，提交前请删除相关代码' },
  { id: 'getch',     level: 'warn', re: /\bgetch\s*\(|\bgetche\s*\(/,             message: 'getch()/getche() 来自 conio.h，PTA 不支持' },
  { id: 'windows-h', level: 'warn', re: /#\s*include\s*[<"]windows\.h[>"]/,       message: 'windows.h 是 Windows 特有头文件，PTA 环境没有它' },
  { id: 'sleep',     level: 'warn', re: /\bSleep\s*\(\s*\d/,                      message: 'Sleep() 依赖 windows.h，PTA 不支持；练习时也不需要暂停' },
  { id: 'pause',     level: 'warn', re: /system\s*\(\s*["']pause/i,               message: 'system("pause") 是 Windows 专属做法，PTA 上会出错；本地调试也不需要它' },
  { id: 'scanf-s',   level: 'warn', re: /\bscanf_s\s*\(/,                         message: 'scanf_s 是 MSVC 特有函数，PTA 请用标准 scanf' },
  { id: 'i64',       level: 'warn', re: /%I64[dxu]/,                              message: '%I64d 是 MSVC 格式符；标准写法是 %lld（本机与 PTA 都支持）' },
  { id: 'm-pi',      level: 'info', re: /\bM_PI\b/,                               message: 'M_PI 不是标准 C 宏（本机 gnu11 可用），PTA 可能不可用——建议自己定义 3.141592653589793' },
  { id: 'strdup',    level: 'info', re: /\bstrdup\s*\(/,                          message: 'strdup 是 POSIX 扩展，PTA 环境可能不可用——建议手动 malloc+strcpy' },
  { id: 'strcasecmp', level: 'info', re: /\bstrcasecmp\s*\(/,                     message: 'strcasecmp 是 POSIX 扩展，PTA 环境可能不可用——建议自行实现或换写法' },
  { id: 'gets',      level: 'info', re: /\bgets\s*\(/,                            message: 'gets() 已从 C11 标准移除（本机 MinGW 仍可编译），PTA 上可能有风险——建议改用 fgets' },
];

// 逐行扫描，每个规则只报首次命中（附行号）
export function lintCode(code) {
  const lines = String(code ?? '').split('\n');
  const hits = [];
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    for (const rule of RULES) {
      if (seen.has(rule.id)) continue;
      if (rule.re.test(lines[i])) {
        seen.add(rule.id);
        hits.push({ id: rule.id, level: rule.level, line: i + 1, message: rule.message });
      }
    }
  }
  return hits.sort((x, y) => (x.level === y.level ? x.line - y.line : x.level === 'warn' ? -1 : 1));
}
