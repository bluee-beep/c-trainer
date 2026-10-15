# c-trainer — 架构文档

> 本文件是架构的镜像：目录职责、判题流程、关键约束。架构级变更必须同步更新本文档。

## 项目定位

**本地 C 语言练习站**（单人使用，Windows）：
浏览器写代码 → 本机 gcc 真实编译运行 → 逐测试点判分 → 分级题解（提示/讲解/参考代码）。
题库：翁恺（浙大）《C语言程序设计》MOOC 的 PTA 题目集，38 题（02-0 ~ 11-1）。

**非目标**：沙箱隔离、多用户、账号、Special Judge、内存限制强制执行、在线部署。

## 硬约束（违反即回归）

1. **零依赖**：禁止 npm 包与 CDN，仅用 Node 内置模块；前端原生 ESM + 本地内置 CodeMirror。
2. **仅绑定 127.0.0.1**，固定端口 8790（换 origin = 用户 localStorage 进度丢失）。
3. **项目路径必须纯 ASCII 且无空格**（MinGW 工具链要求；`server.mjs` 启动自检）。
4. 对人可见的内容（界面文案、注释、文档、日志）一律中文；机器结构（变量/函数/文件名）英文。

## 目录结构与职责

```
server.mjs        入口：HTTP 服务（静态文件 web/ + JSON API）+ 启动自检 + gcc 探测
start.cmd         双击启动（node server.mjs --open）
judge/            判题核心（纯逻辑，不感知 http、不感知数据存储）
  queue.mjs       串行队列：同一时刻最多 1 个编译 + 1 个被测进程
  worker.mjs      一次提交编排：写 main.c → 编译 → 热身 → 逐点运行 → 聚合判定
  compile.mjs     gcc 调用（30s 超时）、诊断清洗（相对路径、8KB 截断）
  runpoint.mjs    单测试点：stdin 写入/EPIPE、计时、超时、输出上限、退出码
  debug.mjs       逐步调试：DWARF 行表断点 + gdb continue 逐停（每步位置+变量）；
                  程序输出经 run 重定向单独读回；调试版额外链接 debug_prelude.c
  process-tree.mjs 子进程登记、kill、taskkill 兜底、进程退出时同步清场
  compare.mjs     输出归一化比对（PTA 风格）
  diff.mjs        首个差异行 ±2 行上下文 + 字符级 diff
  verdict.mjs     判定常量、退出码→原因映射、聚合规则
content/store.mjs 题库数据读取（mtime 缓存）
lint/portability.mjs  PTA 可移植性检查（正则；不阻断，仅提示）
web/              前端单页（hash 路由），零构建原生 ESM：
  index.html      外壳（vendor 脚本前置 + module 入口）
  app.js          路由、题单/题目页渲染、上下题导航、判题交互、我的笔记、解锁流、设置（导出/导入/重置）
  api.js          fetch 封装（超时 / AbortController 取消 / 错误归一）
  storage.js      localStorage 进度（草稿/笔记/解锁/通过/尝试数）+ 导出导入
  editor.js       CodeMirror 封装（文件缺失自动降级 textarea）
  markdown.js     迷你 Markdown 渲染器（先整体转义再拼 HTML，无注入面）
  diffview.js     失败点 diff 渲染（行级表 + 字符级差异段）
  styles.css      设计系统（暗色主题 + CodeMirror 暗色适配）
  vendor/codemirror/  本地内置 CodeMirror 5.65（离线可用，MIT）
data/problems/*.json   每题：元数据 + 题面块 + 测试点（唯一真源）
data/solutions/*.c     参考代码（真 .c 文件）
data/hints/*.md        思路提示     data/explain/*.md  完整讲解
data/source/           原始资料快照（CSDN 文章文本/HTML；只读留档）
data/_parsed/          解析中间产物（可重生成；非真源）
tools/extract_article_text.mjs  原始 HTML → csdn_text.txt（pre 块原样保护，嵌套 <pre><code> 处理）
tools/parse_article.mjs    文章文本 → problems/solutions/_parsed（默认不覆盖已存在文件；--force 慎用）
tools/check_data.mjs       题库 schema/完整性校验（扩展测试点 reviewed 门禁）
tools/verify_solutions.mjs 参考解 × 全部测试点 校验（--mark 记录 solutionVerified）
state/             运行期状态：notes/*.md 与 drafts/*.c（浏览器 localStorage 的磁盘镜像）
                   + launch.log 启动日志。删掉不影响服务运行，只丢失"重装浏览器后能捡回"
.work/             编译运行临时目录（固定单目录；启动时清空）
.work-verify/      全量校验专用临时目录（避免与服务争用）
```

## 判题流程（时序）

```
写 main.c（UTF-8 无 BOM、LF）到 .work/
→ gcc 编译（cwd=.work，相对路径 main.c → 诊断干净；30s 超时）
→ 首点热身运行（不计时，预热 Defender/加载器）
→ 逐测试点：写 stdin（不以此结尾则补 \n，必须 end）→ 计时 → 超时 kill / 1MB 上限 kill
   → 收 Buffer 分片 → 归一化比较（\r\n→\n、逐行 rstrip、去末尾空行）
→ 聚合 verdict → 返回逐点结果 + 失败点 diff
```

## 逐步调试（时序）

```
main.c + debug_prelude.c → gcc -O0 -g 编译 → objdump 读 DWARF 行表（main.c 语句入口地址）
→ gdb 脚本：每地址一个断点 → run < stdin > 输出文件 → continue 循环逐停
   （每停：frame + info args + info locals；程序输出重定向进文件、事后单独读回）
→ 解析为步骤数组（信号=崩溃、@@TRUNCATED@@=截断、外部超时/取消）→ 前端渲染
   （与上一步不同的变量标蓝、连续重复 ×N、崩溃步红底）
```

## 判定规则

| 判定 | 判据 |
|---|---|
| CE | 编译失败（展示 gcc 原文，相对路径，截断 8KB） |
| TLE | **自己的定时器触发**（不靠退出码——我们 kill 时退出码不可信） |
| OLE | 输出累计 >1MB，立即 kill |
| RE | 未被我们 kill 且退出码非 0：0xC0000005 非法内存访问 / 0xC0000094 整数除零 / 0xC000001D 非法指令（-O2 可能把已知除零优化为陷阱）/ 0xC00000FD 栈溢出 / 3 abort / 其它显示原文；stderr 仅作展示不参与判定 |
| WA / AC | 归一化后与期望输出比较 |

## Windows / MinGW 已知坑（已实测）

- `long` = 4 字节（PTA/Linux 为 8）→ 大数必须 `long long`；题库 07-2 参考解已修正
- `%lld` 需编译参数 `-D__USE_MINGW_ANSI_STDIO=1`（本机 MinGW 走 msvcrt 格式化族）
- 程序 stdout 经 CRT 文本模式输出为 CRLF（管道也如此）→ 比对必须双向归一
- `gets()` 在本机可编译（仅提示不拦截）；`conio.h`/`getch`/`Sleep`/`%I64d` 本机过、PTA 不过 → linter 提示
- 杀进程：先 `child.kill()`，300ms 兜底 `taskkill /F /T /PID`；所有 spawn 带 `windowsHide:true`
- **gdb `step/next` 的语义是「执行到不同的源码行」**：单行写法的循环（`for (i=0;i<n;i++) s+=i;`）
  整段只报一步、迭代被吞；紧凑死循环（`while(1) i++;`）行号永不变 → gdb 内部无限单步、命令永不返回。
  故逐步调试用「行表断点 + `continue`」：`objdump --dwarf=decodedline` 取语句入口地址逐个下断点
- gdb 8.1 的 `-ex/--eval-command` 传含空格的命令会解析错乱；Git Bash(MSYS) 还会改写 `file:line`
  形态的参数 → gdb 命令一律写进脚本文件，且只用地址断点（无歧义）
- gdb 打印退出码是**八进制**（`030000000005` = 0xC0000005）；崩溃以 `received signal` 行为准
- 调试版额外链接 `debug_prelude.c`（构造函数 `setvbuf(stdout, _IONBF)`）：调试时 stdout 重定向到文件
  默认全缓冲，程序崩溃/被杀时输出整段丢失（MSVCRT 的 `_IOLBF` 名不副实，必须 `_IONBF`）
- stdin EPIPE（程序不读输入就退出）：必须吞掉 `child.stdin.on('error')`，否则服务崩溃
- Defender 首跑 exe 有延迟 → 热身运行 + baseline（≈83ms）扣除，UI 同时显示 PTA 标注/本地限/实测三者
- gcc 诊断恒为英文（`--disable-nls`）
- **`start.cmd` 必须「纯 ASCII + CRLF」**：cmd.exe 解析批处理按字节偏移推进，文件含非 ASCII 会累计漂移，
  把中文片段当命令执行 → 脚本在中途（如 `if` 块内）终止、窗口一闪即退、浏览器打不开。实测四组：
  ASCII+LF ✓ / 中文+LF ✗（多条垃圾命令，脚本死透）/ 中文+CRLF 短文件 ✓ / 中文+CRLF 真实文件 ⚠（仍冒一条
  `'配' 不是内部或外部命令`）——故启动器一个中文字都不留，中文提示一律由 node 打印（走 WriteConsoleW，
  任意代码页都正确）并落 `state/launch.log`。`.gitattributes` 的 `eol=crlf` 只保证行尾：工作区文件被工具以
  LF 覆写时 git 因 text 归一化**看不出差异**，改完必须用字节计数/`od -c` 验证

## 编码规约

UTF-8 无 BOM、LF 写入（**唯一例外：`start.cmd` 必须纯 ASCII + CRLF**，cmd.exe 遇非 ASCII 会字节偏移错位）；
gcc 输入/执行字符集均为 UTF-8；pipe 无代码页转换；
**绝不做 GBK 解码**；比较用 Buffer 归一化后字节，展示时才 utf8 解码。

## 数据 Schema（每题 JSON 要点）

- `tests[]` 是唯一真源（样例也在其中，`origin:"sample"`）；`input` 一律以 `\n` 结尾
- 扩展测试点必须带 `verifiedBy`（differential | hand | gen）且 `reviewed: true` 才放行（check_data 门禁）
- 大段内容（代码/提示/讲解）存真文件，JSON 只存路径：`content.{solutionFile,hintFile,explainFile}`
- 加一道新题 = 4 个文件：`problems/<id>.json` + `solutions/<id>.c` + `hints/<id>.md` + `explain/<id>.md`

## API 契约

统一：JSON、`Cache-Control: no-store`、body ≤1MB、POST 要求 `Content-Type: application/json`、Host 白名单。

- `GET  /api/health` → node/gcc/gdb/工作目录/队列深度
- `GET  /api/problems` → 章节分组题单
- `GET  /api/problems/:id` → 题面 + 样例 + 限额（id 白名单 `/^\d{2}-\d$/`）
- `GET  /api/problems/:id/:part`（hint|explain|solution）→ 分级内容
- `POST /api/run {code, stdin, timeoutMs}` → 编译 + 单次运行（自测）
- `POST /api/debug {code, stdin?, maxSteps?}` → gdb 逐语句追踪：steps[]（函数/文件:行/源码/变量）
  + 程序输出 + 结束方式（exit|crash|truncated|timeout|cancelled）；默认 500 步，上限 2000
- `POST /api/judge {problemId, code}` → 逐测试点结果 + diff + lint
- `POST /api/backup {kind: notes|drafts, problemId, content}` → 写 `state/` 磁盘镜像（≤64KB；
  kind 白名单 + id 白名单，参数非法 400/413，绝不拼出越界路径）
- `GET  /api/backup` → 读回全部镜像 `{notes:{id:text}, drafts:{id:text}}`
- 取消：客户端断开（req close）→ 后端 kill 当前子进程

## 前端规约

- 题单行对齐契约：笔记标必须排在**分数之前** + 后三列固定列宽（`app.js` 列序 ↔ `styles.css`
  列模板一一对应；每行是独立 grid，任何宽度变化都会让分数列竖向漂移）
- 题面（来自 CSDN 的文本）渲染**只用 `textContent` + `pre-wrap`**，永不 innerHTML
- 讲解（作者手写 Markdown）走迷你渲染器：先全转义再拼 HTML，不透传内联 HTML
- CodeMirror 文件缺失时自动降级 `<textarea>`
- 固定 `http://127.0.0.1:8790` 打开；草稿与笔记 **localStorage 是唯一真源**，另异步镜像到
  `state/`（写失败只提示"未落盘"，不打断作答）；重装浏览器后经题单页「从磁盘恢复」补回
  ——**只补本地不存在的键**，刻意清空的内容不会被复活

## 常用命令

```bash
node server.mjs                  # 启动（--open 自动开浏览器）
node --watch server.mjs          # 开发热重启（重启后靠启动清场兜底子进程）
node tools/check_data.mjs        # 题库校验
node tools/verify_solutions.mjs  # 参考解全量校验
```
