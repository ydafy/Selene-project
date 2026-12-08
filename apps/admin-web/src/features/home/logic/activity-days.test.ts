import { describe, expect, it } from 'bun:test';
import { activityTime, initialOf } from './activity-days';

const NOW = new Date(2026, 11, 6, 10, 42).getTime();
const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 11, day, hour, minute).toISOString();

describe('activity feed times', () => {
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

  it('takes the first letter of the admin name for the avatar', () => {
    expect(initialOf('dani_selene')).toBe('D');
    expect(initialOf('_memo')).toBe('M');
    expect(initialOf(null)).toBe('S');
    expect(initialOf('')).toBe('S');
  });
});
