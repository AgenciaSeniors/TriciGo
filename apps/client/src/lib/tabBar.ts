/**
 * Whether the tab bar is hidden for a tab: only on the home tab, and only while it shows one task.
 *
 * BUG-235: no tabs under the ride, so the rider looks at the map and the driver. TG-106: nor while
 * booking (the bar took room from the sheet, and a tap meant for "Guardar" once landed on "TriciCoin",
 * TG-88). Every other tab keeps its bar: on an iPhone it is the only way back to the ride, and one can
 * start, or go on, while the rider is there. The server opens the search of a ride booked for later
 * while they look at "Mis viajes" (TG-90), and the notice of a gift opens "TriciCoin".
 */
export function tabBarHidden(flowStep: string, routeName: string): boolean {
  return routeName === 'index' && ['selecting', 'searching', 'active'].includes(flowStep);
}

/** How tall the tab bar is, down to the bottom of the screen: 0 where it is hidden. */
export function tabBarHeight(flowStep: string, routeName: string, bottomInset: number): number {
  return tabBarHidden(flowStep, routeName) ? 0 : 60 + bottomInset;
}
