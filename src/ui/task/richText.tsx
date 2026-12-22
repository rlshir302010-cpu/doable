import type { ReactNode } from 'react';

/** Renders the small Markdown subset Todoist supports in task names: **bold**, *italic*, `code`, [links](url) and bare URLs. */
export function RichText({ text }: { text: string }) {
  return <>{renderInline(text)}</>;
}

const PATTERN = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)]+)/g;

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(PATTERN)) {
    const s = m[0];
    const i = m.index!;
    if (i > last) out.push(text.slice(last, i));
    last = i + s.length;
    if (s.startsWith('**') || s.startsWith('__')) out.push(<strong key={key++}>{s.slice(2, -2)}</strong>);
    else if (s.startsWith('*') || s.startsWith('_')) out.push(<em key={key++}>{s.slice(1, -1)}</em>);
    else if (s.startsWith('`')) out.push(<code key={key++}>{s.slice(1, -1)}</code>);
    else if (s.startsWith('[')) {
      const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(s)!;
      out.push(<Link key={key++} href={mm[2]}>{mm[1]}</Link>);
    } else out.push(<Link key={key++} href={s}>{s}</Link>);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
      {children}
    </a>
  );
}
