// ==================== 串行判题队列 ====================
// 不变式：同一时刻在跑的判题任务至多一个（其中至多一个 gcc + 一个被测进程）。
// 任何绕过 enqueue 直接调用 worker 的行为都是 bug。

const MAX_DEPTH = 8;
let chain = Promise.resolve();
let pending = 0;

export function enqueue(task) {
  if (pending >= MAX_DEPTH) {
    return Promise.reject(Object.assign(new Error('判题队列已满（可能有一批任务在排队），请稍候再试'), { status: 429 }));
  }
  pending++;
  const run = chain.then(task);
  chain = run.then(() => {}, () => {});   // 失败不阻断后续排队
  const dec = () => { pending--; };
  run.then(dec, dec);
  return run;
}

export function stats() {
  return { depth: pending, busy: pending > 0 };
}
