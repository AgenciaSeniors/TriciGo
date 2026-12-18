import type { CSSProperties, ReactNode } from 'react';
import { parseInline, type TextBlock } from '@/lib/textBlocks';

// Renders what lib/textBlocks.ts read from a plain text (TG-128). Every piece
// of text is a React text node, so nothing in it is parsed as HTML: there is
// nothing to sanitize. Links only go to the web, e-mail or this site.

const linkStyle: CSSProperties = { color: 'var(--primary-text)', fontWeight: 600 };

export function InlineText({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((part, i) => {
        if (part.type === 'strong') return <strong key={i}>{part.text}</strong>;
        if (part.type === 'link') {
          const external = /^https?:\/\//i.test(part.href);
          return (
            <a
              key={i}
              href={part.href}
              style={linkStyle}
              {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            >
              {part.text}
            </a>
          );
        }
        return <span key={i}>{part.text}</span>;
      })}
    </>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {i > 0 && <br />}
          <InlineText text={line} />
        </span>
      ))}
    </>
  );
}

/**
 * Paragraphs and lists, and any heading as an h2 (a page that splits the text
 * into sections renders the headings itself).
 */
export function TextBlocksView({
  blocks,
  headingStyle,
}: {
  blocks: TextBlock[];
  headingStyle?: CSSProperties;
}): ReactNode {
  return blocks.map((block, i) => {
    if (block.type === 'heading') {
      return (
        <h2
          key={i}
          style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: '2rem 0 0.75rem', ...headingStyle }}
        >
          <InlineText text={block.text} />
        </h2>
      );
    }
    if (block.type === 'list') {
      // Each item carries its own number (B1, TG-128 review): the browser
      // would count 1, 2, 3 where the CMS says 1, 3, 5.
      const items = block.items.map((item, j) => (
        <li key={j} value={block.ordered ? block.numbers[j] : undefined} style={{ marginBottom: '0.35rem' }}>
          <InlineText text={item} />
        </li>
      ));
      const style: CSSProperties = { paddingLeft: '1.5rem', margin: '0.5rem 0 1rem' };
      return block.ordered ? (
        <ol key={i} start={block.start === 1 ? undefined : block.start} style={style}>
          {items}
        </ol>
      ) : (
        <ul key={i} style={style}>
          {items}
        </ul>
      );
    }
    return (
      <p key={i} style={{ margin: '0 0 1rem' }}>
        <Lines lines={block.lines} />
      </p>
    );
  });
}
