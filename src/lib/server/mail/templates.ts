import { SITE_URL } from "@/lib/site";

/**
 * Transactional email templates.
 *
 * Each template takes the same `OrderEmailData` and returns subject, HTML and
 * a plain-text alternative. Sending, de-duplication and triggers live in
 * `order-emails.ts`, so a template can be redesigned here without touching
 * any of that.
 *
 * Every value that came from a customer or the catalog goes through `esc` —
 * names and addresses are free text, and an email client renders HTML.
 */

export interface OrderEmailItem {
  name: string;
  size: string | null;
  color: string | null;
  quantity: number;
  unitPrice: number;
}

export interface OrderEmailAddress {
  fullName: string;
  phone: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface OrderEmailData {
  orderId: string;
  orderNumber: string;
  createdAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  items: OrderEmailItem[];
  subtotal: number;
  shippingCost: number;
  discountAmount: number;
  couponCode: string | null;
  total: number;
  paymentId: string | null;
  address: OrderEmailAddress | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  estimatedDelivery: string | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export const money = (value: number) => inr.format(value);

export function formatDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

const firstName = (data: OrderEmailData) => data.customerName.split(" ")[0] || "there";
const ordersUrl = `${SITE_URL}/account/orders`;

function variantLabel(item: OrderEmailItem): string {
  return [item.size && `Size ${item.size}`, item.color].filter(Boolean).join(" · ");
}

/* ------------------------------------------------------------------ */
/* Shared blocks                                                       */
/* ------------------------------------------------------------------ */

/**
 * The email frame: deliberately plain, like a message typed by a person —
 * white page, no header bar, no card, no footer box. Mail clients render it
 * the same everywhere, and it reads as a note from the store, not a flyer.
 */
export function layout(preheader: string, content: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gorer Mart</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Helvetica,Arial,sans-serif;color:#1a1a1a;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</span>
<div style="max-width:600px;padding:16px;font-size:15px;line-height:1.6;">
${content}
</div>
</body>
</html>`;
}

/** A call to action, as an ordinary link on its own line. */
export function button(href: string, label: string): string {
  return `<p style="margin:0 0 14px;"><a href="${esc(href)}" style="color:#1a1a1a;text-decoration:underline;">${esc(label)}</a></p>`;
}

/** Order summary as plain lines: one per item, then the totals. */
export function itemsTable(data: OrderEmailData): string {
  const items = data.items.map((item) => {
    const variant = variantLabel(item);
    return `${esc(item.name)}${variant ? ` (${esc(variant)})` : ""} × ${item.quantity} — ${money(item.unitPrice * item.quantity)}`;
  });

  const totals = [
    `Subtotal: ${money(data.subtotal)}`,
    data.discountAmount > 0
      ? `Discount${data.couponCode ? ` (${esc(data.couponCode)})` : ""}: −${money(data.discountAmount)}`
      : "",
    `Shipping: ${data.shippingCost > 0 ? money(data.shippingCost) : "Free"}`,
    `<strong>Total: ${money(data.total)}</strong>`,
  ].filter(Boolean);

  return `<p style="margin:0 0 14px;">${items.join("<br>\n")}</p>
<p style="margin:0 0 14px;">${totals.join("<br>\n")}</p>`;
}

export function addressBlock(data: OrderEmailData): string {
  const a = data.address;
  if (!a) return "";
  return `<p style="margin:0 0 14px;"><strong>Shipping to</strong><br>
${esc(a.fullName)}<br>
${esc(a.line1)}${a.line2 ? `<br>${esc(a.line2)}` : ""}<br>
${esc(a.city)}, ${esc(a.state)} ${esc(a.postalCode)}<br>
${esc(a.country)}${a.phone ? `<br>Phone: ${esc(a.phone)}` : ""}</p>`;
}

function itemsText(data: OrderEmailData): string {
  const lines = data.items.map((item) => {
    const variant = variantLabel(item);
    return `- ${item.name}${variant ? ` (${variant})` : ""} x${item.quantity}: ${money(item.unitPrice * item.quantity)}`;
  });
  if (data.discountAmount > 0) lines.push(`Discount: -${money(data.discountAmount)}`);
  lines.push(`Total: ${money(data.total)}`);
  return lines.join("\n");
}

function addressText(data: OrderEmailData): string {
  const a = data.address;
  if (!a) return "";
  return [a.fullName, a.line1, a.line2, `${a.city}, ${a.state} ${a.postalCode}`, a.country]
    .filter(Boolean)
    .join("\n");
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

export function orderConfirmedEmail(data: OrderEmailData): RenderedEmail {
  return {
    subject: `Order confirmed — ${data.orderNumber}`,
    html: layout(
      `Thanks for your order! We're getting ${data.orderNumber} ready.`,
      `<h1 style="margin:0 0 12px;font-size:22px;">Thank you, ${esc(firstName(data))}!</h1>
<p style="margin:0;">Your payment was successful and order <strong>${esc(data.orderNumber)}</strong> is confirmed. We'll email you again as soon as it ships.</p>
${itemsTable(data)}
${addressBlock(data)}
${button(ordersUrl, "View your order")}`
    ),
    text: `Thank you, ${firstName(data)}!

Your payment was successful and order ${data.orderNumber} is confirmed. We'll email you again when it ships.

${itemsText(data)}

Shipping to:
${addressText(data)}

View your order: ${ordersUrl}`,
  };
}

export function orderShippedEmail(data: OrderEmailData): RenderedEmail {
  const eta = formatDate(data.estimatedDelivery);
  const tracking = data.trackingNumber
    ? `<p style="margin:16px 0 0;">Tracking number: <strong>${esc(data.trackingNumber)}</strong></p>`
    : "";
  return {
    subject: `Your order ${data.orderNumber} has shipped`,
    html: layout(
      `Good news — ${data.orderNumber} is on its way.`,
      `<h1 style="margin:0 0 12px;font-size:22px;">It's on the way, ${esc(firstName(data))}!</h1>
<p style="margin:0;">Order <strong>${esc(data.orderNumber)}</strong> has been handed to our courier.${eta ? ` Expected delivery: <strong>${esc(eta)}</strong>.` : ""}</p>
${tracking}
${data.trackingUrl ? button(data.trackingUrl, "Track your shipment") : button(ordersUrl, "View your order")}
${addressBlock(data)}`
    ),
    text: `It's on the way, ${firstName(data)}!

Order ${data.orderNumber} has been handed to our courier.${eta ? ` Expected delivery: ${eta}.` : ""}
${data.trackingNumber ? `Tracking number: ${data.trackingNumber}\n` : ""}${data.trackingUrl ? `Track your shipment: ${data.trackingUrl}\n` : ""}
View your order: ${ordersUrl}`,
  };
}

export function orderDeliveredEmail(data: OrderEmailData): RenderedEmail {
  return {
    subject: `Delivered — ${data.orderNumber}`,
    html: layout(
      `Your Gorer Mart order has arrived.`,
      `<h1 style="margin:0 0 12px;font-size:22px;">Delivered!</h1>
<p style="margin:0;">Hi ${esc(firstName(data))}, order <strong>${esc(data.orderNumber)}</strong> has been delivered. We hope you love it.</p>
<p style="margin:16px 0 0;">If anything isn't right, reply to this email and we'll sort it out.</p>
${button(ordersUrl, "View your order")}`
    ),
    text: `Delivered!

Hi ${firstName(data)}, order ${data.orderNumber} has been delivered. We hope you love it.
If anything isn't right, reply to this email and we'll sort it out.

View your order: ${ordersUrl}`,
  };
}

export function orderCancelledEmail(data: OrderEmailData): RenderedEmail {
  return {
    subject: `Order ${data.orderNumber} has been cancelled`,
    html: layout(
      `Your order ${data.orderNumber} has been cancelled.`,
      `<h1 style="margin:0 0 12px;font-size:22px;">Your order was cancelled</h1>
<p style="margin:0;">Hi ${esc(firstName(data))}, order <strong>${esc(data.orderNumber)}</strong> has been cancelled. If you were charged, the refund of <strong>${money(data.total)}</strong> will be processed to your original payment method.</p>
${itemsTable(data)}
<p style="margin:16px 0 0;">Didn't expect this? Reply to this email and we'll help.</p>`
    ),
    text: `Your order was cancelled

Hi ${firstName(data)}, order ${data.orderNumber} has been cancelled. If you were charged, the refund of ${money(data.total)} will be processed to your original payment method.

${itemsText(data)}

Didn't expect this? Reply to this email and we'll help.`,
  };
}

export function orderRefundedEmail(data: OrderEmailData): RenderedEmail {
  return {
    subject: `Refund processed for ${data.orderNumber}`,
    html: layout(
      `Your refund for ${data.orderNumber} has been processed.`,
      `<h1 style="margin:0 0 12px;font-size:22px;">Your refund is on its way</h1>
<p style="margin:0;">Hi ${esc(firstName(data))}, we've processed the refund for order <strong>${esc(data.orderNumber)}</strong>. It usually takes 5–7 business days to show up in your account, depending on your bank.</p>
${button(ordersUrl, "View your order")}`
    ),
    text: `Your refund is on its way

Hi ${firstName(data)}, we've processed the refund for order ${data.orderNumber}. It usually takes 5-7 business days to show up in your account, depending on your bank.

View your order: ${ordersUrl}`,
  };
}

/** Internal alert to the store. Plain and dense — this is a work queue item. */
export function storeNewOrderEmail(data: OrderEmailData): RenderedEmail {
  const adminUrl = `${SITE_URL}/admin`;
  return {
    subject: `New order ${data.orderNumber} — ${money(data.total)}`,
    html: layout(
      `New paid order from ${data.customerName}.`,
      `<h1 style="margin:0 0 12px;font-size:20px;">New order: ${esc(data.orderNumber)}</h1>
<p style="margin:0;color:#555555;">
${esc(data.customerName)} · <a href="mailto:${esc(data.customerEmail)}">${esc(data.customerEmail)}</a>${data.customerPhone ? ` · ${esc(data.customerPhone)}` : ""}<br>
${data.paymentId ? `Razorpay payment: ${esc(data.paymentId)}` : ""}
</p>
${itemsTable(data)}
${addressBlock(data)}
${button(adminUrl, "Open admin console")}`
    ),
    text: `New order: ${data.orderNumber}

${data.customerName} · ${data.customerEmail}${data.customerPhone ? ` · ${data.customerPhone}` : ""}
${data.paymentId ? `Razorpay payment: ${data.paymentId}\n` : ""}
${itemsText(data)}

Shipping to:
${addressText(data)}

Admin: ${adminUrl}`,
  };
}
