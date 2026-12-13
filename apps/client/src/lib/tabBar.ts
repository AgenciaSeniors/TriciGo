/**
 * Whether the tab bar is hidden for a tab.
 *
 * BUG-235: no tabs during a ride, on any tab. TG-106: no tabs on the home tab
 * while booking either (a one-task flow: the bar took room from the sheet, and
 * a tap meant for "Guardar" once landed on "TriciCoin", TG-88). Only on the
 * home tab: "Recargar" opens the TriciCoin tab, which keeps its bar to come back.
 */
export function tabBarHidden(flowStep: string, routeName: string): boolean {
  if (flowStep === 'active' || flowStep === 'searching' || flowStep === 'reviewing') return true;
  return flowStep === 'selecting' && routeName === 'index';
}
