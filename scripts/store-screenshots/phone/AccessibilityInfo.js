// "Reduce motion": every animation at its end, so a picture never catches one halfway.
import RNWAccessibilityInfo from 'react-native-web/dist/exports/AccessibilityInfo';

export default Object.assign(Object.create(RNWAccessibilityInfo), {
  announceForAccessibility: () => {},
  announceForAccessibilityWithOptions: () => {},
  isReduceMotionEnabled: async () => true,
  isScreenReaderEnabled: async () => false,
  addEventListener: () => ({ remove: () => {} }),
});
