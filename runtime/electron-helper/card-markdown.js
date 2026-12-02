'use strict';

// The transcript is model output. Build only known DOM elements and treat all source HTML as text.
function renderCardMarkdown(target, source, appendImage) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let line = 0;

  function appendInline(parent, text) {
    const tokens = /!\[([^\]\r\n]*)\]\((<[^>\r\n]+>|[^)\r\n]+)\)|(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*)/g;
    let start = 0;
    for (const match of text.matchAll(tokens)) {
      parent.append(text.slice(start, match.index));
      if (match[2]) {
        const source = match[2].trim().replace(/^<|>$/g, '');
        if (appendImage) appendImage(parent, source, match[1]);
        else parent.append(match[0]);
        start = match.index + match[0].length;
        continue;
      }
      const code = match[0].startsWith('\x60');
      const span = document.createElement(code ? 'code' : 'strong');
      span.textContent = match[0].slice(code ? 1 : 2, code ? -1 : -2);
      parent.append(span);
      start = match.index + match[0].length;
    }
    parent.append(text.slice(start));
  }

  const fence = /^\s*(\x60{3,}|~{3,})\s*([\w+-]*)/;
  const heading = /^\s*(#{1,6})\s+(.+)$/;
  const listItem = /^\s*(?:(\d+)[.)]|[-+*])\s+(.+)$/;
  while (line < lines.length) {
    const value = lines[line++];
    if (!value.trim()) continue;
    const code = value.match(fence);
    const title = value.match(heading);
    const list = value.match(listItem);
    if (code) {
      const body = [];
      const end = new RegExp('^\\s*' + code[1][0] + '{' + code[1].length + ',}\\s*$');
      while (line < lines.length && !end.test(lines[line])) body.push(lines[line++]);
      line += 1;
      const pre = document.createElement('pre');
      const block = document.createElement('code');
      block.textContent = body.join('\n');
      pre.append(block);
      target.append(pre);
    } else if (title) {
      const element = document.createElement('h' + Math.min(6, title[1].length + 2));
      appendInline(element, title[2]);
      target.append(element);
    } else if (list) {
      const element = document.createElement(list[1] ? 'ol' : 'ul');
      if (list[1]) element.start = Number(list[1]);
      let item = list;
      while (item) {
        const entry = document.createElement('li');
        appendInline(entry, item[2]);
        element.append(entry);
        const next = lines[line]?.match(listItem);
        item = next && Boolean(next[1]) === Boolean(list[1]) ? next : null;
        if (item) line += 1;
      }
      target.append(element);
    } else {
      const paragraph = [value];
      while (
        line < lines.length &&
        lines[line].trim() &&
        !fence.test(lines[line]) &&
        !heading.test(lines[line]) &&
        !listItem.test(lines[line])
      )
        paragraph.push(lines[line++]);
      const element = document.createElement('p');
      appendInline(element, paragraph.join('\n'));
      target.append(element);
    }
  }
}
