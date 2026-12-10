import { describe, expect, it } from 'vitest';
import { PRESENCE_JSON_MAX, PRESENCE_RATE_MAX, PresenceRateLimiter, parseServerMessage, presenceWithinLimit } from './room-client.js';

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


describe('parseServerMessage', () => {
  it('menerima welcome valid dan memfilter peer cacat', () => {
    const msg = parseServerMessage(JSON.stringify({
      type: 'welcome',
      peerId: 'p1',
      rev: 0,
      doc: { schemaVersion: 20 },
      peers: [
        { peerId: 'p2', name: 'A', kind: 'human', access: 'edit' },
        { peerId: 'p3', name: 'B', kind: '<script>', access: 'edit' },
      ],
    }));
    expect(msg?.type).toBe('welcome');
    if (msg?.type === 'welcome') expect(msg.peers.map((x) => x.peerId)).toEqual(['p2']);
  });

  it('menolak ops dan pesan kontrol berbentuk salah', () => {
    expect(parseServerMessage(JSON.stringify({ type: 'ops', rev: 1, ops: 'x', seed: 's', at: 't', from: { peerId: 'p', name: 'n', kind: 'human' } }))).toBeUndefined();
    expect(parseServerMessage(JSON.stringify({ type: 'peer_join', peer: { peerId: 'p', name: 'n', kind: 'human', access: 'edit' } }))?.type).toBe('peer_join');
    expect(parseServerMessage('not json')).toBeUndefined();
    expect(parseServerMessage(JSON.stringify({ type: 'unlocked', peerId: 'p', nodeIds: ['ok', 3] }))).toBeUndefined();
  });
});
