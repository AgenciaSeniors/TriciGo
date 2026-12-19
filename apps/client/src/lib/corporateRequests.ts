// TG-273: the request id of a company request. Each form keeps its own draft
// (corporateRequests.draft(owner)); AsyncStorage keeps the recovery pointer
// under the draft owner's user id, so a retry after a lost response, a
// restart or a remount sends the same id (00793). Only the opaque id and a
// status are kept. In the app one JS runtime is the only user of the storage,
// so an in-process lock serializes it; on the web build several tabs share
// localStorage, so it needs navigator.locks and refuses to send without it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { corporateRequestFlow, corporateRequestKeys, processLock, webLocks } from '@tricigo/api';

export const corporateRequests = corporateRequestFlow(
  corporateRequestKeys(AsyncStorage, Platform.OS === 'web' ? webLocks() : processLock()),
);
