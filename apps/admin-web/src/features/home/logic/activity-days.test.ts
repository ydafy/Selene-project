import { describe, expect, it } from 'bun:test';
import {
  activityTime,
  groupByAdmin,
  groupByDay,
  initialOf,
} from './activity-days';

const NOW = new Date(2026, 11, 6, 10, 42).getTime();
const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 11, day, hour, minute).toISOString();

describe('activity feed days', () => {
  it('groups entries under Hoy, Ayer and older days, keeping their order', () => {
    const entries = [
      { id: 'a', created_at: at(6, 10, 30) },
      { id: 'b', created_at: at(6, 0, 5) },
      { id: 'c', created_at: at(5, 23, 59) },
      { id: 'd', created_at: at(3, 12, 0) },
      { id: 'e', created_at: at(3, 9, 0) },
    ];
    const groups = groupByDay(entries, NOW);
    expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d', 'e'],
    ]);
    expect(groups[0].label).toBe('Hoy');
    expect(groups[1].label).toBe('Ayer');
    expect(groups[2].label).not.toMatch(/^(Hoy|Ayer)$/);
    expect(groups[2].label).toContain('3');
  });

  it('writes relative times today and the clock time on earlier days', () => {
    expect(activityTime(new Date(NOW - 20_000).toISOString(), NOW)).toBe(
      'hace menos de 1 minuto',
    );
    expect(activityTime(at(6, 10, 30), NOW)).toBe('hace 12 minutos');
    expect(activityTime(at(6, 10, 41), NOW)).toBe('hace 1 minuto');
    expect(activityTime(at(6, 9, 41), NOW)).toBe('hace 1 hora');
    expect(activityTime(at(6, 7, 0), NOW)).toBe('hace 3 horas');
    expect(activityTime(at(5, 19, 5), NOW)).toBe('ayer, 19:05');
    expect(activityTime(at(3, 8, 7), NOW)).toMatch(/, 08:07$/);
  });

  it('groups consecutive actions of the same admin under one name, keeping their order', () => {
    const entries = [
      { id: 'a', admin_id: 'memo', admin: { username: 'memo_selene' } },
      { id: 'b', admin_id: 'memo', admin: { username: 'memo_selene' } },
      { id: 'c', admin_id: 'dani', admin: { username: 'dani_selene' } },
      { id: 'd', admin_id: 'memo', admin: { username: 'memo_selene' } },
      { id: 'e', admin_id: null, admin: null },
      { id: 'f', admin_id: null, admin: null },
    ];
    const blocks = groupByAdmin(entries);
    expect(
      blocks.map((block) => [block.name, block.items.map((item) => item.id)]),
    ).toEqual([
      ['memo_selene', ['a', 'b']],
      ['dani_selene', ['c']],
      ['memo_selene', ['d']],
      ['Sistema', ['e', 'f']],
    ]);
    expect(blocks.map((block) => block.initial)).toEqual(['M', 'D', 'M', 'S']);
  });

  it('never groups an admin without id with an admin whose id equals that name', () => {
    const blocks = groupByAdmin([
      { id: 'a', admin_id: 'memo', admin: { username: 'Memo' } },
      { id: 'b', admin_id: null, admin: { username: 'memo' } },
    ]);
    expect(blocks.map((block) => block.key)).toEqual(['id:memo', 'name:memo']);
    expect(blocks.map((block) => block.items.map((item) => item.id))).toEqual([
      ['a'],
      ['b'],
    ]);
  });

  it('takes the first letter of the admin name for the avatar', () => {
    expect(initialOf('dani_selene')).toBe('D');
    expect(initialOf('_memo')).toBe('M');
    expect(initialOf(null)).toBe('S');
    expect(initialOf('')).toBe('S');
  });
});
