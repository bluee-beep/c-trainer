# c-trainer — C 语言本地练习站

以翁恺（浙大）《C语言程序设计》MOOC 的 PTA 题目集（38 题）为题库的本地练习工具：
在浏览器里看题、写代码，由本机 gcc 真实编译运行，逐测试点判分（AC/WA/TLE/RE/CE），
失败时展示 输入/期望/实际 的 diff；每题配「思路提示 → 完整讲解 → 参考代码」分级题解。

## 快速开始

要求：Windows + Node 18+ + MinGW gcc 已安装并在 PATH 中（`gcc --version` 能跑通）。

- 双击 `start.cmd`（启动服务并自动打开浏览器），或
- 命令行：`node server.mjs`，然后打开 <http://127.0.0.1:8790>

> 注意：请始终通过 `http://127.0.0.1:8790` 访问（换用其他主机名/端口会因浏览器同源策略丢失本地进度与草稿）。

启动失败时：窗口不会闪退消失，错误信息留在屏幕上，同时也写进 `state/launch.log`（每次启动追加一段）。

## 特性

- **真判题**：本地 gcc 编译运行用户代码，逐测试点判定；1MB 输出上限、超时杀进程树、可随时取消
- **分级题解**：思路提示（卡住时看）→ 完整讲解（做完对照）→ 参考代码（二次确认）
- **失败点复盘**：输入 / 期望 / 实际 三方对比 + 行级、字符级 diff
- **PTA 可移植性提示**：`conio.h`/`getch()`/`Sleep()`/`%I64d` 等"本机过、PTA 不过"的写法预警
- **进度保存**：草稿自动保存、通过记录、解锁状态（localStorage，可导出/导入备份）
- **零依赖**：只用 Node 内置模块，无 npm install、无构建步骤；编辑器（CodeMirror）本地内置，离线可用

## 目录结构

```
server.mjs          本地服务入口（静态文件 + JSON API，仅绑定 127.0.0.1）
start.cmd           双击启动器
judge/              判题核心：编译、运行、比对、diff（不感知 http）
content/            题库数据读取
lint/               PTA 可移植性检查
web/                前端（单页 + 编辑器，浏览器直接加载，无构建）
data/               题库数据与原始资料快照
tools/              内容管线：解析、校验脚本
state/              运行期状态（提交历史、草稿落盘；可随时删除）
.work/              编译运行临时目录（启动时清空；可随时删除）
```

## 开发命令

```bash
node server.mjs                 # 启动服务
node tools/check_data.mjs       # 题库数据完整性校验
node tools/verify_solutions.mjs # 参考解 × 测试点 全量校验
```

## 题源与许可

- 题目来自 PTA 平台 / 翁恺 MOOC 课程题集，题目作者署名随题保留
- 题解汇总参考 CSDN 文章（作者 fjinhao）：<https://blog.csdn.net/fjinhao/article/details/46853171>
- 本项目仅供个人学习使用

## 已知偏差（相对 PTA 在线判题）

- 本机 MinGW 的 `long` 为 4 字节（PTA/Linux 为 8 字节）——涉及大数请用 `long long`
- 本地不限内存；时限按题放宽并同时展示 PTA 标注值
- 本地判题仅供练习反馈，本地 AC 不保证 PTA AC（见 PTA 可移植性提示）
