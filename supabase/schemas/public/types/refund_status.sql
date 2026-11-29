CREATE TYPE "public"."refund_status" AS ENUM (
  'pending',
  'requires_action',
  'succeeded',
  'failed',
  'canceled'
);
