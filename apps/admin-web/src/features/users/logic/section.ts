/**
 * One read of the user detail: its data, or a failure the section shows
 * instead of an empty list or a zero (S8 of odd/tasks/admin-users-hardening.md).
 */
export type Section<T> = { ok: true; data: T } | { ok: false };
