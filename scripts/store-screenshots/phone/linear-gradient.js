// A gradient that ends where the app says, as on a phone. In a browser expo-linear-gradient keeps only
// its angle, and the glow of a card showed the edge of its square.
import React, { useState } from 'react';
import { View } from 'react-native';

const point = (p, fallback) => (Array.isArray(p) ? { x: p[0], y: p[1] } : p ?? fallback);

export function LinearGradient({ colors, locations, start, end, style, onLayout, ...props }) {
  const [{ width, height }, setSize] = useState({ width: 1, height: 1 });
  const a = point(start, { x: 0.5, y: 0 });
  const b = point(end, { x: 0.5, y: 1 });
  const from = { x: a.x * width, y: a.y * height };
  const dx = b.x * width - from.x;
  const dy = b.y * height - from.y;
  const long = Math.hypot(dx, dy) || 1;
  // CSS measures from the corner behind the direction; the app, from its own point.
  const corner = { x: dx >= 0 ? 0 : width, y: dy >= 0 ? 0 : height };
  const lead = ((from.x - corner.x) * dx + (from.y - corner.y) * dy) / long;
  const stops = colors.map((color, i) => `${color} ${(lead + long * (locations?.[i] ?? i / (colors.length - 1))).toFixed(2)}px`);
  const angle = 90 + (Math.atan2(dy, dx) * 180) / Math.PI;
  return (
    <View
      {...props}
      style={[style, { backgroundImage: `linear-gradient(${angle.toFixed(2)}deg, ${stops.join(', ')})` }]}
      onLayout={(event) => { const { width: w, height: h } = event.nativeEvent.layout; if (w !== width || h !== height) setSize({ width: w, height: h }); onLayout?.(event); }}
    />
  );
}
