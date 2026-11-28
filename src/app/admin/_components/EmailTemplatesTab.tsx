'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, Save, Send } from 'lucide-react';
import { useToast } from '../../../ui/use-toast';
import { Action, Badge, ConfirmDeleteDialog, Field, Panel, SelectField, TextAreaField, TextField } from './ui';

/**
 * Email tab.
 *
 * Written for the store team, not developers. Each email the store sends is a
 * tab across the top; the open tab shows its subject, its message and a live
 * preview, and nothing else. An email is a plain message with
 * {{placeholders}}; the server lays it out (src/lib/server/mail/custom-templates.ts),
 * and a line whose detail is empty for an order — no tracking number yet —
 * is left out on its own, so nobody has to write {{#…}} wrappers.
 *
 * Rendering for the preview happens on the server, so what is shown here is
 * exactly what customers get. Self-contained — it loads its own data — so the
 * console page only has to mount it.
 */

type Format = 'text' | 'html';

interface StoredTemplate {
  kind: string;
  subject: string;
  html: string;
  format: Format;
  placeholder_map: Record<string, string>;
  enabled: boolean;
  updated_at: string;
}

interface EmailKind {
  kind: string;
  label: string;
  trigger: string;
  recipient: 'customer' | 'store';
  template: StoredTemplate | null;
}

interface Draft {
  subject: string;
  html: string;
  format: Format;
  placeholder_map: Record<string, string>;
  enabled: boolean;
}

interface Preview {
  subject: string;
  html: string;
  check: {
    unknown: { tag: string }[];
    matched: { tag: string; field: string }[];
    errors: string[];
  } | null;
}

interface LoadedData {
  kinds: EmailKind[];
  mail: { configured: boolean; from: string | null; storeAlert: string | null };
  adminEmail: string | null;
}

/**
 * What the "Insert a detail" menu offers, in the team's words. A short,
 * curated list: the full catalogue (and every alias) still works when typed,
 * it just is not put in front of anyone.
 */
const INSERT_GROUPS: { group: string; items: { key: string; label: string; ownLine?: boolean }[] }[] = [
  {
    group: 'Customer',
    items: [
      { key: 'customer_name', label: 'Customer name' },
      { key: 'customer_first_name', label: 'First name' },
    ],
  },
  {
    group: 'Order',
    items: [
      { key: 'order_number', label: 'Order ID' },
      { key: 'order_date', label: 'Order date' },
      { key: 'item_names', label: 'Products ordered' },
      { key: 'total', label: 'Amount paid' },
      { key: 'items_table_html', label: 'Order summary (items and total)', ownLine: true },
      { key: 'address_html', label: 'Shipping address', ownLine: true },
      { key: 'view_order_button_html', label: '“View your order” link', ownLine: true },
      { key: 'shop_url', label: 'Website link' },
    ],
  },
  {
    group: 'Shipping',
    items: [
      { key: 'tracking_number', label: 'Tracking ID' },
      { key: 'tracking_url', label: 'Tracking link' },
      { key: 'estimated_delivery', label: 'Estimated delivery date' },
    ],
  },
];

const INSERT_ITEMS = INSERT_GROUPS.flatMap((g) => g.items);

/** Store fields in the team's words, for the "not recognised" picker. */
const FIELD_OPTIONS = INSERT_ITEMS.filter((i) => !i.ownLine);

const EMPTY_DRAFT: Draft = { subject: '', html: '', format: 'text', placeholder_map: {}, enabled: true };

const draftFrom = (template: StoredTemplate | null): Draft =>
  template
    ? {
        subject: template.subject,
        html: template.html,
        format: template.format ?? 'html',
        placeholder_map: template.placeholder_map ?? {},
        enabled: template.enabled,
      }
    : EMPTY_DRAFT;

const sameDraft = (a: Draft, b: Draft) =>
  a.subject === b.subject &&
  a.html === b.html &&
  a.format === b.format &&
  a.enabled === b.enabled &&
  JSON.stringify(a.placeholder_map) === JSON.stringify(b.placeholder_map);

const templatePayload = (d: Draft) => ({
  subject: d.subject,
  html: d.html,
  format: d.format,
  placeholder_map: d.placeholder_map,
});

/** Whether customers currently get the team's own wording. */
const usesOwnText = (kind: EmailKind) => Boolean(kind.template?.enabled && kind.template.html.trim());

/**
 * Tidy text pasted from a document.
 *
 * A "Subject: …" line is lifted out into the subject field. Google Docs and
 * Word copy paragraphs as single line breaks, which this editor reads as
 * lines within one paragraph — so a paste with no blank lines at all is
 * treated as one paragraph per line, which is what the document showed.
 */
function tidyPastedText(text: string): { body: string; subject: string | null } {
  let lines = text.replace(/\r\n?/g, '\n').split('\n');
  // The doc's own heading for the email ("SHIPPING MAIL") is not part of it.
  const firstText = lines.findIndex((l) => l.trim());
  if (firstText !== -1 && /^[A-Z0-9 &/-]*\bE?MAIL\s*$/.test(lines[firstText].trim())) {
    lines = lines.filter((_, i) => i !== firstText);
  }
  let subject: string | null = null;
  const subjectIndex = lines.findIndex((l) => /^\s*subject\s*:/i.test(l));
  if (subjectIndex !== -1) {
    subject = lines[subjectIndex].replace(/^\s*subject\s*:\s*/i, '').trim() || null;
    lines = lines.filter((_, i) => i !== subjectIndex);
  }
  let body = lines.join('\n');
  if (!/\n[ \t]*\n/.test(body) && lines.length > 2) body = lines.filter((l) => l.trim()).join('\n\n');
  return { body, subject };
}

export function EmailTemplatesTab() {
  const { toast } = useToast();
  const [data, setData] = useState<LoadedData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The email tab that is open; null until the list loads, then the first one. */
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [saving, setSaving] = useState(false);
  /** Why the last save was refused; stays until the draft changes. */
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/email-templates');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not load the emails.');
      setData(body);
      setSelected((current) => current ?? body.kinds?.[0]?.kind ?? null);
      setTestTo((current) => current || body.adminEmail || '');
    } catch (err: any) {
      setLoadError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const current = data?.kinds.find((k) => k.kind === selected) ?? null;
  const saved = useMemo(() => draftFrom(current?.template ?? null), [current]);
  const dirty = !sameDraft(draft, saved);
  const isText = draft.format === 'text';
  const hasTemplate = draft.html.trim().length > 0;

  // Opening an email loads its saved wording into the editor.
  useEffect(() => {
    setDraft(saved);
  }, [saved]);

  // Any edit may have fixed whatever the last save was refused for.
  useEffect(() => {
    setSaveError(null);
  }, [draft]);

  // Live preview, debounced. An empty message previews the standard email,
  // which is what goes out until the team's own wording is saved.
  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setPreviewing(true);
      try {
        const res = await fetch('/api/admin/email-templates/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            kind: current.kind,
            template: draft.html.trim() ? templatePayload(draft) : null,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (res.ok) setPreview(body);
      } catch {
        // Aborted by the next keystroke, or offline; the last preview stays.
      } finally {
        if (!controller.signal.aborted) setPreviewing(false);
      }
    }, 450);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [current, draft]);

  const check = hasTemplate ? preview?.check ?? null : null;
  // Filtered against the live draft: the check comes from the last preview and
  // lags a choice the admin has just made.
  const unknown = (check?.unknown ?? []).filter((u) => !draft.placeholder_map[u.tag]);
  const errors = check?.errors ?? [];

  /* ---------------- Navigation ---------------- */

  const openEmail = (kind: string) => {
    if (kind === selected) return;
    if (dirty && !window.confirm('You have unsaved changes. Switch emails without saving?')) return;
    setSelected(kind);
    setPreview(null);
  };

  /* ---------------- Editing ---------------- */

  const insertAtCursor = (snippet: string, ownLine = false) => {
    const el = editorRef.current;
    const start = el?.selectionStart ?? draft.html.length;
    const end = el?.selectionEnd ?? start;
    const before = draft.html.slice(0, start);
    const after = draft.html.slice(end);
    // A section sits in its own paragraph, so it needs a blank line each side.
    const text = ownLine
      ? `${before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : ''}${snippet}${after.startsWith('\n') ? '' : '\n\n'}`
      : snippet;
    setDraft((d) => ({ ...d, html: before + text + after }));
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    });
  };

  const setMapping = (tag: string, target: string) => {
    setDraft((d) => {
      const map = { ...d.placeholder_map };
      if (target) map[tag] = target;
      else delete map[tag];
      return { ...d, placeholder_map: map };
    });
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!isText) return;
    const pasted = e.clipboardData.getData('text/plain');
    if (!pasted) return;
    const { body, subject } = tidyPastedText(pasted);
    if (body === pasted && !subject) return;
    e.preventDefault();
    insertAtCursor(body);
    if (subject && !draft.subject.trim()) setDraft((d) => ({ ...d, subject }));
  };

  /* ---------------- Server actions ---------------- */

  const handleSave = async () => {
    if (!current) return;
    setSaving(true);
    try {
      // Saving always means "send this wording" — there is no separate switch.
      const res = await fetch(`/api/admin/email-templates/${current.kind}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, enabled: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = body.error || 'Could not save.';
        setSaveError(message);
        throw new Error(message);
      }
      setData((d) =>
        d && {
          ...d,
          kinds: d.kinds.map((k) => (k.kind === current.kind ? { ...k, template: body.template } : k)),
        }
      );
      toast({ title: 'Saved', description: `The “${current.label}” email now uses this wording.` });
    } catch (err: any) {
      toast({ title: 'Not saved', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!current) return;
    setResetting(true);
    try {
      const res = await fetch(`/api/admin/email-templates/${current.kind}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not reset this email.');
      setData((d) =>
        d && { ...d, kinds: d.kinds.map((k) => (k.kind === current.kind ? { ...k, template: null } : k)) }
      );
      setResetOpen(false);
      toast({ title: 'Back to standard', description: `The “${current.label}” email uses the standard wording again.` });
    } catch (err: any) {
      toast({ title: 'Reset failed', description: err.message, variant: 'destructive' });
    } finally {
      setResetting(false);
    }
  };

  const handleTest = async () => {
    if (!current) return;
    setSending(true);
    try {
      const res = await fetch('/api/admin/email-templates/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: current.kind,
          to: testTo,
          template: hasTemplate ? templatePayload(draft) : null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not send the test email.');
      toast({ title: 'Test email sent', description: `Check ${testTo}. The subject starts with [TEST].` });
    } catch (err: any) {
      toast({ title: 'Test not sent', description: err.message, variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  /* ---------------- Render ---------------- */

  if (loadError) {
    return (
      <Panel>
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-600" />
          <div className="space-y-3">
            <p className="text-sm text-slate-700">{loadError}</p>
            <Action size="sm" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" />
              Try again
            </Action>
          </div>
        </div>
      </Panel>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center gap-2 py-12 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading emails…
      </div>
    );
  }

  const notConfigured = !data.mail.configured && (
    <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
      Email sending is not set up on this server yet, so no emails will go out.
    </p>
  );

  if (!current) {
    return (
      <div className="space-y-4">
        {notConfigured}
        <Panel>
          <p className="text-sm text-slate-500">No emails to edit.</p>
        </Panel>
      </div>
    );
  }

  /* ---------- Email tabs + the open email ---------- */

  return (
    <div className="space-y-4">
      {notConfigured}

      <div className="rounded-xl border border-slate-200 bg-white">
        {/* Scrolls sideways on a phone rather than wrapping into a jumble. */}
        <div role="tablist" aria-label="Emails" className="flex gap-1 overflow-x-auto px-2 pt-2">
          {data.kinds.map((k) => {
            const active = k.kind === current.kind;
            const own = usesOwnText(k);
            return (
              <button
                key={k.kind}
                role="tab"
                aria-selected={active}
                onClick={() => openEmail(k.kind)}
                title={own ? 'Uses your wording' : 'Uses the standard email'}
                className={`-mb-px flex flex-shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${
                  active
                    ? 'border-[#a6101b] font-medium text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {k.label}
                {k.recipient === 'store' && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Store
                  </span>
                )}
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 rounded-full ${own ? 'bg-emerald-500' : 'bg-slate-300'}`}
                />
                {active && dirty && <span className="text-xs text-amber-600">•&nbsp;unsaved</span>}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3">
          <p className="text-xs text-slate-500">{current.trigger}</p>
          {usesOwnText(current) ? (
            <Badge tone="success" className="normal-case">Your wording</Badge>
          ) : (
            <Badge tone="neutral" className="normal-case">Standard email</Badge>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* ---------------- Editor ---------------- */}
        <Panel>
          <div className="space-y-4">
            <Field label="Subject" htmlFor="email-subject">
              <TextField
                id="email-subject"
                value={draft.subject}
                placeholder={preview && !hasTemplate ? preview.subject : 'Subject line'}
                onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
              />
            </Field>

            <div className="space-y-2">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <label htmlFor="email-body" className="text-xs font-medium text-slate-600">
                  Message
                </label>
                {isText && (
                  <SelectField
                    value=""
                    aria-label="Insert a detail"
                    onChange={(e) => {
                      const item = INSERT_ITEMS.find((i) => i.key === e.target.value);
                      if (item) insertAtCursor(`{{${item.key}}}`, item.ownLine);
                    }}
                    className="h-8 w-56 text-xs"
                  >
                    <option value="">+ Insert a detail…</option>
                    {INSERT_GROUPS.map((g) => (
                      <optgroup key={g.group} label={g.group}>
                        {g.items.map((i) => (
                          <option key={i.key} value={i.key}>
                            {i.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </SelectField>
                )}
              </div>

              <TextAreaField
                id="email-body"
                ref={editorRef}
                value={draft.html}
                spellCheck={isText}
                onPaste={handlePaste}
                placeholder={
                  'Write or paste the email here, e.g.\n\nHey {{customer_name}},\n\nYour order {{order_number}} is confirmed.\n\nLeave it empty to use the standard email.'
                }
                onChange={(e) => setDraft((d) => ({ ...d, html: e.target.value }))}
                className={`h-[460px] resize-y leading-relaxed ${isText ? 'text-sm' : 'font-mono text-xs'}`}
              />

              {isText ? (
                <p className="text-xs leading-relaxed text-slate-500">
                  Leave an empty line between paragraphs. Put <strong>**two stars**</strong> around words to make
                  them bold. A line whose detail is missing, like a tracking ID that is not set yet, is left out
                  automatically.
                </p>
              ) : (
                <p className="text-xs text-slate-500">This email was set up as HTML code.</p>
              )}

              {/* Shown here, beside the text, because these stop the save. */}
              {errors.map((error) => (
                <p
                  key={error}
                  className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  <span>
                    <strong>Can&apos;t save yet:</strong> {error}
                  </span>
                </p>
              ))}

              {/* Only names that resolve to nothing need a person; known
                  aliases ({{order_id}}, {{tracking_link}}…) just work. */}
              {unknown.map(({ tag }) => (
                <div
                  key={tag}
                  className="space-y-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
                >
                  <p>
                    <strong>{`{{${tag}}}`}</strong> isn&apos;t a detail we know, so it would be blank. What should
                    it show?
                  </p>
                  <SelectField value="" onChange={(e) => setMapping(tag, e.target.value)} className="h-8 bg-white text-xs">
                    <option value="">Choose…</option>
                    {FIELD_OPTIONS.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </SelectField>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <Action variant="primary" onClick={handleSave} disabled={saving || !dirty || !draft.subject.trim()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save
              </Action>
              {dirty && (
                <>
                  <Action variant="ghost" onClick={() => setDraft(saved)}>
                    Undo changes
                  </Action>
                  <span className="text-xs text-amber-700">Not saved yet</span>
                </>
              )}
              {current.template && !dirty && (
                <button
                  onClick={() => setResetOpen(true)}
                  className="ml-auto text-xs text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline"
                >
                  Go back to standard email
                </button>
              )}
            </div>
            {saveError && (
              <p className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>
                  <strong>Not saved.</strong> {saveError}
                </span>
              </p>
            )}
          </div>
        </Panel>

        {/* ---------------- Preview ---------------- */}
        <div className="xl:sticky xl:top-20 xl:self-start">
          <Panel
            title={
              <span className="flex items-center gap-2">
                Preview
                {previewing && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              </span>
            }
            description="How it looks to the customer, with a sample order."
            bodyClassName="p-0"
          >
            <div className="border-b border-slate-100 px-5 py-3">
              <p className="text-sm font-medium text-slate-900">{preview?.subject || '—'}</p>
            </div>
            {/* sandbox with no permissions: a pasted template cannot run scripts here. */}
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={preview?.html ?? ''}
              className="h-[560px] w-full bg-white"
            />
            <div className="flex flex-col gap-2 border-t border-slate-100 px-5 py-3 sm:flex-row sm:items-center">
              <span className="flex-shrink-0 text-xs text-slate-500">Send a test to</span>
              <TextField
                type="email"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="you@example.com"
                aria-label="Test email address"
                className="h-8 text-xs"
              />
              <Action
                size="sm"
                onClick={handleTest}
                disabled={sending || !testTo || !data.mail.configured}
                className="flex-shrink-0"
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send test
              </Action>
            </div>
          </Panel>
        </div>
      </div>

      <ConfirmDeleteDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title="Go back to the standard email?"
        description={`Your wording for “${current.label}” will be deleted, and customers will get the standard email again.`}
        confirmLabel="Use standard email"
        busy={resetting}
        onConfirm={handleReset}
      />
    </div>
  );
}
