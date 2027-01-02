import { describe, expect, it } from 'vitest';
import { phoneAt, poseAt } from '../components/coast/motion';

describe('Malecón opening', () => {
  it('shows the pickup before the vehicle list and returns to pickup without a jump', () => {
    expect(phoneAt(0).reveal).toBe(0);
    expect(phoneAt(3).reveal).toBeGreaterThan(0);
    expect(phoneAt(3).reveal).toBeLessThan(1);
    expect(phoneAt(5.5).page).toBe(1);
    expect(phoneAt(12).reveal).toBe(1);
    expect(phoneAt(13.39).reveal).toBe(0);
    expect(phoneAt(13.4)).toEqual(phoneAt(0));
  });

  it.each([230, 360, 612])('keeps wheel travel in sync with the road at width %i', (width) => {
    const radius = (width * 99) / 1050;
    let previous = poseAt(0, width);
    for (let i = 1; i <= 15 * 60; i++) {
      const pose = poseAt(i / 60, width);
      const distance = pose.travel - previous.travel + pose.offset - previous.offset;
      expect(distance).toBeGreaterThan(0);
      expect((pose.angle - previous.angle) * radius).toBeCloseTo(distance, 6);
      previous = pose;
    }
  });
});
