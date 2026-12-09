function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineText(escapedText: string): string {
  return escapedText
    .replace(/\*\*(\S(?:(?!\*\*).)*?\S|\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)/g, '<em>$1</em>');
}

function renderInlineMarkdown(rawLine: string): string {
  const codePattern = /`([^`\n]+)`/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codePattern.exec(rawLine)) !== null) {
    if (match.index > lastIndex) {
      result += formatInlineText(escapeHtml(rawLine.slice(lastIndex, match.index)));
    }
    result += `<code>${escapeHtml(match[1])}</code>`;
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < rawLine.length) {
    result += formatInlineText(escapeHtml(rawLine.slice(lastIndex)));
  }

  return result;
}

export function renderNoteMarkdown(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let listItems: string[] = [];
  let paragraphLines: string[] = [];

  const flushList = (): void => {
    if (listItems.length > 0) {
      blocks.push(`<ul>${listItems.join('')}</ul>`);
      listItems = [];
    }
  };

  const flushParagraph = (): void => {
    if (paragraphLines.length > 0) {
      blocks.push(`<p>${paragraphLines.join('<br />')}</p>`);
      paragraphLines = [];
    }
  };

  for (const line of lines) {
    const bulletMatch = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(`<li>${renderInlineMarkdown(bulletMatch[1])}</li>`);
      continue;
    }

    if (line.trim().length === 0) {
      flushList();
      flushParagraph();
      continue;
    }

    flushList();
    paragraphLines.push(renderInlineMarkdown(line));
  }

  flushList();
  flushParagraph();

  return blocks.join('');
}
