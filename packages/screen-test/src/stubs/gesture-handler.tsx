// Screen tests — stand-in for react-native-gesture-handler, which only runs on a
// device. Its lists and scrolls are React Native's own with a gesture around them
// (what matters inside a bottom sheet), so here they are the plain ones.
export { FlatList, ScrollView, View as GestureHandlerRootView } from 'react-native';
