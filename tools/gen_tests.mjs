// ==================== 扩展测试点生成 + 差分验证 ====================
// 用法：node tools/gen_tests.mjs [--merge]
//
// 方法论（防「错误参考解固化错误答案」）：
//   每个测试点的期望输出由**独立的 Node 模型解**（依据题面手写）产出，
//   再与 C 参考解在同一输入下的输出做差分对比：
//     一致  → 候选入库（verifiedBy: differential）
//     不一致 → 不自动裁决，输出双方结果供人工判定
//   --merge 时：全部一致的题目，把候选测试点并入 data/problems/<id>.json
//   （已存在的输入自动跳过；03-1 仅做核对不并库，其扩展点此前已人工验证）
//
// 输出：data/_parsed/_tests/<id>.json（候选与对质明细）、data/_parsed/_tests_report.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '../judge/compile.mjs';
import { runOnce } from '../judge/runpoint.mjs';
import { normalizeOutput } from '../judge/compare.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const WORK = path.join(ROOT, '.work-gen');
const OUT_DIR = path.join(DATA, '_parsed', '_tests');
const MERGE = process.argv.includes('--merge');

// ---------- 工具 ----------
const P = (s) => parseInt(s, 10);
const join = (arr) => arr.join('\n');

// ==================== 模型解注册表（依据题面独立实现） ====================
const MODELS = {
  '02-0': {
    cases: [['1 1', '最小规模'], ['5 2', '除法截断'], ['100 3', '除法有余'], ['12345 67', '多位数'], ['20 6', '普通']],
    solve(i) {
      const [a, b] = i.trim().split(/\s+/).map(Number);
      return join([`${a} + ${b} = ${a + b}`, `${a} - ${b} = ${a - b}`, `${a} * ${b} = ${a * b}`, `${a} / ${b} = ${Math.trunc(a / b)}`]);
    },
  },
  '02-1': {
    cases: [['170', '样例'], ['1', '最小值'], ['2', '不足1英寸'], ['29', '临界'], ['30', '接近1英尺'], ['152', '约5英尺'], ['153', '越过临界'], ['1000', '大值']],
    solve(i) {
      const cm = P(i); const m = cm / 30.48;
      const f = Math.trunc(m);
      return `${f} ${Math.trunc((m - f) * 12)}`;
    },
  },
  '02-2': {
    cases: [['1120 110', '样例'], ['530 40', '跨小时进位（防数字直加）'], ['1159 1', '分钟回绕'], ['1120 -110', '负数分钟（借位）'], ['0 1439', '从零点加满一天'], ['2359 0', '不动'], ['5 0', '个位小时']],
    solve(i) {
      const [t, j] = i.trim().split(/\s+/).map(Number);
      const tot = Math.trunc(t / 100) * 60 + (t % 100) + j;
      return `${Math.trunc(tot / 60) * 100 + (tot % 60)}`;
    },
  },
  '02-3': {
    cases: [['123', '样例'], ['700', '末尾0（去前导零）'], ['100', '双零'], ['110', '个位0'], ['101', '回文'], ['999', '最大'], ['567', '普通']],
    solve(i) {
      const n = P(i);
      return `${(n % 10) * 100 + (Math.trunc(n / 10) % 10) * 10 + Math.trunc(n / 100)}`;
    },
  },
  '02-4': {
    cases: [['0', '下界'], ['9', '一位'], ['18', '样例同型'], ['88', '双位'], ['99', '最大两位'], ['153', '上界']],
    solve(i) { const n = P(i); return `${Math.trunc(n / 16) * 10 + (n % 16)}`; },
  },
  '03-0': {
    cases: [['0', '下界'], ['60', '临界（不超速）'], ['61', '临界外'], ['500', '上界'], ['100', '普通']],
    solve(i) { const v = P(i); return `Speed: ${v} - ${v > 60 ? 'Speeding' : 'OK'}`; },
  },
  '03-1': {   // 仅核对既有扩展点
    checkOnly: true,
    cases: [['1', 'N=1'], ['3', '打鱼段尾'], ['4', '晒网段首'], ['5', '周期回绕'], ['1000', '上界']],
    solve(i) { const n = P(i); return `Fishing in day ${n}` .replace(/Fishing/g, (n % 5 >= 1 && n % 5 <= 3) ? 'Fishing' : 'Drying'); },
  },
  '03-2': {
    cases: [['1 1 2', 'C 最重'], ['2 1 1', 'A 最重'], ['1 2 1', 'B 最重'], ['100 100 99', 'C 最轻'], ['5 6 5', 'B 唯一']],
    solve(i) {
      const [a, b, c] = i.trim().split(/\s+/).map(Number);
      const v = a === b ? c : (a === c ? b : a);
      return v === a ? 'A' : (v === b ? 'B' : 'C');
    },
  },
  '03-3': {
    cases: [['21:11', '样例'], ['12:0', '中午12点=PM'], ['0:0', '0点=AM'], ['11:59', '上午最后'], ['13:0', '下午1点'], ['23:59', '一天最后'], ['12:59', '12点半'], ['5:6', '无前导零'], ['1:1', '最小']],
    solve(i) {
      const [h, m] = i.trim().split(':').map(Number);
      const h12 = h === 0 ? 0 : (h <= 12 ? h : h - 12);
      return `${h12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
    },
  },
  '03-4': {
    cases: [['100', '满分'], ['90', 'A 临界'], ['89', 'B 首'], ['80', 'B 尾'], ['79', 'C 首'], ['70', 'C 尾'], ['69', 'D 首'], ['60', 'D 尾'], ['59', 'E'], ['0', '下界']],
    solve(i) {
      const s = P(i);
      return s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 70 ? 'C' : s >= 60 ? 'D' : 'E';
    },
  },
  '04-0': {
    cases: [['2', '样例'], ['1', '最小'], ['6', '最大'], ['5', '进阶'], ['3', '与样例同型']],
    solve(i) {
      const A = P(i);
      const ds = [A, A + 1, A + 2, A + 3];
      const res = [];
      for (const a of ds) for (const b of ds) for (const c of ds) if (a !== b && a !== c && b !== c) res.push(a * 100 + b * 10 + c);
      res.sort((x, y) => x - y);
      const lines = [];
      for (let k = 0; k < res.length; k += 6) lines.push(res.slice(k, k + 6).join(' '));
      return join(lines);
    },
  },
  '04-1': {
    cases: [['3', '最小位数'], ['4', '四位'], ['5', '五位'], ['6', '六位'], ['7', '最大位数']],
    solve(i) {
      const n = P(i);
      const res = [];
      for (let x = 10 ** (n - 1); x < 10 ** n; x++) {
        let s = 0; let y = x;
        while (y > 0) { const d = y % 10; s += d ** n; y = Math.trunc(y / 10); }
        if (s === x) res.push(x);
      }
      return join(res.map(String));
    },
  },
  '04-2': {
    cases: [['1', '最小'], ['4', '样例'], ['7', '非整行'], ['9', '满表']],
    solve(i) {
      const n = P(i);
      const lines = [];
      for (let i2 = 1; i2 <= n; i2++) {
        let l = '';
        for (let j = 1; j <= i2; j++) l += `${j}*${i2}=${String(j * i2).padEnd(4)}`;
        lines.push(l.replace(/ +$/, ''));
      }
      return join(lines);
    },
  },
  '04-3': {
    cases: [['1 1', '1 非素数'], ['1 2', '区间含 2'], ['2 2', '单点素数'], ['10 31', '样例'], ['499 500', '靠近上界'], ['500 500', '上界非素数'], ['1 500', '全区间']],
    solve(i) {
      const [m, n] = i.trim().split(/\s+/).map(Number);
      const isP = new Uint8Array(501).fill(1); isP[0] = 0; isP[1] = 0;
      for (let p = 2; p * p <= 500; p++) if (isP[p]) for (let k = p * p; k <= 500; k += p) isP[k] = 0;
      let cnt = 0; let sum = 0;
      for (let x = m; x <= n; x++) if (isP[x]) { cnt++; sum += x; }
      return `${cnt} ${sum}`;
    },
  },
  '04-4': {
    cases: [
      ['58 4\n70\n50\n56\n58\n60\n-2\n', '样例重现'],
      ['42 5\n42\n-1\n', '第1次猜中 Bingo'],
      ['42 5\n10\n42\n-1\n', '第2次猜中 Lucky'],
      ['42 5\n30\n20\n10\n42\n-1\n', '第4次猜中 Good Guess'],
      ['42 5\n1\n2\n3\n4\n42\n-9\n', '第5次（=N）猜中 Good Guess'],
      ['42 3\n1\n2\n3\n42\n-9\n', '第4次（>N）即使猜中也 Game Over'],
      ['42 5\n50\n60\n70\n80\n90\n-5\n', '超N次 Game Over'],
      ['42 5\n-3\n', '负数提前终止'],
      ['42 1\n42\n-1\n', 'N=1 直接 Bingo'],
    ],
    solve(i) {
      const lines = i.trimEnd().split('\n');
      const [n, times] = lines[0].split(/\s+/).map(Number);
      const out = []; let t = 0;
      for (let k = 1; k < lines.length; k++) {
        const g = Number(lines[k]); t++;
        if (g < 0) { out.push('Game Over'); break; }
        if (t > times) { out.push('Game Over'); break; }
        if (g === n) { out.push(t === 1 ? 'Bingo!' : (t <= 3 ? 'Lucky You!' : 'Good Guess!')); break; }
        out.push(g > n ? 'Too big' : 'Too small');
      }
      return join(out);
    },
  },
  '05-0': {
    cases: [['1', '首项'], ['2', '两项'], ['5', '普通'], ['20', '样例规模'], ['30', '较大']],
    solve(i) {
      const n = P(i);
      let a = 2; let b = 1; let s = 0;
      for (let k = 0; k < n; k++) { const t = a; s += a / b; a += b; b = t; }
      return s.toFixed(2);
    },
  },
  '05-1': {
    cases: [['60/120', '样例'], ['11/8', '假分数不化带分数'], ['5/5', '相等仍写 1/1'], ['1/2', '最简'], ['7/3', '互素'], ['2/1', '分母1仍写分数'], ['3/9', '约3'], ['100/100', '大数相等']],
    solve(i) {
      const [a, b] = i.trim().split('/').map(Number);
      const g = (x, y) => (y ? g(y, x % y) : x);
      const d = g(a, b);
      return `${a / d}/${b / d}`;
    },
  },
  '05-2': {
    cases: [['0', '零'], ['-600', '样例'], ['1234', '普通'], ['-1', '负一位'], ['100', '带零'], ['-2147483648', 'int 下界']],
    solve(i) {
      const s = i.trim();
      const map = ['ling', 'yi', 'er', 'san', 'si', 'wu', 'liu', 'qi', 'ba', 'jiu'];
      const digits = s.startsWith('-') ? s.slice(1) : s;
      return (s.startsWith('-') ? ['fu'] : []).concat([...digits].map((d) => map[+d])).join(' ');
    },
  },
  '05-3': {
    cases: [['2 4', '样例'], ['0 8', 'a=0'], ['9 8', '最大'], ['1 1', '最小'], ['5 3', '普通'], ['9 1', '单项'], ['7 6', '较长']],
    solve(i) {
      const [a, n] = i.trim().split(/\s+/).map(Number);
      let term = 0; let s = 0;
      for (let k = 0; k < n; k++) { term = term * 10 + a; s += term; }
      return `${s}`;
    },
  },
  '06-0': {
    cases: [['2.12 88 c 4.7', '样例'], ['1.5 7 Z 2.25', '普通'], ['0.1 0 a 1000.5', '零与整数小数'], ['-3.75 42 f 0.01', '负数']],
    solve(i) {
      const [d1, n, c, d2] = i.trim().split(/\s+/);
      return `${c} ${n} ${Number(d1).toFixed(2)} ${Number(d2).toFixed(2)}`;
    },
  },
  '06-1': {
    cases: [
      ['5=', '单操作数'],
      ['1+2*10-10/2=', '样例（同级左结合）'],
      ['10/0=', '除零 ERROR'],
      ['1/2*2=', '截断后再乘'],
      ['100-200=', '负结果'],
      ['-10/3=', '负除法截断'],
      ['8/3=', '整除'],
      ['1+a3=', '非法运算符 ERROR'],
      ['2*3*4*5=', '连乘'],
    ],
    solve(i) {
      const s = i.trim();
      let idx = 0;
      const readInt = () => {
        const m = s.slice(idx).match(/^[+-]?\d+/);
        if (!m) return null;
        idx += m[0].length;
        return parseInt(m[0], 10);
      };
      let res = readInt();
      if (res === null) return 'ERROR';
      let err = false;
      while (idx < s.length) {
        const op = s[idx++];
        if (op === '=') break;
        const v = readInt();
        if (v === null) { err = true; break; }
        if (op === '+') res += v;
        else if (op === '-') res -= v;
        else if (op === '*') res *= v;
        else if (op === '/') { if (v === 0) err = true; else res = Math.trunc(res / v); }
        else err = true;
      }
      return err ? 'ERROR' : `${res}`;
    },
  },
  '06-2': {
    cases: [['Hello World! 123#', '样例'], ['a#', '单字母'], ['Z#', '单大写'], ['#', '空串（仅终止符）'], ['abcXYZ123!@#', '混合'], ['1234567890#', '纯数字不变']],
    solve(i) {
      const s = i.trimEnd();
      const body = s.slice(0, s.indexOf('#'));
      return body.replace(/[a-zA-Z]/g, (c) => (c >= 'a' ? c.toUpperCase() : c.toLowerCase()));
    },
  },
  '06-3': {
    cases: [
      ["It's great to see you here.", '样例'],
      ['hello world.', '普通'],
      ['a.', '单字母词'],
      ['a  b.', '连续空格'],
      ['  a.', '前导空格'],
      ['abc .', '点前有空格'],
      ['.', '仅终止符'],
      ['x.y', '点终止截断'],
    ],
    solve(i) {
      const dot = i.indexOf('.');
      const body = dot < 0 ? i : i.slice(0, dot);
      return body.split(' ').filter(Boolean).map((w) => w.length).join(' ');
    },
  },
  '07-0': {
    cases: [['1234567890987654321123456789', '样例'], ['0', '零'], ['5', '个位'], ['99999999999999999999', '20位全9'], ['100000000000000000000000', '1后跟23个0']],
    solve(i) {
      const s = i.trim();
      let sum = 0;
      for (const ch of s) sum += +ch;
      const map = ['ling', 'yi', 'er', 'san', 'si', 'wu', 'liu', 'qi', 'ba', 'jiu'];
      return [...String(sum)].map((d) => map[+d]).join(' ');
    },
  },
  '07-1': {
    cases: [['234', '样例'], ['23', '两位'], ['1', '个位'], ['100', '整百'], ['999', '三位全满'], ['10', '整十'], ['5', '单位数'], ['909', '跨零']],
    solve(i) {
      const n = P(i);
      const h = Math.trunc(n / 100); const t = Math.trunc(n / 10) % 10; const d = n % 10;
      let out = 'B'.repeat(h) + 'S'.repeat(t);
      for (let k = 1; k <= d; k++) out += k;
      return out;
    },
  },
  '07-2': {
    cases: [
      ['1\n2147483647 1 2147483646\n', 'int32 溢出边界（long 陷阱题眼）'],
      ['1\n0 -2147483648 -2147483647\n', '负数相加'],
      ['1\n-2147483648 -1 2147483647\n', '下界外一'],
      ['1\n2147483648 1 2147483648\n', '区间含 2^31'],
      ['2\n1 2 3\n3 4 5\n', '多测试用例'],
      ['1\n-2147483648 -2147483648 -2147483648\n', '双下界'],
      ['1\n2 -1 1\n', '相等边界（false）'],
    ],
    solve(i) {
      const lines = i.trimEnd().split('\n');
      const T = Number(lines[0]);
      const out = [];
      for (let k = 1; k <= T; k++) {
        const [a, b, c] = lines[k].split(/\s+/).map(BigInt);
        out.push(`Case #${k}: ${a + b > c ? 'true' : 'false'}`);
      }
      return join(out);
    },
  },
  '07-3': {
    cases: [['5 27', '样例'], ['1 1', '第1个素数'], ['1 10', '整行'], ['9991 10000', '跨越万个'], ['10000 10000', '第1万个素数'], ['2 3', '两点'], ['7 26', '整两行']],
    solve(i) {
      const [m, n] = i.trim().split(/\s+/).map(Number);
      const LIM = 200000;
      const isP = new Uint8Array(LIM + 1).fill(1); isP[0] = 0; isP[1] = 0;
      for (let p = 2; p * p <= LIM; p++) if (isP[p]) for (let k = p * p; k <= LIM; k += p) isP[k] = 0;
      const primes = [];
      for (let x = 2; x <= LIM && primes.length < n; x++) if (isP[x]) primes.push(x);
      const seg = primes.slice(m - 1, n);
      const rows = [];
      for (let k = 0; k < seg.length; k += 10) rows.push(seg.slice(k, k + 10).join(' '));
      return join(rows);
    },
  },
  '08-0': {
    cases: [['5 7\n3 5 7 1 9\n', '样例（找到）'], ['5 7\n3 5 8 1 9\n', '样例（未找到）'], ['1 5\n5\n', '单元素'], ['3 9\n9 9 9\n', '重复取首个'], ['4 -2\n1 2 3 4\n', '负数未找到'], ['2 100\n50 100\n', '末尾命中']],
    solve(i) {
      const lines = i.trimEnd().split('\n');
      const [n, x] = lines[0].split(/\s+/).map(Number);
      const arr = lines[1].trim().split(/\s+/).slice(0, n).map(Number);
      const idx = arr.indexOf(x);
      return idx < 0 ? 'Not Found' : `${idx}`;
    },
  },
  '08-1': {
    cases: [['3\n1234 2345 3456\n', '样例（并列最多）'], ['1\n10\n', '含 0 的数字（0 计一次）'], ['2\n10 20\n', '0出现两次'], ['1\n123456789\n', '全数字各一次'], ['1\n1000000\n', '0压倒性'], ['1\n2147483647\n', '多位数']],
    solve(i) {
      const lines = i.trimEnd().split('\n');
      const nums = lines[1].trim().split(/\s+/);
      const counts = new Array(10).fill(0);
      for (const num of nums) for (const ch of num) if (ch >= '0' && ch <= '9') counts[+ch]++;
      const max = Math.max(...counts);
      const digits = counts.map((c, d) => (c === max ? d : -1)).filter((d) => d >= 0);
      return `${max}: ${digits.join(' ')}`;
    },
  },
  '08-2': {
    cases: [
      ['4 5\n1 1 1 1 1\n1 3 9 3 1\n1 5 3 5 1\n1 1 1 1 1\n', '样例（多个极大值）'],
      ['3 5\n1 1 1 1 1\n9 3 9 9 1\n1 5 3 5 1\n', '样例（无）'],
      ['3 3\n1 1 1\n1 2 1\n1 1 1\n', '单峰'],
      ['3 3\n2 1 2\n1 9 1\n2 1 2\n', '中心最大'],
      ['3 4\n1 1 1 1\n1 5 1 1\n1 1 1 1\n', '偏左峰'],
    ],
    solve(i) {
      const lines = i.trimEnd().split('\n');
      const [M, N] = lines[0].split(/\s+/).map(Number);
      const a = [];
      for (let r = 0; r < M; r++) a.push(lines[1 + r].trim().split(/\s+/).map(Number));
      const out = [];
      for (let r = 1; r < M - 1; r++) for (let c = 1; c < N - 1; c++) {
        const v = a[r][c];
        if (v > a[r][c - 1] && v > a[r][c + 1] && v > a[r - 1][c] && v > a[r + 1][c]) out.push(`${v} ${r + 1} ${c + 1}`);
      }
      return out.length ? join(out) : `None ${M} ${N}`;
    },
  },
  '08-3': {
    cases: [
      ['2 2 0 0 0 3 0 0 1 0', '样例'],
      ['0 1 0 0 0 0 0 0 0 0', '仅一个1'],
      ['9 0 0 0 0 0 0 0 0 1', '0全在前、9收尾'],
      ['0 0 0 0 0 0 0 0 0 2', '两个9'],
      ['3 1 0 0 0 0 0 0 0 0', '1后接0'],
      ['0 0 1 1 0 0 0 0 0 0', '2和3'],
      ['0 0 0 0 0 0 0 0 0 1', '单个9'],
    ],
    solve(i) {
      const c = i.trim().split(/\s+/).map(Number);
      let first = 1;
      while (first <= 9 && c[first] === 0) first++;
      const parts = [String(first), '0'.repeat(c[0])];
      for (let d = 1; d <= 9; d++) {
        const k = d === first ? c[d] - 1 : c[d];
        if (k > 0) parts.push(String(d).repeat(k));
      }
      return parts.join('');
    },
  },
  '10-0': {
    cases: [['Hello World Here I Come', '样例'], ['a', '单词'], ['a b', '两词'], ['one two three', '三词'], ['Zz aA', '大小写保留']],
    solve(i) { return i.trimEnd().split(' ').reverse().join(' '); },
  },
  '10-1': {
    cases: [['It is a black box\nb', '样例（首个匹配）'], ['It is a black box\nB', '样例（大小写敏感）'], ['hello world\nl', '中间字符'], ['abc\nc', '尾字符'], ['abc\nz', '未找到'], ['ab ab\nb', '空格后匹配']],
    solve(i) {
      const k = i.indexOf('\n');
      const S = i.slice(0, k);
      const c = i.slice(k + 1).replace(/\s+$/, '');
      const idx = S.indexOf(c);
      return idx < 0 ? 'Not found' : S.slice(idx);
    },
  },
  '10-2': {
    cases: [['Tomcat is a male ccatat\ncat', '样例'], ['aaaa\naa', '完全删除'], ['abcabc\nabc', '整串删除'], ['hello\nxyz', '无子串'], ['ababab\nab', '链式删除'], ['xay\nay', '尾部删除'], ['aabb\nab', '删除后形成新匹配（连环）']],
    solve(i) {
      const k = i.indexOf('\n');
      const s1 = i.slice(0, k);
      const s2 = i.slice(k + 1).replace(/\s+$/, '');
      let s = s1;
      for (;;) {
        const p = s.indexOf(s2);
        if (p < 0) break;
        s = s.slice(0, p) + s.slice(p + s2.length);
      }
      return s;
    },
  },
  '10-3': {
    cases: [['Hello World!', '样例'], ['abc', '普通'], ['ab cd', '含空格'], ['12345', '数字'], ['a', '单字符'], ['a b c', '交替']],
    solve(i) { return i.trimEnd().split('').reverse().join(''); },
  },
  '10-4': {
    cases: [['Hello World!\n2', '样例'], ['abcde\n5', '整体回绕'], ['abcde\n0', '不移'], ['abcde\n7', 'N>长度'], ['ab\n3', '短串'], ['a\n100', '单字符']],
    solve(i) {
      const k = i.indexOf('\n');
      const s = i.slice(0, k);
      const n = Number(i.slice(k + 1).trim());
      const r = n % s.length;
      return s.slice(r) + s.slice(0, r);
    },
  },
  '11-0': {
    cases: [
      ['3.5 -2.7 -13.9 8.7', '样例'],
      ['0 0 0 0', '全零'],
      ['-1.2 3.4 1.2 -3.4', '相加抵消（防 -0.0）'],
      ['1.05 2.5 1.05 2.5', '小数相加'],
      ['1.35 0 0 0', '四舍五入'],
      ['2.04 -1 -2.04 1', '抵消为整'],
      ['-0.04 0 0 0', '负小数归零（-0.0 陷阱）'],
    ],
    solve(i) {
      const [x1, y1, x2, y2] = i.trim().split(/\s+/).map(Number);
      // 与参考解一致：|v| < 0.05 时归为 |v|（显示为 0.0，杜绝 -0.0）
      const f = (v) => (Math.abs(v) < 0.05 ? Math.abs(v) : v).toFixed(1);
      return `(${f(x1 + x2)}, ${f(y1 + y2)})`;
    },
  },
  '11-1': {
    cases: [
      ['3\nChris 1984/03/10 F +86181779452 13707010007\nLaoLao 1967/11/30 F 057187951100 +8618618623333\nQiaoLin 1980/01/01 M 84172333 10086\n2 1 7\n', '样例'],
      ['1\nA 2000/01/01 M 1 2\n1 0\n', '单条'],
      ['2\nA 2000/01/01 M 1 2\nB 2001/02/03 F 3 4\n3 1 0 5\n', '乱序查询+越界'],
      ['1\nZz 1999/12/31 F +1 +2\n2 0 2\n', '带+号码与越界'],
    ],
    solve(i) {
      const lines = i.trimEnd().split('\n');
      const n = Number(lines[0]);
      const recs = lines.slice(1, 1 + n).map((l) => l.trim().split(/\s+/));
      const q = lines[1 + n].trim().split(/\s+/).map(Number);
      const k = q[0];
      const out = [];
      for (let t = 0; t < k; t++) {
        const idx = q[1 + t];
        if (idx >= 0 && idx < n) {
          const [name, birth, sex, fix, mob] = recs[idx];
          out.push(`${name} ${fix} ${mob} ${sex} ${birth}`);
        } else out.push('Not Found');
      }
      return join(out);
    },
  },
};

// ==================== 执行 ====================
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const report = ['# 扩展测试点差分验证报告', '', `生成时间：${new Date().toISOString()}`, ''];
const summary = { total: 0, matched: 0, mismatchIds: [], errors: [] };

for (const [id, model] of Object.entries(MODELS)) {
  const pFile = path.join(DATA, 'problems', `${id}.json`);
  const problem = JSON.parse(fs.readFileSync(pFile, 'utf8'));

  // 编译 C 参考解
  const src = fs.readFileSync(path.join(DATA, 'solutions', `${id}.c`), 'utf8');
  fs.writeFileSync(path.join(WORK, 'main.c'), src, 'utf8');
  const comp = await compile({ workDir: WORK });
  if (!comp.ok) {
    summary.errors.push(`${id}: 参考解编译失败`);
    console.log(`✗ ${id} 参考解编译失败`);
    continue;
  }

  const matched = [];
  const mismatched = [];
  for (const [input, note] of model.cases) {
    let mOut = '(模型解抛异常)';
    try { mOut = normalizeOutput(model.solve(input)); } catch (e) { mOut = `(模型解异常: ${e.message})`; }
    const r = await runOnce({ workDir: WORK, input, timeoutMs: Math.max(problem.judge?.timeoutMs ?? 2000, 3000) });
    const cOut = normalizeOutput(r.stdoutBuf);
    summary.total++;
    if (r.verdict === 'OK' && cOut === mOut) {
      summary.matched++;
      matched.push({ input, expected: mOut ? `${mOut}\n` : '', note });
    } else {
      mismatched.push({ input, note, model: mOut, c: cOut, cVerdict: r.verdict, reason: r.reason ?? '' });
    }
  }

  fs.writeFileSync(
    path.join(OUT_DIR, `${id}.json`),
    `${JSON.stringify({ id, checkOnly: !!model.checkOnly, matched, mismatched }, null, 2)}\n`,
    'utf8',
  );

  if (mismatched.length) {
    summary.mismatchIds.push(id);
    console.log(`✗ ${id}：${matched.length} 一致 / ${mismatched.length} 不一致`);
    for (const mm of mismatched) {
      console.log(`   [${mm.note}] 输入 ${JSON.stringify(mm.input)}`);
      console.log(`      模型: ${JSON.stringify(mm.model)}`);
      console.log(`      C解:  ${JSON.stringify(mm.c)}${mm.cVerdict !== 'OK' ? ` (${mm.cVerdict} ${mm.reason})` : ''}`);
    }
  } else {
    console.log(`✓ ${id}：${matched.length} 个测试点差分一致`);
  }

  report.push(`## ${id} ${problem.title}`, `- 一致 ${matched.length} / 不一致 ${mismatched.length}`, '');
  for (const mm of mismatched) {
    report.push(`- ⚠ [${mm.note}] 输入 \`${JSON.stringify(mm.input)}\``, `  - 模型：\`${JSON.stringify(mm.model)}\``, `  - C 解：\`${JSON.stringify(mm.c)}\``, '');
  }

  // ---- 并库（仅全一致且非 checkOnly）----
  if (MERGE && !model.checkOnly && mismatched.length === 0) {
    const existing = new Set(problem.tests.map((t) => normalizeOutput(t.input)));
    let extraIdx = problem.tests.filter((t) => t.origin === 'extra').length;
    for (const m of matched) {
      if (existing.has(normalizeOutput(m.input))) continue;
      extraIdx++;
      problem.tests.push({
        index: problem.tests.length,
        origin: 'extra',
        label: `隐藏点${extraIdx}`,
        visible: true,
        input: m.input.endsWith('\n') ? m.input : `${m.input}\n`,
        expected: m.expected,
        note: m.note,
        verifiedBy: 'differential',
        reviewed: true,
      });
    }
    problem.status.testsReviewed = true;
    fs.writeFileSync(pFile, `${JSON.stringify(problem, null, 2)}\n`, 'utf8');
  }
}

fs.writeFileSync(path.join(DATA, '_parsed', '_tests_report.md'), report.join('\n'), 'utf8');
console.log('\n========== 汇总 ==========');
console.log(`测试点差分：${summary.matched}/${summary.total} 一致`);
if (summary.mismatchIds.length) console.log(`待人工裁决题目：${summary.mismatchIds.join(' ')}`);
if (summary.errors.length) console.log(`异常：${summary.errors.join('；')}`);
console.log(`报告：data/_parsed/_tests_report.md${MERGE ? '（已执行并库）' : '（未并库，加 --merge 执行）'}`);
