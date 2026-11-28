import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { normalizeTrackingUrl } from "@/lib/tracking";
import { getMailConfig, sendMail, warnMailUnconfigured, type MailAddress } from "./zeptomail";
import type { OrderEmailData } from "./templates";
import { renderOrderEmail, type OrderEmailKind } from "./custom-templates";
import { isEmailActive, statusChangeEmails, type OrderStatusSnapshot } from "@/lib/order-email-rules";

/**
 * Order lifecycle emails — what is sent, when, and exactly once.
 *
 * The triggers below are called from the places that change an order:
 *   - `notifyOrderPaid`          verify-payment, the Razorpay webhook and the
 *                                pending-order sweep (whichever settles first)
 *   - `sendOrderEmail`           the admin order editor, awaited, for the
 *                                emails the admin confirmed in its modal
 *   - `notifyOrderStatusChange`  any other status change
 *   - `notifyOrderRefunded`      the Razorpay refund webhook
 *
 * Three rules hold for every one of them:
 *
 *  1. Email never decides the outcome of a request. Triggers are queued with
 *     `after()`, so they run once the response is sent, and every failure is
 *     logged and swallowed. A ZeptoMail outage cannot fail a payment, make the
 *     webhook retry, or block an admin save. (The admin editor awaits its
 *     sends only to report the outcome; the order is already saved by then.)
 *  2. Each (order, kind) is sent at most once, enforced by the primary key on
 *     `order_emails` — see `020_order_emails.sql` — unless an admin explicitly
 *     asks to send it again.
 *  3. The order is re-read from the database at send time, so the email shows
 *     what was actually stored rather than what a caller believed.
 */

export type { OrderEmailKind };
export type { OrderStatusSnapshot };

/* ------------------------------------------------------------------ */
/* Scheduling                                                          */
/* ------------------------------------------------------------------ */

/**
 * Run `task` after the response has been sent.
 *
 * On Vercel a promise left running after the handler returns may be frozen
 * mid-flight; `after()` keeps the function alive until it settles. Outside a
 * request scope (a script, a test) `after()` throws, so fall back to running
 * the task directly.
 */
function runAfterResponse(label: string, task: () => Promise<void>) {
  const guarded = () =>
    task().catch((error) => console.error(`[mail] ${label} failed`, error));
  try {
    after(guarded);
  } catch {
    void guarded();
  }
}

/* ------------------------------------------------------------------ */
/* Triggers                                                            */
/* ------------------------------------------------------------------ */

/** A payment settled: confirm to the customer and alert the store. */
export function notifyOrderPaid(orderId: string) {
  runAfterResponse(`order-paid ${orderId}`, async () => {
    const supabase = createAdminSupabaseClient();
    await sendOrderEmail(supabase, orderId, "order_confirmed");
    await sendOrderEmail(supabase, orderId, "store_new_order");
  });
}

/**
 * An order changed without the admin choosing emails (anything other than the
 * order editor's confirmation modal): send what the transition calls for.
 */
export function notifyOrderStatusChange(
  orderId: string,
  before: OrderStatusSnapshot,
  current: OrderStatusSnapshot
) {
  const kinds = statusChangeEmails(before, current);
  if (kinds.length === 0) return;

  runAfterResponse(`order-status ${orderId}`, async () => {
    const supabase = createAdminSupabaseClient();
    for (const kind of kinds) await sendOrderEmail(supabase, orderId, kind);
  });
}

/** Razorpay reports a processed refund. */
export function notifyOrderRefunded(orderId: string) {
  runAfterResponse(`order-refunded ${orderId}`, async () => {
    await sendOrderEmail(createAdminSupabaseClient(), orderId, "order_refunded");
  });
}

/* ------------------------------------------------------------------ */
/* Sending                                                             */
/* ------------------------------------------------------------------ */

export interface SendOutcome {
  kind: OrderEmailKind;
  status: "sent" | "already_sent" | "skipped" | "failed";
  recipient?: string;
  /** Why it was skipped or failed, worded for the admin. */
  reason?: string;
}

/**
 * Send one email for one order, unless it has already gone out.
 *
 * Claim, then send, then keep or release the claim. The claim comes first so
 * two settlement paths racing each other cannot both pass a "not sent yet"
 * check; if ZeptoMail then refuses the message, the claim is released so the
 * next trigger for this order can try again.
 *
 * `resend` is for an admin who has seen that the email already went out and
 * explicitly asked for it again (e.g. after correcting the tracking link).
 */
export async function sendOrderEmail(
  supabase: SupabaseClient,
  orderId: string,
  kind: OrderEmailKind,
  { resend = false }: { resend?: boolean } = {}
): Promise<SendOutcome> {
  // Switched off for now (see ACTIVE_EMAIL_KINDS): not sent, and not recorded,
  // so turning it back on later behaves as if it was never paused.
  if (!isEmailActive(kind)) return { kind, status: "skipped", reason: "This email is switched off." };

  // Checked before claiming, so an unconfigured deployment never records an
  // email as sent that it did not send.
  const config = getMailConfig();
  if (!config) {
    warnMailUnconfigured();
    return { kind, status: "skipped", reason: "Email sending is not configured (ZeptoMail keys missing)." };
  }

  const data = await loadOrderEmailData(supabase, orderId);
  if (!data) return { kind, status: "failed", reason: "Could not load the order." };

  const isStoreAlert = kind === "store_new_order";
  const recipient: MailAddress | null = isStoreAlert
    ? config.storeAlertAddress
      ? { address: config.storeAlertAddress, name: "Gorer Mart" }
      : null
    : data.customerEmail
      ? { address: data.customerEmail, name: data.customerName }
      : null;

  if (!recipient) {
    if (!isStoreAlert) console.warn(`[mail] ${kind} for ${data.orderNumber}: no customer email on file`);
    return {
      kind,
      status: "skipped",
      reason: isStoreAlert ? "STORE_ALERT_EMAIL is not set." : "This order has no customer email.",
    };
  }

  const { error: claimError } = await supabase
    .from("order_emails")
    .insert({ order_id: orderId, kind, recipient: recipient.address });

  // 23505 = unique_violation: another path already sent (or is sending) it.
  const alreadyClaimed = claimError?.code === "23505";
  if (claimError && !alreadyClaimed) {
    // Most likely `020_order_emails.sql` has not been applied. Sending without
    // the claim would risk duplicates on every settlement path, so don't.
    console.error(`[mail] could not claim ${kind} for ${data.orderNumber} — is migration 020 applied?`, claimError);
    return { kind, status: "failed", reason: "Could not record the email (is migration 020 applied?)." };
  }
  if (alreadyClaimed && !resend) {
    return { kind, status: "already_sent", recipient: recipient.address };
  }

  // The admin's template from the Email templates tab, or the built-in one.
  const rendered = await renderOrderEmail(supabase, kind, data);
  const result = await sendMail({
    to: [recipient],
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    // The store alert's reply-to is the customer, so replying reaches them.
    replyTo: isStoreAlert && data.customerEmail
      ? { address: data.customerEmail, name: data.customerName }
      : undefined,
  });

  if (result.ok) {
    console.info(`[mail] sent ${kind} for ${data.orderNumber}${alreadyClaimed ? " (resend)" : ""}`);
    if (alreadyClaimed) {
      await supabase
        .from("order_emails")
        .update({ sent_at: new Date().toISOString(), recipient: recipient.address })
        .eq("order_id", orderId)
        .eq("kind", kind);
    }
    return { kind, status: "sent", recipient: recipient.address };
  }

  // A resend that failed leaves the earlier, successful send on record.
  if (!alreadyClaimed) {
    const { error: releaseError } = await supabase
      .from("order_emails")
      .delete()
      .eq("order_id", orderId)
      .eq("kind", kind);
    if (releaseError) {
      console.error(`[mail] could not release ${kind} claim for ${data.orderNumber}`, releaseError);
    }
  }
  return { kind, status: "failed", recipient: recipient.address, reason: result.reason };
}

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

function firstOrSelf<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export async function loadOrderEmailData(
  supabase: SupabaseClient,
  orderId: string
): Promise<OrderEmailData | null> {
  const { data: order, error } = await supabase
    .from("orders")
    .select(
      `
      id,
      order_number,
      created_at,
      subtotal,
      shipping_cost,
      discount_amount,
      coupon_code,
      total,
      razorpay_payment_id,
      customer_email,
      customer_phone,
      tracking_number,
      tracking_url,
      estimated_delivery,
      customer:users!user_id ( full_name, email ),
      shipping_address:addresses!shipping_address_id (
        full_name, phone, address_line_1, address_line_2, city, state, postal_code, country
      ),
      order_items ( product_name, size, color, quantity, price )
      `
    )
    .eq("id", orderId)
    .maybeSingle();

  if (error || !order) {
    console.error(`[mail] could not load order ${orderId} for email`, error);
    return null;
  }

  const customer = firstOrSelf<any>(order.customer);
  const address = firstOrSelf<any>(order.shipping_address);

  const customerName =
    String(address?.full_name || customer?.full_name || "").trim() || "Customer";
  const customerEmail = String(order.customer_email || customer?.email || "").trim();

  return {
    orderId: order.id,
    orderNumber: order.order_number,
    createdAt: order.created_at,
    customerName,
    customerEmail,
    customerPhone: order.customer_phone || address?.phone || null,
    items: (order.order_items || []).map((item: any) => ({
      name: item.product_name || "Gorer Mart item",
      size: item.size || null,
      color: item.color || null,
      quantity: num(item.quantity),
      unitPrice: num(item.price),
    })),
    subtotal: num(order.subtotal),
    shippingCost: num(order.shipping_cost),
    discountAmount: num(order.discount_amount),
    couponCode: order.coupon_code || null,
    total: num(order.total),
    paymentId: order.razorpay_payment_id || null,
    address: address
      ? {
          fullName: address.full_name,
          phone: address.phone || null,
          line1: address.address_line_1,
          line2: address.address_line_2 || null,
          city: address.city,
          state: address.state,
          postalCode: address.postal_code,
          country: address.country || "India",
        }
      : null,
    trackingNumber: order.tracking_number || null,
    // Re-validated: it becomes an href in the email, same as on the orders page.
    trackingUrl: normalizeTrackingUrl(order.tracking_url),
    estimatedDelivery: order.estimated_delivery || null,
  };
}
