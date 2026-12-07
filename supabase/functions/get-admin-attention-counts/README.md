# Admin attention counts

Read-only counts for the admin-web home inbox (#867, `odd/tasks/admin-home-inbox.md`). GET or POST with the admin's bearer token; no body.

The function resolves the token with `auth.getUser` and requires an active admin in `profiles_private` (`isActiveAdmin`) before any source is read: no token or an unknown one answers 401 `AUTH_REQUIRED`, anyone else 403 `ADMIN_ONLY`, a failed admin lookup 500 `INTERNAL_ERROR`, another method 405 `METHOD_NOT_ALLOWED`.

Success is `{ queues: [{ key, count, oldest_at }] }` with the nine keys in this fixed order: `refunds`, `failed`, `overdue`, `disputes`, `cancel`, `labels`, `late`, `verify`, `ready`. `oldest_at` is an ISO timestamp of the item that waits longest, or null. No amounts are returned.

| Key        | Source                                                                                 | Count                       | `oldest_at`                                               |
| ---------- | -------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------- |
| `refunds`  | `fn_list_shipment_refund_problems` (server credentials)                                | rows                        | min `since`                                               |
| `failed`   | `fn_get_admin_payout_queue` bucket `action-required`, every page                       | `counts["action-required"]` | per row, `payout_run_failed_at`, else `completed_at`; min |
| `overdue`  | `fn_get_admin_payout_queue` bucket `overdue`, every page                               | `counts.overdue`            | min `completed_at`                                        |
| `disputes` | `admin_disputes_monitor_view` (caller session), `open`/`under_review`/`waiting_return` | head count                  | min `dispute_date`                                        |
| `cancel`   | `fn_list_shipment_cancellation_reviews` (server credentials)                           | rows                        | min `review_required_at`                                  |
| `labels`   | `fn_list_shipment_label_reconciliations` (server credentials)                          | rows                        | min `stuck_at`                                            |
| `late`     | `fn_list_shipment_late_carrier_activity` (server credentials)                          | rows                        | min `late_carrier_activity_at`                            |
| `verify`   | `admin_product_queue_view` (caller session)                                            | head count                  | min `submitted_at`                                        |
| `ready`    | `fn_get_admin_payout_queue('', 'ready', 0, 'selection')`                               | `selectedGroupCount`        | min `completed_at` of eligible rows                       |

The admin views are read with a client built from the publishable key and the caller's token, as the admin-web screens read them. `admin_product_queue_view` filters by `is_admin()`, so a server-credential read would see it empty; `admin_disputes_monitor_view` is `security_invoker` and relies on the `disputes` RLS (admin, buyer or seller). The function's active-admin check runs before either read, so the caller is an admin. The service-only functions refuse anything but `service_role`, so they are read with the secret key. Payout pages stop after 25 pages (500 groups) with a `WARN` log; the count stays exact, the oldest covers the pages read. For `overdue` and `failed`, `oldest_at` reads the pages in sequence, not from one snapshot, so a group that moves between pages while they are read can be missed; the count comes from one call and stays exact.

`ready` trusts `selectedGroupCount` only when the answer says `selectionComplete: true`; the SQL selects every selectable group with no page bound (`supabase/schemas/public/functions/fn_get_admin_payout_queue.sql`, `chosen_groups`), so any other answer fails the queue (`SELECTION_INCOMPLETE` in the log) instead of showing a lower number.

A source that fails or answers an unusable shape does not fail the request: its queue answers `count: null`, `oldest_at: null`, `error: "SOURCE_FAILED"`, the raw error goes to the `ERROR` log, and the function reports it to Sentry with fingerprint `['admin-attention-source-failed', 'get-admin-attention-counts', <key>]`. A source that takes longer than 10 s (`SOURCE_DEADLINE_MS`, its pages included) is handled the same way with `error: "SOURCE_TIMEOUT"`, and its payout page reads stop; the sources run in parallel, so the response waits at most about that long.

No migration, secret, cron or webhook is needed: `SUPABASE_URL`, `SUPABASE_SECRET_KEYS` and `SUPABASE_PUBLISHABLE_KEYS` are injected by the runtime.
