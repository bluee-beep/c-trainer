// ==================== fetch 封装 ====================
// 带超时、错误归一化、外部取消信号；服务端错误统一为 Error(message)

export async function api(path, { method = 'GET', body, timeoutMs = 60000, signal } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('请求超时', 'TimeoutError')), timeoutMs);
  const onAbort = () => ctrl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || (data && data.ok === false)) {
      const msg = data?.error?.message || `请求失败（HTTP ${res.status}）`;
      throw new Error(msg);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      const reason = ctrl.signal.reason;
      if (reason && reason.name === 'TimeoutError') throw new Error('请求超时——判题可能仍在进行，请稍后重试');
      throw Object.assign(new Error('已取消'), { cancelled: true });
    }
    if (err instanceof TypeError) throw new Error('无法连接本地服务——请确认 node server.mjs 仍在运行');
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}
