CREATE TYPE "public"."refund_purpose" AS ENUM (
  'cancellation',
  'overdue_payout',
  'dispute',
  'checkout_recovery'
);
