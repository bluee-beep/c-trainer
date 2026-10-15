// ==================== 代码编辑器封装 ====================
// 优先 CodeMirror 5（本地内置）；文件缺失时自动降级为 <textarea>，功能不中断。

export function createEditor(container, { value = '', onChange } = {}) {
  if (window.CodeMirror) {
    const cm = window.CodeMirror(container, {
      value,
      mode: 'text/x-csrc',
      lineNumbers: true,
      indentUnit: 4,
      tabSize: 4,
      indentWithTabs: false,
      autoCloseBrackets: true,
      matchBrackets: true,
      viewportMargin: 40,
    });
    cm.on('change', () => onChange?.(cm.getValue()));
    return {
      getValue: () => cm.getValue(),
      setValue: (v) => cm.setValue(v),
      focus: () => cm.focus(),
      refresh: () => cm.refresh(),
      kind: 'codemirror',
    };
  }

  // ---- 降级：textarea（Tab 键插入 4 空格） ----
  const ta = document.createElement('textarea');
  ta.className = 'fallback';
  ta.spellcheck = false;
  ta.value = value;
  ta.addEventListener('input', () => onChange?.(ta.value));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: t } = ta;
      ta.setRangeText('    ', s, t, 'end');
      onChange?.(ta.value);
    }
  });
  container.appendChild(ta);
  return {
    getValue: () => ta.value,
    setValue: (v) => { ta.value = v; },
    focus: () => ta.focus(),
    refresh: () => {},
    kind: 'textarea',
  };
}
