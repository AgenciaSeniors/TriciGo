// TG-480: the driver's safety screen has the same card as the rider's, with the same arrow
// 66 points out of it when the phone's text is at 200 %.
import { safetyLargeTextCases } from '@tricigo/screen-test/safetyLargeText';
import SafetyScreen from '../../../app/profile/safety';

safetyLargeTextCases(SafetyScreen, 'tip_driver_1');
