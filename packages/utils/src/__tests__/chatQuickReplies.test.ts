import { describe, expect, it } from 'vitest';
import { getQuickRepliesForRole } from '../chatQuickReplies';

// QA R8-08: with the ride in progress the rider was offered "Ya salgo" and
// "Espera un momento", replies that only make sense before the pickup.
const keys = (role: 'rider' | 'driver', status?: string | null) =>
  getQuickRepliesForRole(role, status).map((qr) => qr.key);

describe('getQuickRepliesForRole', () => {
  it('offers the rider every reply before the pickup', () => {
    expect(keys('rider', 'accepted')).toEqual(['five_more_min', 'on_my_way', 'wait_please', 'thank_you']);
    expect(keys('rider', 'arrived_at_pickup')).toEqual(['five_more_min', 'on_my_way', 'wait_please', 'thank_you']);
  });

  it('offers the driver every reply before the pickup', () => {
    expect(keys('driver', 'driver_en_route')).toEqual(['arriving', 'at_door', 'five_more_min', 'thank_you']);
  });

  it('drops the before-pickup replies once the ride started or closed', () => {
    for (const status of ['in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed']) {
      expect(keys('rider', status)).toEqual(['thank_you']);
      expect(keys('driver', status)).toEqual(['thank_you']);
    }
  });

  it('keeps every reply when the status is not known', () => {
    expect(keys('rider')).toEqual(['five_more_min', 'on_my_way', 'wait_please', 'thank_you']);
    expect(keys('rider', null)).toEqual(['five_more_min', 'on_my_way', 'wait_please', 'thank_you']);
  });
});
