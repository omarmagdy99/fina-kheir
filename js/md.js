import { esc } from './ui.js';

export function renderMarkdown(text) {
  const safe = esc(text);
  
  const lines = safe.split('\n');
  const blocks = [];
  let currentBlock = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    
    if (trimmed === '') {
      currentBlock = null;
      continue;
    }

    const ulMatch = line.match(/^[-*]\s+(.*)/);
    /* أي رقم مش «1.» بس — «2.» و«3.» لازم يكملوا نفس القايمة */
    const olMatch = line.match(/^\s*\d+\.\s+(.*)/);

    if (ulMatch) {
      if (!currentBlock || currentBlock.type !== 'ul') {
        currentBlock = { type: 'ul', items: [] };
        blocks.push(currentBlock);
      }
      currentBlock.items.push(ulMatch[1]);
    } else if (olMatch) {
      if (!currentBlock || currentBlock.type !== 'ol') {
        currentBlock = { type: 'ol', items: [] };
        blocks.push(currentBlock);
      }
      currentBlock.items.push(olMatch[1]);
    } else {
      if (!currentBlock || currentBlock.type === 'ul' || currentBlock.type === 'ol') {
        currentBlock = { type: 'p', lines: [] };
        blocks.push(currentBlock);
      }
      currentBlock.lines.push(line);
    }
  }

  const parseInline = (s) => {
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/_([^_]+)_/g, '<em>$1</em>');
  };

  const frag = document.createDocumentFragment();
  for (const b of blocks) {
    if (b.type === 'ul' || b.type === 'ol') {
      const el = document.createElement(b.type);
      for (const item of b.items) {
        const li = document.createElement('li');
        li.innerHTML = parseInline(item);
        el.appendChild(li);
      }
      frag.appendChild(el);
    } else if (b.type === 'p') {
      const p = document.createElement('p');
      p.innerHTML = parseInline(b.lines.join('<br>'));
      frag.appendChild(p);
    }
  }

  return frag;
}
