-- ============================================================
-- GORER MART — TRANSACTIONAL EMAIL LOG
-- ============================================================
-- One row per (order, email kind) that has been sent.
--
-- A single payment can be settled by three paths racing each other — the
-- browser's verify-payment call, the Razorpay webhook and the pending-order
-- sweep — and the admin console re-submits the whole order form on every save.
-- Without a record of what already went out, a customer would get the same
-- confirmation two or three times, or a fresh "shipped" email every time the
-- admin fixes a typo in the tracking number.
--
-- The primary key is the lock: a sender claims an email by inserting its row,
-- and only the insert that succeeds sends. If the provider then rejects the
-- message, the sender deletes its claim so a later path can try again.
--
-- Written only by the service role from server code, so RLS is enabled with no
-- policies: no browser session can read or write it.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.order_emails (
  order_id   UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  recipient  TEXT,
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, kind)
);

COMMENT ON TABLE public.order_emails IS
  'Transactional emails already sent per order. The primary key prevents duplicate sends.';
COMMENT ON COLUMN public.order_emails.kind IS
  'order_confirmed | store_new_order | order_shipped | order_delivered | order_cancelled | order_refunded';

ALTER TABLE public.order_emails ENABLE ROW LEVEL SECURITY;
