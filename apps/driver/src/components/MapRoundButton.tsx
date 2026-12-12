import React from 'react';
import { Pressable, View, type AccessibilityRole } from 'react-native';

interface MapRoundButtonProps {
  /** Distance from the top of the screen; the buttons stack on the right edge. */
  top: number;
  accessibilityLabel: string;
  accessibilityRole: AccessibilityRole;
  /** A toggle that is on is painted in the brand color. */
  active?: boolean;
  checked?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}

/**
 * A round button over the driver's map. The place and the size are a plain style
 * object on the Pressable and the paint goes in a View inside: from a style
 * function, iOS dropped them and only the icon was left, in the corner (TG-150).
 */
export function MapRoundButton({
  top, accessibilityLabel, accessibilityRole, active = false, checked, onPress, children,
}: MapRoundButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityState={checked === undefined ? undefined : { checked }}
      accessibilityLabel={accessibilityLabel}
      style={{ position: 'absolute', top, right: 12, width: 44, height: 44 }}
    >
      {({ pressed }) => (
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: active ? '#FF4D00' : 'rgba(8, 8, 12, 0.7)',
            borderWidth: 1,
            borderColor: active ? '#FF4D00' : 'rgba(255, 255, 255, 0.12)',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 4,
            opacity: pressed ? 0.7 : 1,
          }}
        >
          {children}
        </View>
      )}
    </Pressable>
  );
}
