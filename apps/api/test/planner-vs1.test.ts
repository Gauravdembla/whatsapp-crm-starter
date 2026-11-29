import { describe, it, expect } from 'vitest';
import { allocateWaba } from '../src/modules/planner/waba.js';
import { planSettings } from '../src/modules/planner/schemas.js';

const st = planSettings.parse({ targetDate: '2026-10-21', webinarTime: '11 AM', total: 20_000 });
const pool = [
  { number: '+918123260654', bm: 'VS1', platform: 'wa.team', limit: '100K', quality: 'RED', qualitySource: 'sheet' as const, sheetQuality: 'RED', excludedReason: null },
  { number: '+918123260655', bm: 'VS1', platform: 'wa.team', limit: '100K', quality: 'GREEN', qualitySource: 'sheet' as const, sheetQuality: 'GREEN', excludedReason: null },
  { number: '+918123260656', bm: 'BM14', platform: 'wa.team', limit: '100K', quality: 'RED', qualitySource: 'sheet' as const, sheetQuality: 'RED', excludedReason: null },
];

const mk = (number: string, bm: string, quality: 'GREEN' | 'RED') => ({ number, bm, platform: 'wa.team', limit: bm === 'BM15' ? 'UNLIMITED' : '100K', quality, qualitySource: 'sheet' as const, sheetQuality: quality, excludedReason: null });

describe('a day holds at most 5 GREEN numbers and 3 VS1 numbers (the owner, 21 Oct 2026)', () => {
  it('uses the best 5 GREEN numbers, keeps the other GREEN ones back with a reason, and fills the rest from RED', () => {
    const greens = Array.from({ length: 8 }, (_, i) => mk(`+91880000000${i}`, 'BM14', 'GREEN'));
    const reds = Array.from({ length: 12 }, (_, i) => mk(`+9188000001${String(i).padStart(2, '0')}`, 'NS2', 'RED'));
    const rows = allocateWaba([...greens, ...reds], [], [], planSettings.parse({ targetDate: '2026-10-22', webinarTime: '11 AM', total: 50_000 }));
    const used = rows.filter((r) => r.use);
    expect(used.filter((r) => r.rating === 'GREEN')).toHaveLength(5);
    expect(used.reduce((t, r) => t + r.batches, 0)).toBe(50);
    expect(used.filter((r) => r.rating === 'RED')).toHaveLength(10);
    const keptBack = rows.filter((r) => r.rating === 'GREEN' && !r.use);
    expect(keptBack).toHaveLength(3);
    expect(keptBack.every((r) => r.reason.startsWith('Kept back: 5 GREEN numbers a day at most') && !r.spare)).toBe(true);
  });
  it('takes at most 3 VS1 numbers and says so on the fourth', () => {
    const vs1 = Array.from({ length: 6 }, (_, i) => mk(`+91870000000${i}`, 'VS1', 'RED'));
    const others = Array.from({ length: 15 }, (_, i) => mk(`+9187000001${String(i).padStart(2, '0')}`, 'BM14', 'RED'));
    const rows = allocateWaba([...vs1, ...others], [], [], planSettings.parse({ targetDate: '2026-10-22', webinarTime: '11 AM', total: 40_000 }));
    const usedVs1 = rows.filter((r) => r.use && r.bm === 'VS1');
    expect(usedVs1).toHaveLength(3);
    expect(usedVs1.every((r) => r.batches === 2)).toBe(true);
    expect(rows.filter((r) => r.bm === 'VS1' && !r.use && r.reason.startsWith('Kept back: 3 VS1 numbers a day at most'))).toHaveLength(3);
    expect(rows.filter((r) => r.use).reduce((t, r) => t + r.batches, 0)).toBe(40);
  });
});

describe('VS1 RED numbers carry at most 2 batches a day (the owner, 20 Oct 2026)', () => {
  it('caps the RED VS1 number at 2, leaves GREEN VS1 and RED numbers of other BMs on their usual allowance', () => {
    const rows = allocateWaba(pool, [], [], st);
    const by = new Map(rows.map((r) => [r.number, r]));
    expect(by.get('+918123260654')).toMatchObject({ use: true, batches: 2 });
    expect(by.get('+918123260654')!.reason).toContain('VS1 RED: 2 batches a day');
    expect(by.get('+918123260655')).toMatchObject({ use: true, batches: 4 });
    expect(by.get('+918123260656')).toMatchObject({ use: true, batches: 3 });
    expect(by.get('+918123260656')!.reason).not.toContain('VS1 RED');
  });
});
