/**
 * EarningsBarChart — Midnight Ember edition (PR-B).
 *
 * SVG bar chart of earnings per day. Replaces the legacy
 * inline `EarningsChart` from earnings.tsx that was already retired.
 *
 * v2 tokenization: today's bar uses `accent[500]`; the rest use
 * `screen.line.default` (light) or a dimmer accent (dark). Grid lines
 * + axis text use the appropriate `screen` / `map` text tokens.
 */
import React, { useCallback, useState } from 'react';
import { View, Dimensions, type LayoutChangeEvent } from 'react-native';
import Svg, { Rect, Text as SvgText, Line } from 'react-native-svg';
import { midnightEmber } from '@tricigo/theme';
import { formatCUP } from '@tricigo/utils';

export interface BarChartDataPoint {
  label: string;
  /** Null when that day's earnings are not known: a dash instead of a bar. */
  value: number | null;
  isToday?: boolean;
}

interface EarningsBarChartProps {
  data: BarChartDataPoint[];
  height?: number;
  theme?: 'light' | 'dark';
}

const CARD_PADDING = 12;
const CARD_BORDER = 1;
/** Horizontal padding of the Earnings scroll view (app/(tabs)/earnings.tsx). */
const SCREEN_PADDING = 16;

/**
 * The card's inner width before the first layout: the screen less the scroll
 * view's padding, the card's padding and its border. onLayout replaces it with
 * the measured width. TG-97, improvement 9: the width used to come from the
 * screen (`screen − 56`), not from the card, 2 px more than the space inside
 * it, and the card's padding was a NativeWind class the math depended on.
 */
function estimatedChartWidth(): number {
  const width = Dimensions.get('window').width - 2 * SCREEN_PADDING - 2 * CARD_PADDING - 2 * CARD_BORDER;
  return Math.max(0, Math.floor(width));
}

export function EarningsBarChart({ data, height = 160, theme = 'dark' }: EarningsBarChartProps) {
  const isLight = theme === 'light';
  const [chartWidth, setChartWidth] = useState(estimatedChartWidth);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const inner = Math.floor(e.nativeEvent.layout.width - 2 * CARD_PADDING - 2 * CARD_BORDER);
    if (inner > 0) setChartWidth(inner);
  }, []);
  if (data.length === 0) return null;

  const paddingLeft = 50;
  const paddingBottom = 24;
  const paddingTop = 8;
  const chartH = height - paddingBottom - paddingTop;

  const maxValue = Math.max(...data.map((d) => d.value ?? 0), 1);
  // One slot per bar across the plot, the bar centred in it: the bars and
  // their labels always end inside the SVG, however many there are.
  const barGap = 4;
  const slotWidth = Math.max(chartWidth - paddingLeft, 0) / data.length;
  const barWidth = Math.max(2, Math.min(32, slotWidth - barGap));

  // Grid lines (3 horizontal reference lines)
  const gridLines = [0.25, 0.5, 0.75, 1].map((pct) => ({
    y: paddingTop + chartH * (1 - pct),
    label: formatCUP(Math.round(maxValue * pct)).replace(' CUP', ''),
  }));

  // Theme-resolved tokens. For the dark theme we lean on the map
  // submode tokens; for the light theme we use the screen submode.
  const surfaceBg = isLight
    ? midnightEmber.screen.bg.surface
    : midnightEmber.map.bg.elevated;
  const surfaceBorder = isLight
    ? midnightEmber.screen.line.default
    : midnightEmber.map.line.hairline;
  const gridStroke = isLight
    ? midnightEmber.screen.line.hairline
    : midnightEmber.map.line.hairline;
  const axisText = isLight
    ? midnightEmber.screen.text.tertiary
    : midnightEmber.map.text.tertiary;
  const labelText = isLight
    ? midnightEmber.screen.text.tertiary
    : midnightEmber.map.text.tertiary;
  // Inactive bar fill on dark theme keeps the legacy translucent accent
  // because we want the today/rest contrast to remain readable.
  const inactiveBarFill = isLight
    ? midnightEmber.screen.line.default
    : `${midnightEmber.accent[500]}99`; // ~60% accent

  return (
    <View
      onLayout={onLayout}
      style={{
        borderRadius: 12,
        padding: CARD_PADDING,
        marginBottom: 16,
        backgroundColor: surfaceBg,
        borderWidth: CARD_BORDER,
        borderColor: surfaceBorder,
        ...(isLight ? midnightEmber.shadow.card : null),
      }}
    >
      <Svg width={chartWidth} height={height}>
        <SvgText x={paddingLeft - 6} y={height - 4} fill={axisText} fontSize={9} textAnchor="end">
          CUP
        </SvgText>
        {/* Grid lines */}
        {gridLines.map((line, i) => (
          <React.Fragment key={`grid-${i}`}>
            <Line
              x1={paddingLeft}
              y1={line.y}
              x2={chartWidth}
              y2={line.y}
              stroke={gridStroke}
              strokeWidth={1}
            />
            <SvgText
              x={paddingLeft - 6}
              y={line.y + 4}
              fill={axisText}
              fontSize={9}
              textAnchor="end"
            >
              {line.label}
            </SvgText>
          </React.Fragment>
        ))}

        {/* Bars */}
        {data.map((d, i) => {
          const barH = Math.max(((d.value ?? 0) / maxValue) * chartH, 2);
          const x = paddingLeft + i * slotWidth + (slotWidth - barWidth) / 2;
          const y = paddingTop + chartH - barH;

          return (
            <React.Fragment key={`bar-${i}`}>
              {d.value === null ? (
                <SvgText x={x + barWidth / 2} y={paddingTop + chartH - 4} fill={labelText} fontSize={12} textAnchor="middle">
                  —
                </SvgText>
              ) : <Rect
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={3}
                fill={d.isToday ? midnightEmber.accent[500] : inactiveBarFill}
              />}
              {/* Label */}
              <SvgText
                x={x + barWidth / 2}
                y={height - 4}
                fill={labelText}
                fontSize={data.length > 10 ? 7 : 9}
                textAnchor="middle"
              >
                {d.label}
              </SvgText>
            </React.Fragment>
          );
        })}
      </Svg>
    </View>
  );
}
