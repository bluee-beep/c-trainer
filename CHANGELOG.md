# 更新日志

## [未发布]

### 2026-10-15 · 分级题解内容（Step 6）

- 全 38 题完成「思路提示 + 完整讲解」两级题解（`data/hints/*.md` × 38、`data/explain/*.md` × 38）
- 讲解规格（用户确认的 02-2 样板）：核心思想（含代码骨架）/ 关键陷阱 / 易错点 / 涉及知识点 /
  参考代码点评（有则写）/ 自测用例（引用已差分验证的真实期望值）
- 点评覆盖本站教学主线：不必要的特殊情况（02-2、07-1、10-4）、可移植性活教材（07-2 的 long 陷阱）、
  死代码识别（10-2 被遮蔽的 strstr）、结构表达力（11-1 字段换序）、浮点陷阱（11-0 的 -0.0）、
  统一模式教学（"前置空格"无尾空格、"计数器 % 6"分组、"状态结算"字符流）
- `check_data` 全库校验 0 警告（hints/explain 警告清零）

### 2026-10-15 · 扩展测试点与差分验证（Step 5）

- 新增 `tools/gen_tests.mjs`：38 个**独立 Node 模型解**（依据题面手写）+ 200 余个边界用例，
  与 C 参考解逐例差分对质；`--merge` 并库后每题 4~10 个测试点，
  **题库合计 248 个测试点，参考解 248/248 全绿**（`verifiedBy: differential`、`reviewed: true`）
- 关键差分用例覆盖：07-2 的 2³¹ 边界（`long` 陷阱题眼）、04-4 的 N 次边界与负数终止、
  06-3 的连续空格与终止符边界、04-2 的对齐空格、11-0 的 -0.0 陷阱、04-1 全部位数 3~7
- 差分验证抓到并裁决 3 处不一致：
  - **06-2**：模型链式 replace 缺陷（先转大写再转小写吞掉了原小写）——修模型
  - **08-1**：参考解 `while(a[i])` 对整数 0 漏计数字——题目约束"正整数"，属超纲输入（已换成合规用例）；
    评审预言的该脆弱点得到实证，对合规数据参考解正确
  - **11-0**：参考解以 `fabs < 0.05` 归零拒绝 -0.0（题面明确要求）——模型对齐
- 复核：`verify_solutions` 38/38 题 × 248 点全绿；`check_data` 门禁通过

### 2026-10-15 · 内容管线与参考解校验（Step 3–4）

- **数据源入库**：`data/source/`（csdn_text.txt + csdn_raw.html + 来源说明，含抓取日期与版权备注）
- **提取缺陷修复（重要）**：发现 v1 提取脚本对全文做空白折叠，损坏了 04-2 九九表对齐空格与**全部代码缩进**——
  新增 `tools/extract_article_text.mjs`（pre 块整体保护 + 嵌套 `<pre><code>` 处理 + 实体还原）；
  重提取后全库对比：**唯一受影响题目是 04-2**（期望输出恢复 `%-4d` 对齐语义），其余 37 题样例零变化
- **解析器** `tools/parse_article.mjs`：38 题 → problems/*.json + solutions/*.c + `_parsed/` 审计；
  已处理 `\xa0` 分隔行、`# include` 带空格、03-1/03-2/04-4 缺作者、内联「输入格式：」（07-0/07-1/10-0）、
  多行块（03-4/04-2/05-2）、04-4 硬折行与 `×`→`&times` 实体损坏、CSDN 尾注剔除
- **人工核对**：三处上标压平修复（04-1 `1³+5³+3³`、07-0 `10¹⁰⁰`、07-2 `[-2³¹, 2³¹]`）；
  `data/index.json` 章节主题定稿（02 变量与计算 / 03 条件判断 / 04 循环基础 / 05 循环进阶 /
  06 数据类型与格式化 / 07 数值与函数综合 / 08 数组 / 10 字符串 / 11 结构类型）
- **数据门禁** `tools/check_data.mjs`：38 题校验通过（扩展测试点 reviewed 门禁、index 双向一致）
- **全量校验** `tools/verify_solutions.mjs`：**38/38 题、49/49 测试点全绿**；07-2 参考解修正
  （`long`→`long long`：MinGW long=4 字节、PTA/Linux=8 字节的溢出陷阱）；38 题已标记 solutionVerified

### 2026-10-15 · 判题核心（Step 2）

- **judge/ 全套模块**：`queue`（串行队列，深度上限 8）、`compile`（终稿参数、诊断清洗截断）、
  `runpoint`（stdin EPIPE 吞噬 + 必 end、超时 kill、1MB 输出上限、退出码判定）、
  `compare`（CRLF 双向归一 + 逐行 rstrip + 去尾空行）、`diff`（首个差异行 ±2 上下文 + 字符级差异段）、
  `verdict`（实测 RE 码表）、`process-tree`（taskkill /T 兜底、进程退出同步清场）、`worker`（编排：热身运行 + baseline 扣除）
- **lint/portability.mjs**：PTA 可移植性提示（conio.h / getch / Sleep / scanf_s / %I64d / M_PI / gets…）
- **content/store.mjs** 与 API：`/api/problems`、`/api/problems/:id[/:part]`、`/api/run`（自测）、`/api/judge`（判题）；
  客户端断线自动取消（kill 在跑进程）
- **端到端实测全绿**：参考解 AC 7/7（baseline 81ms 扣除后逐点净耗时 0~1ms）；错解 WA（两个失败点附输入/期望/实际 + 字符级 diff）；
  CE（相对路径诊断原文）；TLE（2.17s 杀）；OLE（1MB 即杀）；conio.h/getch 双警告；
  **10s 超时死循环在客户端 1s 断线后 2s 内被取消杀灭，服务器存活、无进程残留**

### 2026-10-15 · 骨架与冒烟（Step 0–1）

- **环境冒烟全部通过**（Step 0）：
  - 编译参数定稿：`gcc -std=gnu11 -O2 -Wall -fmax-errors=20 -pipe -D__USE_MINGW_ANSI_STDIO=1 main.c -o main.exe -lm`
  - 实测确认：`%lld` 正常（需 `-D__USE_MINGW_ANSI_STDIO=1`）；中文 UTF-8 字节无损；管道输出为 CRLF（比对须双向归一）；诊断显示相对路径
  - 判题行为实测：EPIPE 吞噬有效（父进程不崩）；超时 kill 2176ms 落地；输出上限 1MB 于 332ms 即杀；baseline（spawn+运行+close 全链路）中位数 ≈ 83ms
  - RE 退出码实测：空指针 = 3221225477 (0xC0000005)；**除零 = 3221225501 (0xC000001D)**——`-O2` 把编译期已知除零优化为非法指令陷阱，与评审预期的 0xC0000094 不同，码表按实测收录
- **项目骨架**（Step 1）：`server.mjs`（静态服务 + `/api/health` + Host 白名单 + ASCII 路径自检）、`start.cmd`、占位首页、README/CHANGELOG/CLAUDE.md、`.gitignore`
