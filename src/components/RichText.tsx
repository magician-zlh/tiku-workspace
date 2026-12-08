import { useMemo } from 'react';
import katex from 'katex';

type Segment =
  | { type: 'text'; value: string }
  | { type: 'math'; value: string; display: boolean };

const TOKEN_PATTERN =
  /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$(?!\$)(?:\\.|[^$\n])*?(?<!\\)\$)/g;

export function hasLatex(text?: string | null): boolean {
  return /(\$\$|\\\[|\\\(|(?<!\\)\$)/.test(String(text ?? ''));
}

function parseRichText(text: string): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  TOKEN_PATTERN.lastIndex = 0;
  while ((match = TOKEN_PATTERN.exec(text))) {
    if (match.index > cursor) {
      segments.push({ type: 'text', value: text.slice(cursor, match.index) });
    }
    const token = match[0];
    let display = false;
    let formula = '';
    if (token.startsWith('$$')) {
      display = true;
      formula = token.slice(2, -2);
    } else if (token.startsWith('\\[')) {
      display = true;
      formula = token.slice(2, -2);
    } else if (token.startsWith('\\(')) {
      formula = token.slice(2, -2);
    } else {
      formula = token.slice(1, -1);
    }
    if (formula.trim()) {
      segments.push({ type: 'math', value: formula.trim(), display });
    } else {
      segments.push({ type: 'text', value: token });
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) {
    segments.push({ type: 'text', value: text.slice(cursor) });
  }
  return segments;
}

export function RichText({ text, className = '' }: { text?: string | null; className?: string }) {
  const content = String(text ?? '');
  const segments = useMemo(() => parseRichText(content), [content]);

  return (
    <span className={`rich-text ${className}`.trim()}>
      {segments.map((segment, index) => {
        if (segment.type === 'text') {
          return <span key={index}>{segment.value}</span>;
        }
        let html = '';
        try {
          html = katex.renderToString(segment.value, {
            displayMode: segment.display,
            throwOnError: false,
            strict: 'ignore',
            trust: false,
            output: 'html',
          });
        } catch {
          return (
            <span key={index}>
              {segment.display ? `$$${segment.value}$$` : `$${segment.value}$`}
            </span>
          );
        }
        return (
          <span
            key={index}
            className={segment.display ? 'math-display' : 'math-inline'}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}
