import React, { useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { PlainText as RNText } from './PlainText';
import { articleLink, parseArticleBody, type ArticleBlock, type ArticleSpan } from '@tricigo/utils/articleBody';
import { Text } from './Text';

interface ArticleBodyProps {
  /** blog_posts.body_* as marketing wrote it: plain text, Markdown or HTML. */
  body: string;
  /** Opens a path of this app (the rider's). Without it, the site's own links open on tricigo.com. */
  onAppRoute?: (path: string) => void;
}

function Spans({ spans, onAppRoute }: { spans: ArticleSpan[]; onAppRoute?: ArticleBodyProps['onAppRoute'] }) {
  return spans.map((span, i) => {
    const style = {
      ...(span.bold ? { fontWeight: '700' as const } : {}),
      ...(span.italic ? { fontStyle: 'italic' as const } : {}),
    };
    const target = articleLink(span.href, !!onAppRoute);
    if (!target) return <RNText key={i} style={style}>{span.text}</RNText>;
    return (
      <RNText
        key={i}
        accessibilityRole="link"
        // The orange of a small text: the brand's own is 3.3:1 on white.
        className="text-[#BF3800] dark:text-primary-500"
        style={[style, { textDecorationLine: 'underline' }]}
        onPress={() => {
          if (target.kind === 'app') onAppRoute?.(target.path);
          else Linking.openURL(target.url).catch(() => { /* No browser: nothing else to offer. */ });
        }}
      >
        {span.text}
      </RNText>
    );
  });
}

function ArticleImage({ block }: { block: Extract<ArticleBlock, { type: 'image' }> }) {
  // The size is known once it loads; until then, the shape of most covers.
  const [ratio, setRatio] = useState(16 / 9);
  const [failed, setFailed] = useState(false);
  const caption = block.caption || (failed ? block.alt : '');
  if (failed && !caption) return null;
  return (
    <View className="mb-4">
      {!failed && (
        <Image
          source={{ uri: block.src }}
          accessible={!!block.alt}
          accessibilityRole={block.alt ? 'image' : undefined}
          accessibilityLabel={block.alt || undefined}
          onLoad={({ nativeEvent }) => {
            const { width, height } = nativeEvent.source ?? {};
            if (width > 0 && height > 0) setRatio(width / height);
          }}
          onError={() => setFailed(true)}
          resizeMode="contain"
          style={{ width: '100%', aspectRatio: ratio, borderRadius: 12 }}
        />
      )}
      {caption ? <Text variant="caption" color="secondary" className={failed ? '' : 'mt-2'}>{caption}</Text> : null}
    </View>
  );
}

/**
 * A blog post inside the apps: titles, bold, italic, lists, links, quotes, images and tables, whether it was
 * written in Markdown or in HTML (parseArticleBody). Everything is drawn as native text: nothing in the
 * body can run. It wraps at any text size, and nothing in it has a fixed height.
 */
export function ArticleBody({ body, onAppRoute }: ArticleBodyProps) {
  const spans = (of: ArticleSpan[]) => <Spans spans={of} onAppRoute={onAppRoute} />;
  return parseArticleBody(body).map((block, i) => {
    switch (block.type) {
      case 'heading':
        return (
          <Text
            key={i}
            variant={block.level === 1 ? 'h4' : 'body'}
            accessibilityRole="header"
            className={`${i ? 'mt-2' : ''} mb-2`}
            style={{ fontWeight: '700' }}
          >
            {spans(block.spans)}
          </Text>
        );
      case 'paragraph':
        return <Text key={i} variant="body" className="mb-4">{spans(block.spans)}</Text>;
      case 'quote':
        return (
          <View key={i} className="mb-4 pl-3 border-l-4 border-primary-500">
            <Text variant="body" color="secondary">{spans(block.spans)}</Text>
          </View>
        );
      case 'list':
        return (
          <View key={i} className="mb-3">
            {block.items.map((item, j) => (
              <View key={j} style={{ flexDirection: 'row', marginBottom: 6, marginLeft: Math.min(item.depth, 3) * 16 }}>
                {item.marker ? (
                  // The rest of an item keeps the room of its marker, without drawing or reading it again.
                  <Text variant="body" aria-hidden={item.continues} style={{ marginRight: 8, minWidth: 20, opacity: item.continues ? 0 : 1 }}>{item.marker}</Text>
                ) : (
                  // The dot is only drawn: a screen reader goes to the text of each item.
                  <Text variant="body" aria-hidden style={{ marginRight: 8, minWidth: 12, opacity: item.continues ? 0 : 1 }}>{'•'}</Text>
                )}
                <Text variant="body" style={{ flex: 1 }}>{spans(item.spans)}</Text>
              </View>
            ))}
          </View>
        );
      case 'image':
        return <ArticleImage key={`${i}:${block.src}`} block={block} />;
      case 'table':
        // A phone has no room for columns: each row is a group, with the name of the column before each value.
        return (
          <View key={i} className="mb-4">
            {block.rows.map((row, j) => (
              <View key={j} className="py-2 border-b border-neutral-300 dark:border-cuban-dark-border">
                {row.map((cell, k) => cell.spans.length > 0 && (
                  <Text key={k} variant="body" color={k ? 'secondary' : 'primary'} style={k ? undefined : { fontWeight: '700' }}>
                    {cell.label ? `${cell.label}: ` : ''}{spans(cell.spans)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        );
    }
  });
}
