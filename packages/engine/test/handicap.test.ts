import { describe, expect, it } from 'vitest';
import { autoLevels, effectiveLevel, intervalHelpH, resolveSettings, validateSettings } from '../src';

const S = resolveSettings({});

describe('settings', () => {
  it('defaults validate', () => expect(validateSettings(S)).toEqual([]));
});

describe('handicap', () => {
  const mk = (id: string, nw: number, prev: number, place: number | null, played = true) => ({ id, netWorthH: nw, prevNetWorthH: prev, placementScore: place, playedInInterval: played });
  it('top half level 1; bottom half 2..5, worst highest', () => {
    const lv = autoLevels([mk('a', 9000, 5000, 1), mk('b', 7000, 5000, 0.7), mk('c', 5000, 4000, 0.4), mk('d', 2500, 2400, 0)], S);
    expect(lv.map((l) => l.level)).toEqual([1, 1, expect.any(Number), 5]);
    expect(lv[2]!.level).toBeGreaterThanOrEqual(2);
    expect(lv[2]!.level).toBeLessThan(5);
  });
  it('idle players are helped less but still helped', () => {
    const lv = autoLevels([mk('a', 9000, 5000, 1), mk('b', 7000, 5000, 0.7), mk('d', 2500, 2400, 0, false)], S);
    expect(lv[2]!.level).toBe(4);
    expect(lv[2]!.reasons.idle).toBe(true);
  });
  it('manual offset on top, clamped', () => {
    expect(effectiveLevel(1, 2)).toBe(3);
    expect(effectiveLevel(5, 2)).toBe(5);
    expect(effectiveLevel(2, -3)).toBe(1);
  });
  it('level 5 for a whole night: gift share (30%) of a +30% budget, no tip share', () => {
    let gift = 0;
    for (let h = 0; h < 8; h++) gift += intervalHelpH(5, 3000, S, 480).giftH;
    expect(gift).toBeCloseTo(270, -1);
    expect(intervalHelpH(5, 3000, S, 480)).not.toHaveProperty('hintCreditH');
  });
});
