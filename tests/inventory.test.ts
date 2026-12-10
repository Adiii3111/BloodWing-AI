import { describe, expect, it } from 'vitest';
import { Inventory, rbcCompatible } from '../src/engine/sim/inventory';

const req = (group: 'O-' | 'O+' | 'A+' | 'AB+', profile: 'P1' | null = null, validUntil = 0) => ({ group, profile, validUntil, producedAfter: -Infinity });

describe('inventory', () => {
  it('conserves units through every transition', () => {
    const inv = new Inventory('identical', 0);
    for (let i = 0; i < 10; i++) inv.receive('O+', 'STD', 0, 0, 42);
    const ids = inv.select('center', ['available'], req('O+'), 4, 1)!;
    ids.forEach((id) => inv.transition(id, 'reserved', 1));
    inv.transition(ids[0], 'in-transit', 2);
    inv.transition(ids[0], 'at-hospital', 3, 'MGH');
    inv.transition(ids[0], 'allocated', 4);
    inv.transition(ids[0], 'transfused', 5);
    inv.transition(ids[1], 'available', 5);
    const c = inv.conservation();
    expect(c.balanced).toBe(true);
    expect(c.locationErrors).toBe(0);
    expect(c.byStatus.transfused).toBe(1);
    expect(c.byStatus.reserved).toBe(2);
    expect(c.sum).toBe(10);
  });

  it('prevents double allocation and reuse of terminal units', () => {
    const inv = new Inventory('identical', 0);
    const u = inv.receive('A+', 'STD', 0, 0, 42);
    inv.transition(u.id, 'reserved', 1);
    expect(() => inv.transition(u.id, 'reserved', 1)).toThrow();
    inv.transition(u.id, 'in-transit', 2);
    inv.transition(u.id, 'at-hospital', 3, 'BMC');
    inv.transition(u.id, 'allocated', 4);
    inv.transition(u.id, 'transfused', 5);
    expect(() => inv.transition(u.id, 'available', 6)).toThrow();
  });

  it('never reserves, dispatches or allocates expired units', () => {
    const inv = new Inventory('identical', 0);
    const u = inv.receive('O+', 'STD', -42 * 1440, 0, 42); // expires at t = 0
    expect(inv.select('center', ['available'], req('O+'), 1, 1)).toBeNull();
    expect(() => inv.transition(u.id, 'reserved', 1)).toThrow();
    expect(inv.expiredCandidates(1).map((x) => x.id)).toEqual([u.id]);
  });

  it('allocates first-expiring units first (FEFO)', () => {
    const inv = new Inventory('identical', 0);
    const late = inv.receive('O+', 'STD', 0, 0, 42);
    const early = inv.receive('O+', 'STD', -20 * 1440, 0, 42);
    expect(inv.select('center', ['available'], req('O+'), 1, 1)).toEqual([early.id]);
    expect(inv.select('center', ['available'], req('O+'), 2, 1)).toEqual([early.id, late.id]);
  });

  it('applies the compatibility abstraction', () => {
    expect(rbcCompatible('O-', 'AB+')).toBe(true);
    expect(rbcCompatible('A+', 'A-')).toBe(false);
    expect(rbcCompatible('B+', 'A+')).toBe(false);
    const inv = new Inventory('identical', 0);
    inv.receive('O-', 'STD', 0, 0, 42);
    expect(inv.select('center', ['available'], req('A+'), 1, 1)).toBeNull();
    const inv2 = new Inventory('compatible', 0);
    inv2.receive('O-', 'STD', 0, 0, 42);
    expect(inv2.select('center', ['available'], req('A+'), 1, 1)).toHaveLength(1);
  });

  it('honours required antigen profiles and keeps matched units for patients who need them', () => {
    const inv = new Inventory('identical', 0);
    const p1 = inv.receive('O+', 'P1', -10 * 1440, 0, 42);
    const std = inv.receive('O+', 'STD', 0, 0, 42);
    expect(inv.select('center', ['available'], req('O+', 'P1'), 1, 1)).toEqual([p1.id]);
    // A patient without a profile requirement gets the untagged unit even though it expires later.
    expect(inv.select('center', ['available'], req('O+'), 1, 1)).toEqual([std.id]);
  });

  it('enforces remaining shelf life and maximum age', () => {
    const inv = new Inventory('identical', 0);
    inv.receive('O+', 'STD', -30 * 1440, 0, 42); // expires day 12, produced day −30
    expect(inv.select('center', ['available'], { group: 'O+', profile: null, validUntil: 13 * 1440, producedAfter: -Infinity }, 1, 0)).toBeNull();
    expect(inv.select('center', ['available'], { group: 'O+', profile: null, validUntil: 0, producedAfter: -21 * 1440 }, 1, 0)).toBeNull();
  });

  it('returns every qualifying unit when count ≤ 0', () => {
    const inv = new Inventory('identical', 0);
    for (let i = 0; i < 3; i++) inv.receive('O+', 'STD', 0, 0, 42);
    expect(inv.select('center', ['available'], req('O+'), 0, 1)).toHaveLength(3);
  });

  it('accumulates time-weighted inventory only after the measurement start', () => {
    const inv = new Inventory('identical', 100);
    inv.receive('O+', 'STD', 0, 0, 42);
    inv.advance(200);
    expect(inv.centerUnitMin).toBe(100);
  });
});
