// ==================== 判定常量与聚合 ====================

export const V = {
  AC: 'AC',   // 通过
  WA: 'WA',   // 答案错误
  TLE: 'TLE', // 运行超时
  RE: 'RE',   // 运行错误
  CE: 'CE',   // 编译错误
  OLE: 'OLE', // 输出超限
  OK: 'OK',   // 自测运行正常（不比对）
};

export const VERDICT_LABEL = {
  AC: '通过',
  WA: '答案错误',
  TLE: '运行超时',
  RE: '运行错误',
  CE: '编译错误',
  OLE: '输出超限',
  OK: '运行正常',
  CANCELLED: '已取消',
};

// Windows 异常退出码 → 人话（实测收录，勿凭记忆修改）
const REASON_BY_CODE = {
  3221225477: '非法内存访问（空指针 / 数组越界等）',      // 0xC0000005
  3221225620: '整数除零',                                    // 0xC0000094
  3221225501: '非法指令（编译期已知的除零会被 -O2 优化成陷阱指令）', // 0xC000001D
  3221225725: '栈溢出（递归过深 / 局部数组过大）',          // 0xC00000FD
  3: '调用了 abort()',
};

export function exitReason(code) {
  return REASON_BY_CODE[code] ?? `进程异常退出（退出码 ${code}）`;
}

// 聚合：取第一个非 AC 测试点的判定；全 AC 则 AC
export function aggregate(points) {
  const bad = points.find((p) => p.verdict !== V.AC);
  return bad ? bad.verdict : V.AC;
}
