# 更新日志

## [未发布]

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
