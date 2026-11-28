-- ============================================================
-- GORER MART — PLAIN-TEXT EMAIL TEMPLATES
-- ============================================================
-- The store team writes emails as plain text with {{placeholders}}; the
-- server lays them out and wraps them in the branded frame. A designed HTML
-- email is still possible, behind the editor's Advanced switch.
--
-- Existing rows (none at the time of writing) keep working as HTML.
-- ============================================================

ALTER TABLE public.email_templates
  ADD COLUMN IF NOT EXISTS format TEXT NOT NULL DEFAULT 'html'
  CHECK (format IN ('text', 'html'));

-- New templates are text unless the editor says otherwise.
ALTER TABLE public.email_templates
  ALTER COLUMN format SET DEFAULT 'text';

COMMENT ON COLUMN public.email_templates.format IS
  'text = plain message laid out in the branded frame; html = complete designed email used as-is.';
