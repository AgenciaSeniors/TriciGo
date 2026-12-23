// @expo/vector-icons with the real font and names.
import { createElement } from 'react';
import { Text } from 'react-native-web';
import ionicons from '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/Ionicons.json';
import material from '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json';

const iconSet = (family: string, glyphs: Record<string, number>) =>
  function Icon({ name = '', size = 12, color, style, ...rest }: Record<string, any>) {
    const glyph = glyphs[name];
    return createElement(Text as never, {
      ...rest, selectable: false, style: [{ fontSize: size, color }, style, { fontFamily: family, fontWeight: 'normal', lineHeight: size }],
    }, glyph ? String.fromCodePoint(glyph) : '');
  };

export const Ionicons = iconSet('Ionicons', ionicons as Record<string, number>);
export const MaterialCommunityIcons = iconSet('MaterialCommunityIcons', material as Record<string, number>);
export const MaterialIcons = MaterialCommunityIcons;
export const FontAwesome = MaterialCommunityIcons;
export const FontAwesome5 = MaterialCommunityIcons;
export const Feather = MaterialCommunityIcons;
export const AntDesign = MaterialCommunityIcons;
export const Entypo = MaterialCommunityIcons;
