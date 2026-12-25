// TG-480, from the Android emulator with the phone's text at 200 %: in Perfil → Seguridad the
// title «Consejos de Seguridad» took the whole card and pushed the arrow 66 points out of it.
import { safetyLargeTextCases } from '@tricigo/screen-test/safetyLargeText';
import SafetyScreen from '../../../app/profile/safety';

safetyLargeTextCases(SafetyScreen, 'tip_1');
