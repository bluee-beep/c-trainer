// ==================== 迷你 Markdown 渲染器 ====================
// 仅支持讲解/提示内容用到的子集：标题(#{1,3})、无序/有序列表、围栏代码、
// 引用、段落、**粗体**、`行内代码`。
// 安全策略：先整体转义，再拼 HTML——不支持内联 HTML 透传，无注入面。

function esc(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(s) {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

export function renderMarkdown(md) {
  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let para = [];
  let list = null;   // { tag, items }

  const flushPara = () => {
    if (para.length) {
      html.push(`<p>${para.map(inline).join('<br>')}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      html.push(`<${list.tag}>${list.items.map((it) => `<li>${inline(it)}</li>`).join('')}</${list.tag}>`);
      list = null;
    }
  };
  const flushAll = () => { flushPara(); flushList(); };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 围栏代码块
    const fence = line.match(/^```/);
    if (fence) {
      flushAll();
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
      html.push(`<pre class="md-code"><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    // 标题（# → h2，## → h3，### → h4——正文本身已是页面内容）
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      flushAll();
      const lvl = h[1].length + 1;
      html.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }

    // 列表
    const ul = line.match(/^-\s+(.*)$/);
    const ol = line.match(/^(\d+)\.\s+(.*)$/);
    if (ul || ol) {
      flushPara();
      const tag = ul ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push(ul ? ul[1] : ol[2]);
      continue;
    }

    // 引用（连续多行合并）
    if (/^>\s?/.test(line)) {
      flushAll();
      const buf = [line.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1])) buf.push(lines[++i].replace(/^>\s?/, ''));
      html.push(`<blockquote>${buf.map(inline).join('<br>')}</blockquote>`);
      continue;
    }

    // 空行 = 段落边界
    if (!line.trim()) { flushAll(); continue; }

    para.push(line.trim());
  }
  flushAll();
  return html.join('\n');
}
