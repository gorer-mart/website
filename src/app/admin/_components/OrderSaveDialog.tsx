'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowRight, Check, Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../../../ui/dialog';
import {
  STATUS_EMAIL_LABELS,
  statusChangeEmails,
  type StatusEmailKind,
} from '../../../lib/order-email-rules';
import { Action, Badge, dateTime, shortDate } from './ui';

/**
 * Confirmation step for saving the order editor.
 *
 * Says what is changing, and which customer emails the save will send, before
 * anything happens. Each email can be previewed exactly as the customer will
 * get it (this order, the unsaved tracking details, the template from the
 * Email tab), and unticked to save quietly. An email that already went out
 * for this order starts unticked, so a save can resend it only on purpose.
 */

export interface OrderSnapshot {
  order_status: string;
  payment_status: string;
  tracking_number: string;
  tracking_url: string;
  /** YYYY-MM-DD, or empty. */
  estimated_delivery: string;
}

export interface EmailChoice {
  kind: StatusEmailKind;
  resend: boolean;
}

interface SentRow {
  kind: string;
  recipient: string | null;
  sent_at: string;
}

interface Candidate {
  kind: StatusEmailKind;
  /** Offered because tracking changed on an already-shipped order, not a status change. */
  trackingUpdate: boolean;
}

const FIELD_LABELS: Record<keyof OrderSnapshot, string> = {
  order_status: 'Process status',
  payment_status: 'Payment status',
  tracking_number: 'Tracking number',
  tracking_url: 'Tracking link',
  estimated_delivery: 'Estimated delivery',
};

const capitalise = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function display(field: keyof OrderSnapshot, value: string) {
  if (!value) return '—';
  if (field === 'order_status' || field === 'payment_status') return capitalise(value);
  if (field === 'estimated_delivery') return shortDate(value);
  return value;
}

/** Details the email would print that are not filled in, worded for the admin. */
function missingDetails(kind: StatusEmailKind, draft: OrderSnapshot): string[] {
  if (kind !== 'order_shipped') return [];
  const missing: string[] = [];
  if (!draft.tracking_number) missing.push('tracking number');
  if (!draft.tracking_url) missing.push('tracking link');
  if (!draft.estimated_delivery) missing.push('estimated delivery date');
  return missing;
}

export function OrderSaveDialog({
  open,
  onOpenChange,
  orderId,
  orderNumber,
  customerEmail,
  before,
  draft,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  orderNumber: string;
  customerEmail: string;
  before: OrderSnapshot;
  draft: OrderSnapshot;
  busy: boolean;
  onConfirm: (emails: EmailChoice[]) => void;
}) {
  const [sent, setSent] = useState<SentRow[] | null>(null);
  const [mailConfigured, setMailConfigured] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Partial<Record<StatusEmailKind, boolean>>>({});
  const [previewKind, setPreviewKind] = useState<StatusEmailKind | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const changes = useMemo(
    () =>
      (Object.keys(FIELD_LABELS) as (keyof OrderSnapshot)[]).filter(
        (field) => before[field] !== draft[field]
      ),
    [before, draft]
  );

  const candidates = useMemo<Candidate[]>(() => {
    const list: Candidate[] = statusChangeEmails(before, draft).map((kind) => ({
      kind,
      trackingUpdate: false,
    }));
    // Tracking added or corrected after the order was already marked shipped:
    // the customer may be holding a shipping email without it.
    const trackingChanged =
      before.tracking_number !== draft.tracking_number ||
      before.tracking_url !== draft.tracking_url ||
      before.estimated_delivery !== draft.estimated_delivery;
    if (
      trackingChanged &&
      before.order_status === 'shipped' &&
      draft.order_status === 'shipped'
    ) {
      list.push({ kind: 'order_shipped', trackingUpdate: true });
    }
    return list;
  }, [before, draft]);

  const sentByKind = useMemo(() => {
    const map = new Map<string, SentRow>();
    for (const row of sent ?? []) map.set(row.kind, row);
    return map;
  }, [sent]);

  // Fresh on every open: another admin, or the payment webhook, may have sent
  // something since the drawer was opened.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSent(null);
    setLoadError(null);
    setPreviewKind(null);
    setPreview(null);
    fetch(`/api/admin/orders/${orderId}/emails`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not check which emails were sent.');
        return data as { sent: SentRow[]; mailConfigured: boolean };
      })
      .then((data) => {
        if (cancelled) return;
        setSent(data.sent);
        setMailConfigured(data.mailConfigured);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setSent([]);
        setLoadError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, orderId]);

  // Default ticks once we know what has gone out: new emails on, repeats off.
  useEffect(() => {
    if (!sent) return;
    const next: Partial<Record<StatusEmailKind, boolean>> = {};
    for (const c of candidates) next[c.kind] = !sentByKind.has(c.kind);
    setChosen(next);
  }, [sent, candidates, sentByKind]);

  // Preview follows the draft, so it shows the tracking details being saved.
  useEffect(() => {
    if (!open || !previewKind) return;
    let cancelled = false;
    setPreview(null);
    setPreviewError(null);
    fetch(`/api/admin/orders/${orderId}/emails`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: previewKind,
        tracking_number: draft.tracking_number,
        tracking_url: draft.tracking_url,
        estimated_delivery: draft.estimated_delivery || null,
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not preview the email.');
        if (!cancelled) setPreview({ subject: data.subject, html: data.html });
      })
      .catch((err: Error) => {
        if (!cancelled) setPreviewError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, previewKind, orderId, draft]);

  const canEmail = mailConfigured && Boolean(customerEmail);
  const selected: EmailChoice[] = canEmail
    ? candidates
        .filter((c) => chosen[c.kind])
        .map((c) => ({ kind: c.kind, resend: sentByKind.has(c.kind) }))
    : [];
  const loading = sent === null;

  const confirmLabel =
    selected.length === 0
      ? 'Save changes'
      : selected.length === 1
        ? 'Save and send email'
        : `Save and send ${selected.length} emails`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A save in flight must finish so the admin sees what was sent.
        if (busy) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-2xl gap-4 overflow-y-auto rounded-lg border-slate-200 p-6">
        <DialogHeader className="border-slate-100 pb-3">
          <DialogTitle className="flex items-center gap-2 font-sans text-base font-semibold normal-case tracking-normal text-slate-900">
            <Check className="h-4 w-4" />
            Save order #{orderNumber}?
          </DialogTitle>
          <DialogDescription className="font-sans text-sm font-normal normal-case leading-relaxed tracking-normal text-slate-500">
            Check the changes and the emails below. Nothing is saved or sent until you confirm.
          </DialogDescription>
        </DialogHeader>

        {/* Changes */}
        <section>
          <h3 className="mb-2 text-xs font-medium text-slate-500">Changes</h3>
          {changes.length === 0 ? (
            <p className="text-sm text-slate-500">No fields changed.</p>
          ) : (
            <dl className="divide-y divide-slate-100 rounded-md border border-slate-200">
              {changes.map((field) => (
                <div key={field} className="grid grid-cols-[9rem_1fr] gap-3 px-3 py-2 text-sm">
                  <dt className="text-slate-500">{FIELD_LABELS[field]}</dt>
                  <dd className="flex min-w-0 flex-wrap items-center gap-1.5 text-slate-900">
                    <span className="break-all text-slate-400 line-through">
                      {display(field, before[field])}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="break-all font-medium">{display(field, draft[field])}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        {/* Emails */}
        <section>
          <h3 className="mb-2 text-xs font-medium text-slate-500">Customer emails</h3>

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking which emails were already sent…
            </p>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-slate-500">
              This change does not send an email. Customers are emailed when an order is marked
              Confirmed, Shipped or Delivered.
            </p>
          ) : (
            <div className="space-y-2">
              {!mailConfigured && (
                <Notice>Email sending is not set up on this server, so no email will go out.</Notice>
              )}
              {mailConfigured && !customerEmail && (
                <Notice>This order has no customer email address, so no email can be sent.</Notice>
              )}
              {loadError && (
                <Notice>{loadError} Emails already sent may be sent again if ticked.</Notice>
              )}

              {candidates.map(({ kind, trackingUpdate }) => {
                const already = sentByKind.get(kind);
                const missing = missingDetails(kind, draft);
                const checked = canEmail && Boolean(chosen[kind]);
                const previewing = previewKind === kind;
                return (
                  <div key={kind} className="rounded-md border border-slate-200">
                    <div className="flex items-start gap-3 p-3">
                      <input
                        id={`send-${kind}`}
                        type="checkbox"
                        checked={checked}
                        disabled={!canEmail || busy}
                        onChange={(e) => setChosen((prev) => ({ ...prev, [kind]: e.target.checked }))}
                        className="mt-0.5 h-4 w-4 cursor-pointer accent-slate-900 disabled:cursor-not-allowed"
                      />
                      <label htmlFor={`send-${kind}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                          <Mail className="h-3.5 w-3.5 text-slate-500" />
                          {STATUS_EMAIL_LABELS[kind]}
                          {already && <Badge tone="neutral">Already sent</Badge>}
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {trackingUpdate
                            ? 'Tracking details changed. Tick to send the shipping email with the new details.'
                            : already
                              ? `Sent ${dateTime(already.sent_at)}${already.recipient ? ` to ${already.recipient}` : ''}. Tick to send it again.`
                              : customerEmail
                                ? `To ${customerEmail}`
                                : 'No recipient'}
                        </span>
                        {missing.length > 0 && (
                          <span className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-700">
                            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
                            No {missing.join(', ')} yet — that part is left out of the email. Fill it in
                            above first if the customer should get it.
                          </span>
                        )}
                      </label>
                      <Action
                        size="sm"
                        variant="ghost"
                        onClick={() => setPreviewKind(previewing ? null : kind)}
                      >
                        {previewing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        {previewing ? 'Hide' : 'Preview'}
                      </Action>
                    </div>

                    {previewing && (
                      <div className="border-t border-slate-100 bg-slate-50 p-3">
                        {previewError ? (
                          <p className="text-sm text-rose-600">{previewError}</p>
                        ) : !preview ? (
                          <p className="flex items-center gap-2 text-sm text-slate-500">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Rendering…
                          </p>
                        ) : (
                          <>
                            <p className="mb-2 text-sm text-slate-700">
                              <span className="text-slate-500">Subject:</span> {preview.subject}
                            </p>
                            <iframe
                              title={`${STATUS_EMAIL_LABELS[kind]} preview`}
                              sandbox=""
                              srcDoc={preview.html}
                              className="h-[420px] w-full rounded border border-slate-200 bg-white"
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <DialogFooter className="border-slate-100 pt-4">
          <Action variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Action>
          <Action variant="primary" onClick={() => onConfirm(selected)} disabled={busy || loading}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : selected.length > 0 ? (
              <Mail className="h-4 w-4" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            {busy ? (selected.length > 0 ? 'Saving and sending…' : 'Saving…') : confirmLabel}
          </Action>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
