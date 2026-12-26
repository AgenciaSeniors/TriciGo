import React, { forwardRef, useEffect, useId, useImperativeHandle, useRef } from 'react';
import {
  View,
  TextInput,
  Text,
  Platform,
  type TextInputProps,
} from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { hasOwnCountryCode } from '@tricigo/utils';
import { useOpeningCovers } from './motion/openingCover';

export interface InputProps extends TextInputProps {
  label?: string;
  /** Spoken name for a field that shows no label, only a short placeholder ("L (cm)").
   *  Rendered as hidden text and linked like a label, so the layout does not change (TG-315). */
  accessibleName?: string;
  error?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  /** Visual variant for light/dark backgrounds */
  variant?: 'light' | 'dark';
  /** Dialing code shown inside the field ("+53"), hidden once the number carries its own code.
   *  Opt-in: other phone fields keep their own placeholders. Values and handlers stay untouched. */
  phoneCountryCode?: string;
  /** Demo-only country picker. Production numbers from abroad carry their own prefix. */
  onPhoneCountryPress?: () => void;
}

export const Input = forwardRef<TextInput, InputProps & { className?: string }>(
  ({ label, accessibleName, error, hint, leftIcon, rightIcon, variant, className, phoneCountryCode, onPhoneCountryPress, autoFocus, ...props }, ref) => {
    const { colorScheme } = useColorScheme();
    // `variant` is an explicit override; without it, follow the active theme.
    const isDark = variant ? variant === 'dark' : colorScheme === 'dark';

    // NOTE: `focus:` must be present in BOTH theme branches. NativeWind upgrades
    // a plain View to a Pressable when it sees an interaction pseudo-class; if the
    // pseudo-class only appears in one scheme, switching theme triggers that upgrade
    // *after* the initial render, which fires a dev-only `printUpgradeWarning` whose
    // prop serializer walks children and throws on React Navigation's context getter
    // ("Couldn't find a navigation context") — crashing the app on dark→light.
    const borderColor = error
      ? 'border-error'
      : isDark
        ? 'border-neutral-600 focus:border-primary-500'
        : 'border-neutral-200 focus:border-primary-500';

    // Dark: the brand's navy field (cubanDark elev1), as the passenger's own fields (TG-101).
    const bgColor = isDark ? 'bg-cuban-dark-elev1' : 'bg-white';
    const textColor = isDark ? 'text-white' : 'text-neutral-900';
    const labelColor = isDark ? 'text-neutral-300' : 'text-neutral-700';
    const hintColor = isDark ? 'text-neutral-400' : 'text-cuban-ink-3';
    // Dark: red-300 (#FCA5A5), the app's error ink on dark, 7.8:1 or more on the navy fields;
    // error.light is a tint for backgrounds and read as near-white text (TG-100).
    const errorColor = isDark ? 'text-red-300' : 'text-error-dark';
    // Light: 5.7:1 on the white field (#A3A3A3 was 2.5:1, TG-100).
    // Dark: a cool grey, 5.3:1 on the navy field (#737373 was 3.75:1 on it, TG-101).
    const placeholderColor = isDark ? '#7E8E9E' : colors.text.tertiary;
    const phonePrefix = phoneCountryCode &&
      (onPhoneCountryPress || !hasOwnCountryCode(props.value ?? ''))
      ? phoneCountryCode
      : null;
    const labelId = useId();
    const spokenName = label ?? accessibleName;

    // A field that takes the focus as it mounts opens the keyboard, and the
    // keyboard is drawn over the opening of the app (TG-457). Under it the field
    // waits, and takes the focus when the opening leaves. `autoFocus` alone
    // cannot do that: Android only reads it when the field is attached.
    const inputRef = useRef<TextInput>(null);
    useImperativeHandle(ref, () => inputRef.current as TextInput, []);
    const openingCovers = useOpeningCovers();
    const waitsForOpening = useRef(!!autoFocus && openingCovers);
    useEffect(() => {
      if (openingCovers || !waitsForOpening.current) return;
      waitsForOpening.current = false;
      // The app takes touches while the opening fades: the person's own field wins.
      // (react-native-web does not have this function.)
      if (!TextInput.State.currentlyFocusedInput?.()) inputRef.current?.focus();
    }, [openingCovers]);

    const oneLineOnIOS = Platform.OS === 'ios' && !props.multiline;

    return (
      <View className={`mb-4 ${className ?? ''}`}>
        {label ? (
          <Text nativeID={labelId} className={`text-sm font-medium ${labelColor} mb-1.5`}>
            {label}
          </Text>
        ) : accessibleName ? (
          // Takes no space and is not its own focus stop: only the field links to it.
          <Text
            nativeID={labelId}
            style={HIDDEN_NAME_STYLE}
            importantForAccessibility="no"
            accessibilityElementsHidden
          >
            {accessibleName}
          </Text>
        ) : null}
        <View
          className={`flex-row items-center border rounded-lg px-3 py-3 ${bgColor} ${borderColor}`}
          style={phonePrefix && !oneLineOnIOS ? { alignItems: 'baseline' } : undefined}
        >
          {leftIcon && <View className="mr-2">{leftIcon}</View>}
          {phonePrefix ? (
            <Text
              className={`${oneLineOnIOS ? '' : 'text-base '}${textColor} mr-2`}
              style={oneLineOnIOS && { fontSize: IOS_ONE_LINE.fontSize }}
              onPress={onPhoneCountryPress}
              accessibilityRole={onPhoneCountryPress ? 'button' : undefined}
            >
              {phonePrefix}
            </Text>
          ) : null}
          <TextInput
            ref={inputRef}
            autoFocus={autoFocus && !waitsForOpening.current}
            className={`flex-1 ${oneLineOnIOS ? '' : 'text-base '}${textColor}`}
            placeholderTextColor={placeholderColor}
            accessibilityLabel={spokenName ?? props.placeholder}
            // Android reads a field's text (its value, or the placeholder while it is empty)
            // instead of accessibilityLabel, so the name was never heard. The linked label is
            // read as well (TG-315). Not through the hint: TalkBack drops one equal to the label.
            accessibilityLabelledBy={spokenName ? labelId : undefined}
            accessibilityState={error ? { disabled: false } : undefined}
            accessibilityHint={error || hint || undefined}
            {...props}
            style={[oneLineOnIOS && IOS_ONE_LINE, !!phonePrefix && { paddingVertical: 0 }, props.style]}
          />
          {rightIcon && <View className="ml-2">{rightIcon}</View>}
        </View>
        {error ? (
          <Text className={`text-xs ${errorColor} mt-1`}>{error}</Text>
        ) : null}
        {hint && !error ? (
          <Text className={`text-xs ${hintColor} mt-1`}>{hint}</Text>
        ) : null}
      </View>
    );
  },
);

Input.displayName = 'Input';

/**
 * `text-base` without its line height, and as tall as it: 14 and 21 points, because a rem is 14 in the
 * two apps. An iPhone puts a line taller than the font at the bottom of a field of one line, and cut
 * the letters while the person wrote. The «+53» beside the number loses its line height too: the two
 * are then centred on the same line.
 */
const IOS_ONE_LINE = { fontSize: 14, minHeight: 21 };

const HIDDEN_NAME_STYLE = {
  position: 'absolute' as const,
  width: 1,
  height: 1,
  opacity: 0,
  overflow: 'hidden' as const,
};
