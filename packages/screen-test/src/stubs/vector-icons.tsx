// Screen tests — stand-in for @expo/vector-icons: an empty element that names
// the icon, so a test can find it without loading the font machinery.
import { createElement } from 'react';

function iconSet(family: string) {
  return function Icon({ name }: { name?: string }) {
    return createElement('span', { 'data-icon': `${family}:${name ?? ''}`, 'aria-hidden': true });
  };
}

export const Ionicons = iconSet('Ionicons');
export const MaterialIcons = iconSet('MaterialIcons');
export const MaterialCommunityIcons = iconSet('MaterialCommunityIcons');
export const FontAwesome = iconSet('FontAwesome');
export const FontAwesome5 = iconSet('FontAwesome5');
export const Feather = iconSet('Feather');
export const AntDesign = iconSet('AntDesign');
export const Entypo = iconSet('Entypo');
