import React, { useRef } from 'react';
import { Animated, Image, View, type ImageSourcePropType, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Width over height of the photos in `assets/login-hero.jpg` of the two apps. */
export const LOGIN_PHOTO_RATIO = 1290 / 1505;

/**
 * How much of the width the vehicles and the sky right above them take, from the
 * bottom of the photo. The logo and the line below it end before.
 */
export const LOGIN_PHOTO_ROOM = 0.385;

/**
 * The flat colour each photo's sky ends in, on top. It paints what a very large text needs
 * above the photo, and the status bar once the header scrolls. `loginPhotos.test.ts`
 * compares it with the photo.
 */
export const LOGIN_SKY = { client: '#9B2506', driver: '#020210' } as const;

/**
 * The scroll of the login. At the top, the photo runs behind the status bar; once it scrolls,
 * a band of the sky's colour takes its place, because the status bar's icons stay white.
 */
export function LoginScroll({ sky, children, ...props }: ScrollViewProps & { sky: string }) {
  const insets = useSafeAreaInsets();
  const y = useRef(new Animated.Value(0)).current;
  const onScroll = useRef(Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true })).current;
  return (
    <View style={{ flex: 1 }}>
      <Animated.ScrollView {...props} onScroll={onScroll} scrollEventThrottle={16}>
        {children}
      </Animated.ScrollView>
      <Animated.View
        testID="login-status-bar"
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: insets.top,
          backgroundColor: sky,
          opacity: y.interpolate({ inputRange: [0, 40], outputRange: [0, 1], extrapolate: 'clamp' }),
        }}
      />
    </View>
  );
}

export interface LoginHeaderProps {
  photo: ImageSourcePropType;
  sky: string;
  /** Below the status bar. */
  paddingTop: number;
  children: React.ReactNode;
}

/** The first thing of the two apps without an account: the Malecón, with the logo on the sky (TG-483). */
export function LoginHeader({ photo, sky, paddingTop, children }: LoginHeaderProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        backgroundColor: sky,
        paddingTop: insets.top + paddingTop,
        paddingHorizontal: 24,
        // A percentage is of the width, like the photo's height.
        paddingBottom: `${LOGIN_PHOTO_ROOM * 100}%`,
        borderBottomLeftRadius: 32,
        borderBottomRightRadius: 32,
        overflow: 'hidden',
      }}
    >
      {/* The box gives the size, from edge to edge. React Native puts the file's own pixels under the
          style of an Image: without a height, the photo was drawn three times larger. */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, aspectRatio: LOGIN_PHOTO_RATIO }}>
        <Image
          testID="login-photo"
          source={photo}
          accessible={false}
          fadeDuration={0}
          resizeMode="cover"
          style={{ width: '100%', height: '100%' }}
        />
      </View>
      {children}
    </View>
  );
}
