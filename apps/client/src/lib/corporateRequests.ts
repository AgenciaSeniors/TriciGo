// TG-273: the request id of a company request lives in AsyncStorage, under the
// draft owner's user id, so a retry after a lost response, a restart or a
// remount sends the same id (00793). Only the opaque id and a status are kept.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { corporateRequestFlow, corporateRequestKeys } from '@tricigo/api';

export const corporateRequests = corporateRequestFlow(corporateRequestKeys(AsyncStorage));
