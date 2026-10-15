# 更新日志

## [未发布]

### 2026-10-15 · 骨架与冒烟（Step 0–1）

- **环境冒烟全部通过**（Step 0）：
  - 编译参数定稿：`gcc -std=gnu11 -O2 -Wall -fmax-errors=20 -pipe -D__USE_MINGW_ANSI_STDIO=1 main.c -o main.exe -lm`
  - 实测确认：`%lld` 正常（需 `-D__USE_MINGW_ANSI_STDIO=1`）；中文 UTF-8 字节无损；管道输出为 CRLF（比对须双向归一）；诊断显示相对路径
  - 判题行为实测：EPIPE 吞噬有效（父进程不崩）；超时 kill 2176ms 落地；输出上限 1MB 于 332ms 即杀；baseline（spawn+运行+close 全链路）中位数 ≈ 83ms
  - RE 退出码实测：空指针 = 3221225477 (0xC0000005)；**除零 = 3221225501 (0xC000001D)**——`-O2` 把编译期已知除零优化为非法指令陷阱，与评审预期的 0xC0000094 不同，码表按实测收录
- **项目骨架**（Step 1）：`server.mjs`（静态服务 + `/api/health` + Host 白名单 + ASCII 路径自检）、`start.cmd`、占位首页、README/CHANGELOG/CLAUDE.md、`.gitignore`
