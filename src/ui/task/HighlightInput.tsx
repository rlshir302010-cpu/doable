import { useLayoutEffect, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Token } from '../../domain/quickAdd';

interface HighlightInputProps {
  value: string;
  tokens: Token[];
  onChange: (value: string, caret: number) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onCaret?: (caret: number) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  autoFocus?: boolean;
}

/**
 * A growing single-paragraph textarea with a mirror layer behind it that paints
 * a background under recognised tokens (dates, #project, @label, p1...).
 */
export function HighlightInput({ value, tokens, onChange, onKeyDown, onCaret, inputRef, placeholder, autoFocus }: HighlightInputProps) {
  // When opened for editing, start with the caret after the existing text.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (autoFocus && el) el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, inputRef]);

  const parts: ReactNode[] = [];
  let cursor = 0;
  tokens.forEach((t, i) => {
    if (t.start > cursor) parts.push(value.slice(cursor, t.start));
    parts.push(
      <mark key={i} className={`hl hl-${t.kind}`}>
        {value.slice(t.start, t.end)}
      </mark>,
    );
    cursor = t.end;
  });
  parts.push(value.slice(cursor));

  return (
    <div className="hl-wrap">
      <div className="hl-backdrop" aria-hidden="true">
        {parts}
        {'​'}
      </div>
      <textarea
        ref={inputRef}
        className="hl-input"
        rows={1}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        spellCheck
        onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '), e.target.selectionStart)}
        onKeyDown={onKeyDown}
        onSelect={(e) => onCaret?.(e.currentTarget.selectionStart)}
      />
    </div>
  );
}
