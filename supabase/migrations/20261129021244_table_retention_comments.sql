COMMENT ON TABLE "internal"."account_closures" IS 'One row per closed account. Written by fn_close_account; the delete-account Edge Function and its retry worker update the cleanup columns through fn_claim_account_closures, fn_record_closure_attempt and fn_record_closure_cleanup_step. Only those SECURITY DEFINER functions reach it. Retention: kept forever: closure audit record, one row per closed account.';

COMMENT ON TABLE "internal"."checkout_recovery_shells" IS 'Refund queue for checkout payments that have no order to settle against, one row per payment intent. Only fn_upsert_checkout_recovery_shell, fn_set_checkout_recovery_charge_evidence, fn_claim_checkout_recovery_shells, fn_mark_checkout_recovery_retry, fn_mark_checkout_recovery_reconciliation_needed and fn_finalize_checkout_recovery (SECURITY DEFINER) reach it. Retention: kept forever: money history (CFF art. 30), one row per orphan checkout payment.';

COMMENT ON TABLE "internal"."connect_account_actionability" IS 'Payout gate: legacy compatibility until refreshed, then generation-fenced current Stripe MXN destination snapshots with fail-closed pending refreshes. Signed evidence stays separate and immutable. Retention: bounded: one row per Connect account.';

COMMENT ON TABLE "internal"."connect_account_events" IS 'Append-only, immutable Stripe account/external-account event evidence keyed by Stripe event identity; the derived per-account actionability is a projection rebuilt from this evidence, and it never mutates the Phase 2A payout event ledger. Retention: kept forever: payout evidence.';

COMMENT ON TABLE "internal"."connect_payout_events" IS 'Append-only, immutable Stripe Connect payout event evidence keyed by Stripe event identity; the aggregate payout-run status is a projection rebuilt from this evidence plus authoritative Stripe state. Retention: kept forever: payout evidence.';

COMMENT ON TABLE "internal"."cron_http_requests" IS 'Retention: purged by internal.fn_track_cron_request (rows older than 1 day, on every call).';

COMMENT ON TABLE "internal"."cron_leases" IS 'Retention: bounded: one lease per cron job.';

COMMENT ON TABLE "internal"."ops_failures" IS 'Failures that a cron or trigger catches and continues past, or that an RPC catches and answers with a generic code, with no other record: source is the function, code a SQLSTATE or a named reason, context the ids involved (never personal data or secrets). cron-watchdog reports each row to Sentry and deletes it. Retention: purged by public.fn_delete_ops_failures (cron-watchdog calls it after reporting each row).';

COMMENT ON TABLE "internal"."stripe_fee_reconciliation_jobs" IS 'Server-only recovery ledger for reconciling actual Stripe processing fees against paid orders. Only fn_enqueue_stripe_fee_reconciliation_job, fn_claim_stripe_fee_reconciliation_jobs_leased, fn_transition_stripe_fee_reconciliation_job_leased and fn_complete_stripe_fee_reconciliation_job_leased (SECURITY DEFINER) reach it. Retention: kept forever: money history (CFF art. 30), one row per paid order.';

COMMENT ON TABLE "internal"."webhook_deliveries" IS 'Inbox of provider webhook deliveries, one row per provider and delivery id. Only fn_claim_envia_webhook_delivery and fn_mark_webhook_delivery (SECURITY DEFINER) reach it. Retention: kept forever: until its 90-day purge lands (#450 T2).';

COMMENT ON TABLE "public"."addresses" IS 'Retention: bounded: a few rows per user.';

COMMENT ON TABLE "public"."admin_audit_logs" IS 'Retention: kept forever: admin audit trail.';

COMMENT ON TABLE "public"."admin_user_notes" IS 'Retention: kept forever: moderation history.';

COMMENT ON TABLE "public"."blocked_users" IS 'Retention: bounded: one row per blocked pair of users.';

COMMENT ON TABLE "public"."category_configurations" IS 'Retention: bounded: configuration.';

COMMENT ON TABLE "public"."connect_payout_run_shipments" IS 'Shipment-to-payout-run mapping for Connect manual release reconciliation. Retention: kept forever: payout history.';

COMMENT ON TABLE "public"."connect_payout_runs" IS 'Auditable manual Stripe Connect payout run created by an admin for a seller shipment batch. Retention: kept forever: payout history.';

COMMENT ON TABLE "public"."disputes" IS 'Retention: kept forever: dispute history.';

COMMENT ON TABLE "public"."favorites" IS 'Retention: bounded: one row per user and listing.';

COMMENT ON TABLE "public"."mexico_zips" IS 'Retention: bounded: reference data.';

COMMENT ON TABLE "public"."notifications" IS 'Retention: kept forever: until #652 changes its model; its purge follows (#450 S8).';

COMMENT ON TABLE "public"."order_items" IS 'Retention: kept forever: money history (CFF art. 30, 5 years).';

COMMENT ON TABLE "public"."orders" IS 'Retention: kept forever: money history (CFF art. 30, 5 years).';

COMMENT ON TABLE "public"."product_verification_evidence" IS 'One row per proof of a verification attempt (#651): its kind and its object path in bucket verification (<product_id>/<file>). A proof the seller did not change is a new row with the same path; storage objects are never overwritten. Written only by fn_submit_product_verification. Its foreign key is ON DELETE RESTRICT. Retention: kept forever: verification evidence.';

COMMENT ON TABLE "public"."product_verifications" IS 'One row per verification submission of a listing (#651): what the seller submitted and, once decided, the decision, the reviewer and the notes. Written only by fn_submit_product_verification and the admin lock and verdict RPCs; one open attempt per listing; a decided attempt never changes (trigger product_verifications_keep_decided_closed). The review lock lives on the open attempt. Every foreign key is ON DELETE RESTRICT. Retention: kept forever: verification evidence.';

COMMENT ON TABLE "public"."products" IS 'Retention: kept forever: orders, disputes and reviews reference sold listings.';

COMMENT ON TABLE "public"."profiles" IS 'Public profile information for each user. Retention: bounded: one row per user.';

COMMENT ON TABLE "public"."profiles_private" IS 'Retention: bounded: one row per user.';

COMMENT ON TABLE "public"."push_deliveries" IS 'Push outbox: one row per (notification, push token). Written by fn_enqueue_push_deliveries; claimed and completed by the dispatcher through fn_claim_push_deliveries and fn_record_push_results. expo_ticket_id and sent_at let the dispatcher check receipts later. Retention: purged by public.fn_purge_push_deliveries (dispatch-push calls it; 30 days).';

COMMENT ON TABLE "public"."push_event_policy" IS 'Allowlist of notification (event_kind, recipient_role) pairs that are also delivered by push, with the Android channel. Read by fn_enqueue_push_deliveries. To push a new kind, insert one row. Retention: bounded: configuration.';

COMMENT ON TABLE "public"."push_tokens" IS 'Expo push tokens, one row per device. Written only by fn_register_push_token / fn_unregister_push_token and the push dispatcher (service role). disabled_at is set when Expo reports the token as dead. Retention: bounded: one row per device.';

COMMENT ON TABLE "public"."reports" IS 'User reports of a listing or a user (#653). Exactly one target. Users insert only; admins read; the resolution is written once by the admin workflow (#298), and a resolved report never changes (trigger reports_keep_resolved_closed). Every foreign key is ON DELETE RESTRICT. Retention: kept forever: moderation evidence.';

COMMENT ON TABLE "public"."reviews" IS 'Retention: kept forever: seller reputation history.';

COMMENT ON TABLE "public"."shipment_cancellation_operations" IS 'One durable cancellation identity per shipment. Claim/start RPCs own the fence; fn_record_shipment_cancellation_refund records the Stripe refund. TTL never clears external_started_at. Retention: kept forever: money history (CFF art. 30).';

COMMENT ON TABLE "public"."shipment_completion_events" IS 'Retention: kept forever: payout evidence.';

COMMENT ON TABLE "public"."shipment_label_events" IS 'Retention: kept forever: shipping label history backs disputes and payouts.';

COMMENT ON TABLE "public"."shipment_payout_hold_notes" IS 'Append-only notes an admin writes when keeping an overdue held payout on hold (#549). Written only by fn_admin_record_payout_hold_note, which also writes the admin_audit_logs row; clients have no grants and no policy. Retention: kept forever: payout audit trail.';

COMMENT ON TABLE "public"."shipment_tracking_events" IS 'Retention: kept forever: until its 5-year purge lands (#450 T4).';

COMMENT ON TABLE "public"."shipments" IS 'Retention: kept forever: money history (CFF art. 30, 5 years).';

COMMENT ON TABLE "public"."system_logs" IS 'Retention: kept forever: until #641 drops the table.';

COMMENT ON TABLE "public"."system_settings" IS 'Retention: bounded: configuration.';

COMMENT ON TABLE "public"."webhook_dlq" IS 'Retention: kept forever: until its 90-day purge lands (#450 T3).';
