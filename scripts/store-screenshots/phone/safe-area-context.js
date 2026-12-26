// On a phone, an edge that a SafeAreaView does not name is left alone; in a browser it is padded.
import React from 'react';
import { SafeAreaView as WebSafeAreaView } from 'react-native-safe-area-context';

export * from 'react-native-safe-area-context';
const OFF = { top: 'off', right: 'off', bottom: 'off', left: 'off' };
export function SafeAreaView({ edges, ...props }) {
  const named = edges && !Array.isArray(edges) ? { ...OFF, ...edges } : edges;
  return <WebSafeAreaView {...props} edges={named} />;
}
