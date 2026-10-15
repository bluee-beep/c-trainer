// ==================== 本地进度存储（localStorage） ====================
// 结构：{ drafts: {pid: code}, notes: {pid: text}, unlocked: {pid: {hint, explain, solution}},
//         passed: {pid: {at, points}}, attempts: {pid: n} }
// 注意：数据以 origin 为界——始终通过 http://127.0.0.1:8790 访问才不会丢。
// 新增字段只需加进 emptyStore()：读盘与导入都是 { ...emptyStore(), ...data }，
// 旧数据缺字段自动补默认值，旧版本导出文件也能导入。

const KEY = 'c-trainer:v1';

function emptyStore() {
  return { drafts: {}, notes: {}, unlocked: {}, passed: {}, attempts: {} };
}

export function loadStore() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyStore();
    const data = JSON.parse(raw);
    return { ...emptyStore(), ...data };
  } catch {
    return emptyStore();
  }
}

export function saveStore(store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch { /* 存储满/隐私模式：静默降级（该次会话仍可用） */ }
}

export function exportStore(store) {
  const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `c-trainer-progress-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function importStore(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (typeof data !== 'object' || data === null) throw new Error('格式不正确');
        resolve({ ...emptyStore(), ...data });
      } catch (e) {
        reject(new Error(`进度文件解析失败：${e.message}`));
      }
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsText(file);
  });
}

export function resetStore() {
  localStorage.removeItem(KEY);
}
