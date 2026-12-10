import { describe, expect, it } from 'vitest';
import { PRESENCE_JSON_MAX, PRESENCE_RATE_MAX, PresenceRateLimiter, presenceWithinLimit } from './room-client.js';

describe('batas presence room', () => {
  it('payload <= 16 KiB diterima; payload besar ditolak', () => {
    expect(presenceWithinLimit({ cursor: { x: 1, y: 2 }, selection: ['a'] })).toBe(true);
    expect(presenceWithinLimit({ chat: 'x'.repeat(PRESENCE_JSON_MAX) })).toBe(false);
    expect(presenceWithinLimit(undefined)).toBe(false);
  });

  it('rate limiter meneruskan burst normal dan menahan flood per peer', () => {
    let now = 0;
    const rl = new PresenceRateLimiter(() => now);
    for (let i = 0; i < PRESENCE_RATE_MAX; i++) expect(rl.allow('p')).toBe(true);
    expect(rl.allow('p')).toBe(false);
    expect(rl.allow('lain')).toBe(true);
    now = 1001;
    expect(rl.allow('p')).toBe(true);
  });
});
