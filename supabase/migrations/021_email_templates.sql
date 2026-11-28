-- ============================================================
-- GORER MART — EDITABLE EMAIL TEMPLATES
-- ============================================================
-- One row per transactional email whose design has been replaced from the
-- admin console (Email templates tab). An email with no row here, or with
-- `enabled = false`, falls back to the built-in design in
-- src/lib/server/mail/templates.ts — so a bad or half-finished template can
-- always be switched off without a deploy.
--
-- `html` and `subject` hold {{placeholder}} tags filled in at send time; see
-- src/lib/server/mail/custom-templates.ts for the tag list.
--
-- `placeholder_map` maps tags the template already used (for example
-- {{OrderID}} from a design built elsewhere) onto the store's own fields, so a
-- template can be pasted in as-is: { "OrderID": "order_number" }.
--
-- Read and written only by the service role from server code, so RLS is
-- enabled with no policies.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.email_templates (
  kind             TEXT PRIMARY KEY
                   CHECK (kind IN (
                     'order_confirmed', 'store_new_order', 'order_shipped',
                     'order_delivered', 'order_cancelled', 'order_refunded'
                   )),
  subject          TEXT NOT NULL,
  html             TEXT NOT NULL,
  placeholder_map  JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled          BOOLEAN NOT NULL DEFAULT true,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by       UUID REFERENCES public.users(id) ON DELETE SET NULL
);

COMMENT ON TABLE public.email_templates IS
  'Admin-edited designs for transactional emails. Missing or disabled rows use the built-in design.';
COMMENT ON COLUMN public.email_templates.placeholder_map IS
  'Template tag → store field, for templates that use their own tag names.';

ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;
