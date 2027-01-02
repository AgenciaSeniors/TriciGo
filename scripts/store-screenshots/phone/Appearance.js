import RNWAppearance from 'react-native-web/dist/exports/Appearance';

export default { ...RNWAppearance, getColorScheme: RNWAppearance.getColorScheme, addChangeListener: RNWAppearance.addChangeListener, setColorScheme: () => {} };
