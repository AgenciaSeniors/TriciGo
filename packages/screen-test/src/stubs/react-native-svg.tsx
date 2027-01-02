// Screen tests — stand-in for react-native-svg. Node loads the real package
// without Vite, and its Flow sources stop the suite with "Unexpected token
// 'typeof'". Each component is the matching DOM SVG element, so a test can read
// what a chart draws: <text> labels, <line> and <rect> coordinates.
import { createElement, type ReactNode } from 'react';

type SvgProps = { children?: ReactNode; onPress?: () => void; [prop: string]: unknown };

function svgElement(tag: string) {
  function SvgElement({ children, onPress, ...props }: SvgProps) {
    return createElement(tag, { ...props, onClick: onPress }, children);
  }
  SvgElement.displayName = `Svg(${tag})`;
  return SvgElement;
}

const Svg = svgElement('svg');
export default Svg;
export { Svg };
export const G = svgElement('g');
export const Rect = svgElement('rect');
export const Line = svgElement('line');
export const Circle = svgElement('circle');
export const Ellipse = svgElement('ellipse');
export const Path = svgElement('path');
export const Polygon = svgElement('polygon');
export const Polyline = svgElement('polyline');
export const Text = svgElement('text');
export const TSpan = svgElement('tspan');
export const Defs = svgElement('defs');
export const ClipPath = svgElement('clipPath');
export const LinearGradient = svgElement('linearGradient');
export const RadialGradient = svgElement('radialGradient');
export const Stop = svgElement('stop');
