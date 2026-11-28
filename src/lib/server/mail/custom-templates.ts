import type { SupabaseClient } from "@supabase/supabase-js";
import { SITE_URL } from "@/lib/site";
import {
  addressBlock,
  button,
  esc,
  formatDate,
  itemsTable,
  layout,
  money,
  orderCancelledEmail,
  orderConfirmedEmail,
  orderDeliveredEmail,
  orderRefundedEmail,
  orderShippedEmail,
  storeNewOrderEmail,
  type OrderEmailData,
  type RenderedEmail,
} from "./templates";

/**
 * Admin-editable email templates.
 *
 * The admin console stores a subject and body per email kind in
 * `email_templates` (migrations 021, 022). A body is either:
 *
 *   text  what the store team writes — plain sentences with placeholders. It
 *         is escaped in full, laid out as paragraphs (blank line = new
 *         paragraph, **bold**, [link](url)) and wrapped in the plain frame.
 *         A line whose placeholders are all empty for the order is left out.
 *   html  a complete designed email, used as-is.
 *
 * Both are filled from the order with a small Mustache-style syntax:
 *
 *   {{order_number}}                 a value, HTML-escaped
 *   {{#items}} … {{/items}}          repeated once per order item
 *   {{#tracking_url}} … {{/tracking_url}}   shown only when the value exists
 *   {{^tracking_url}} … {{/tracking_url}}   shown only when it does not
 *   {{items_table_html}}             a ready-made block, inserted as HTML
 *
 * Only keys ending in `_html` are inserted unescaped, and those are built here
 * from escaped parts. Everything else — names, addresses, product titles — is
 * customer or catalog text and is always escaped, whatever braces are used.
 *
 * Templates written elsewhere often use their own tag names ({{order_id}},
 * {{FirstName}}). A tag that matches a known alias resolves on its own; for
 * anything else `placeholder_map` records which store field the admin chose.
 */

/* ------------------------------------------------------------------ */
/* Email kinds                                                         */
/* ------------------------------------------------------------------ */

export const EMAIL_KINDS = [
  {
    kind: "order_confirmed",
    label: "Order confirmed",
    trigger: "Goes to the customer as soon as they pay.",
    recipient: "customer",
  },
  {
    kind: "store_new_order",
    label: "New order alert",
    trigger: "Goes to the store team when a new order is paid.",
    recipient: "store",
  },
  {
    kind: "order_shipped",
    label: "Order shipped",
    trigger: "Goes to the customer when you mark the order Shipped.",
    recipient: "customer",
  },
  {
    kind: "order_delivered",
    label: "Order delivered",
    trigger: "Goes to the customer when you mark the order Delivered.",
    recipient: "customer",
  },
  {
    kind: "order_cancelled",
    label: "Order cancelled",
    trigger: "Goes to the customer when you cancel an order they paid for.",
    recipient: "customer",
  },
  {
    kind: "order_refunded",
    label: "Refund processed",
    trigger: "Goes to the customer when their money is refunded.",
    recipient: "customer",
  },
] as const;

export type OrderEmailKind = (typeof EMAIL_KINDS)[number]["kind"];

export const EMAIL_KIND_IDS = EMAIL_KINDS.map((k) => k.kind) as [OrderEmailKind, ...OrderEmailKind[]];

export const BUILT_IN_TEMPLATES: Record<OrderEmailKind, (data: OrderEmailData) => RenderedEmail> = {
  order_confirmed: orderConfirmedEmail,
  store_new_order: storeNewOrderEmail,
  order_shipped: orderShippedEmail,
  order_delivered: orderDeliveredEmail,
  order_cancelled: orderCancelledEmail,
  order_refunded: orderRefundedEmail,
};

/* ------------------------------------------------------------------ */
/* Placeholders                                                        */
/* ------------------------------------------------------------------ */

export interface PlaceholderInfo {
  key: string;
  group: string;
  description: string;
  /** Other names templates commonly use for this field; drives auto-mapping. */
  aliases?: string[];
  /** Only meaningful inside {{#items}} … {{/items}}. */
  perItem?: boolean;
  /** Use as a section: {{#key}} … {{/key}}. */
  section?: boolean;
  /** A ready-made piece of layout; in a text template it goes on its own line. */
  block?: boolean;
}

export const PLACEHOLDERS: PlaceholderInfo[] = [
  // Order
  { key: "order_number", group: "Order", description: "Order number, e.g. GM-1042", aliases: ["order_id", "orderid", "order_no", "order", "ordernum", "invoice_number"] },
  { key: "order_date", group: "Order", description: "Date the order was placed", aliases: ["date", "order_placed_date", "placed_on", "purchase_date"] },
  { key: "order_url", group: "Order", description: "Link to the customer's My Orders page", aliases: ["order_link", "view_order_url", "orders_url", "track_order_url", "account_url"] },
  { key: "shop_url", group: "Order", description: "Store home page", aliases: ["site_url", "website_url", "store_url", "home_url", "website"] },
  { key: "view_order_button_html", group: "Order", description: "\"View your order\" link on its own line", aliases: ["view_order_button", "order_button"], block: true },
  { key: "admin_url", group: "Order", description: "Admin console (store alert only)", aliases: ["dashboard_url"] },

  // Customer
  { key: "customer_name", group: "Customer", description: "Full name", aliases: ["name", "full_name", "customer", "user_name", "username", "client_name"] },
  { key: "customer_first_name", group: "Customer", description: "First name", aliases: ["first_name", "firstname", "fname"] },
  { key: "customer_email", group: "Customer", description: "Email address", aliases: ["email", "email_address", "user_email"] },
  { key: "customer_phone", group: "Customer", description: "Phone number", aliases: ["phone", "mobile", "phone_number", "contact_number"] },

  // Payment
  { key: "subtotal", group: "Payment", description: "Items total before discount and shipping", aliases: ["sub_total", "items_total", "cart_total"] },
  { key: "discount", group: "Payment", description: "Discount amount (empty when none)", aliases: ["discount_amount", "savings", "coupon_discount"], section: true },
  { key: "coupon_code", group: "Payment", description: "Promo code used (empty when none)", aliases: ["coupon", "promo_code", "promo", "voucher"], section: true },
  { key: "shipping", group: "Payment", description: "Shipping cost, or \"Free\"", aliases: ["shipping_cost", "shipping_charge", "delivery_charge", "delivery_fee", "shipping_fee"] },
  { key: "total", group: "Payment", description: "Amount paid", aliases: ["grand_total", "order_total", "amount", "total_amount", "amount_paid"] },
  { key: "payment_id", group: "Payment", description: "Razorpay payment ID", aliases: ["transaction_id", "txn_id", "razorpay_payment_id", "payment_reference"] },

  // Items
  { key: "items", group: "Items", description: "Repeat a block for each item: {{#items}} … {{/items}}", aliases: ["products", "order_items", "line_items", "cart_items"], section: true },
  { key: "item_name", group: "Items", description: "Product name", aliases: ["product_name", "product", "name_of_product", "title", "product_title"], perItem: true },
  { key: "item_size", group: "Items", description: "Size", aliases: ["size", "product_size"], perItem: true },
  { key: "item_color", group: "Items", description: "Colour", aliases: ["color", "colour", "item_colour", "product_color"], perItem: true },
  { key: "item_variant", group: "Items", description: "Size and colour, e.g. \"Size M · Indigo\"", aliases: ["variant", "options"], perItem: true },
  { key: "item_quantity", group: "Items", description: "Quantity", aliases: ["quantity", "qty", "item_qty"], perItem: true },
  { key: "item_price", group: "Items", description: "Price of one unit", aliases: ["unit_price", "price_each", "product_price"], perItem: true },
  { key: "item_total", group: "Items", description: "Price × quantity", aliases: ["line_total", "item_subtotal", "item_amount"], perItem: true },
  { key: "item_names", group: "Items", description: "Products as one line, e.g. \"Saree, Kurta × 2\"", aliases: ["product_names", "product_list", "products_list", "items_list", "item_list", "products_ordered"] },
  { key: "item_count", group: "Items", description: "Number of items in the order", aliases: ["items_count", "total_items", "number_of_items"] },
  { key: "items_table_html", group: "Items", description: "Order summary block: items, discount, shipping and total", aliases: ["order_summary", "items_table", "order_details", "items_html"], block: true },

  // Address
  { key: "address_name", group: "Address", description: "Recipient name", aliases: ["shipping_name", "recipient_name", "ship_to_name"] },
  { key: "address_line1", group: "Address", description: "Address line 1", aliases: ["address_line_1", "address1", "street"] },
  { key: "address_line2", group: "Address", description: "Address line 2 (may be empty)", aliases: ["address_line_2", "address2", "landmark"], section: true },
  { key: "address_city", group: "Address", description: "City", aliases: ["city"] },
  { key: "address_state", group: "Address", description: "State", aliases: ["state"] },
  { key: "address_postal_code", group: "Address", description: "PIN code", aliases: ["postal_code", "pincode", "pin_code", "zip", "zip_code", "pin"] },
  { key: "address_country", group: "Address", description: "Country", aliases: ["country"] },
  { key: "address_phone", group: "Address", description: "Phone on the shipping address", aliases: ["shipping_phone"] },
  { key: "address_html", group: "Address", description: "\"Shipping to\" address block", block: true, aliases: ["address", "shipping_address", "full_address", "delivery_address", "address_block"] },

  // Shipping
  { key: "tracking_number", group: "Shipping", description: "Courier tracking number (empty until set)", aliases: ["awb", "awb_number", "tracking_id", "tracking_code", "consignment_number"], section: true },
  { key: "tracking_url", group: "Shipping", description: "Courier tracking link (empty until set)", aliases: ["tracking_link", "track_url", "track_link", "shipment_url"], section: true },
  { key: "track_order_button_html", group: "Shipping", description: "\"Track your shipment\" link on its own line (hidden until a tracking link is set)", aliases: ["track_order_button", "tracking_button", "track_button"], block: true },
  { key: "estimated_delivery", group: "Shipping", description: "Expected delivery date (empty until set)", aliases: ["eta", "delivery_date", "expected_delivery", "estimated_delivery_date"], section: true },
];

const KNOWN_KEYS = new Set(PLACEHOLDERS.map((p) => p.key));

/** Lowercase, alphanumerics only — so `Order-ID`, `orderId`, `order_id` all compare equal. */
const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const ALIAS_INDEX: Map<string, string> = (() => {
  const index = new Map<string, string>();
  for (const p of PLACEHOLDERS) {
    index.set(squash(p.key), p.key);
    for (const alias of p.aliases ?? []) {
      if (!index.has(squash(alias))) index.set(squash(alias), p.key);
    }
  }
  return index;
})();

/** Best-guess store field for a foreign tag, or null if there is no confident match. */
export function suggestPlaceholder(tag: string): string | null {
  return ALIAS_INDEX.get(squash(tag)) ?? null;
}

/** The store field a tag reads: the admin's mapping, else the tag itself or its alias. */
function resolveKey(tag: string, map: Record<string, string>): string {
  if (map[tag]) return map[tag];
  if (KNOWN_KEYS.has(tag)) return tag;
  return suggestPlaceholder(tag) ?? tag;
}

/* ------------------------------------------------------------------ */
/* Context                                                             */
/* ------------------------------------------------------------------ */

type ContextValue = string | ContextScope[];
type ContextScope = Record<string, ContextValue>;

export function buildTemplateContext(data: OrderEmailData): ContextScope {
  const a = data.address;
  const firstName = data.customerName.split(" ")[0] || "there";
  return {
    order_number: data.orderNumber,
    order_date: formatDate(data.createdAt),
    order_url: `${SITE_URL}/account/orders`,
    view_order_button_html: button(`${SITE_URL}/account/orders`, "View your order"),
    shop_url: SITE_URL,
    admin_url: `${SITE_URL}/admin`,

    customer_name: data.customerName,
    customer_first_name: firstName,
    customer_email: data.customerEmail,
    customer_phone: data.customerPhone ?? "",

    subtotal: money(data.subtotal),
    discount: data.discountAmount > 0 ? money(data.discountAmount) : "",
    coupon_code: data.couponCode ?? "",
    shipping: data.shippingCost > 0 ? money(data.shippingCost) : "Free",
    total: money(data.total),
    payment_id: data.paymentId ?? "",

    items: data.items.map((item) => ({
      item_name: item.name,
      item_size: item.size ?? "",
      item_color: item.color ?? "",
      item_variant: [item.size && `Size ${item.size}`, item.color].filter(Boolean).join(" · "),
      item_quantity: String(item.quantity),
      item_price: money(item.unitPrice),
      item_total: money(item.unitPrice * item.quantity),
    })),
    item_names: data.items
      .map((item) => (item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name))
      .join(", "),
    item_count: String(data.items.reduce((sum, item) => sum + item.quantity, 0)),
    items_table_html: itemsTable(data),

    address_name: a?.fullName ?? "",
    address_line1: a?.line1 ?? "",
    address_line2: a?.line2 ?? "",
    address_city: a?.city ?? "",
    address_state: a?.state ?? "",
    address_postal_code: a?.postalCode ?? "",
    address_country: a?.country ?? "",
    address_phone: a?.phone ?? "",
    address_html: addressBlock(data),

    tracking_number: data.trackingNumber ?? "",
    tracking_url: data.trackingUrl ?? "",
    track_order_button_html: data.trackingUrl ? button(data.trackingUrl, "Track your shipment") : "",
    estimated_delivery: formatDate(data.estimatedDelivery),
  };
}

/* ------------------------------------------------------------------ */
/* Parsing and rendering                                               */
/* ------------------------------------------------------------------ */

type TemplateNode =
  | { type: "text"; value: string }
  | { type: "var"; key: string }
  | { type: "section"; key: string; inverted: boolean; children: TemplateNode[] };

const TAG = /\{\{\{?\s*([#^/]?)\s*([A-Za-z0-9_.-]+)\s*\}?\}\}/g;

interface ParseResult {
  nodes: TemplateNode[];
  /** Every distinct tag name used, in order of first appearance. */
  tags: string[];
  errors: string[];
}

export function parseTemplate(source: string): ParseResult {
  const root: TemplateNode[] = [];
  const stack: { key: string; children: TemplateNode[] }[] = [{ key: "", children: root }];
  const tags: string[] = [];
  const errors: string[] = [];
  let last = 0;

  for (const match of source.matchAll(TAG)) {
    const [whole, sigil, key] = match;
    const current = stack[stack.length - 1].children;
    if (match.index! > last) current.push({ type: "text", value: source.slice(last, match.index) });
    last = match.index! + whole.length;

    if (!tags.includes(key)) tags.push(key);

    if (sigil === "#" || sigil === "^") {
      const node: TemplateNode = { type: "section", key, inverted: sigil === "^", children: [] };
      current.push(node);
      stack.push({ key, children: node.children });
    } else if (sigil === "/") {
      if (stack.length > 1 && stack[stack.length - 1].key === key) {
        stack.pop();
      } else {
        errors.push(`{{/${key}}} has no matching {{#${key}}} before it. Add {{#${key}}} where that part starts, or delete {{/${key}}}.`);
      }
    } else {
      current.push({ type: "var", key });
    }
  }

  if (last < source.length) stack[stack.length - 1].children.push({ type: "text", value: source.slice(last) });
  for (const open of stack.slice(1)) errors.push(`{{#${open.key}}} is never closed. Add {{/${open.key}}} where that part ends.`);

  return { nodes: root, tags, errors };
}

/**
 * How text between and inside tags is treated:
 *   html     template text is trusted markup; values are escaped
 *   text     template text is escaped too; blocks become placeholders that
 *            `layoutText` swaps back in once paragraphs are laid out
 *   subject  nothing is escaped — a subject is a plain-text header
 */
type RenderMode = "html" | "text" | "subject";

/** Stand-in for a block inside rendered text; no keyboard can type U+0000. */
// eslint-disable-next-line no-control-regex -- the control character is the point
const BLOCK_MARK = /\u0000(\d+)\u0000/g;

function renderNodes(
  nodes: TemplateNode[],
  scopes: ContextScope[],
  map: Record<string, string>,
  mode: RenderMode,
  blocks: string[]
): string {
  const lookup = (tag: string): ContextValue | undefined => {
    const key = resolveKey(tag, map);
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (key in scopes[i]) return scopes[i][key];
    }
    return undefined;
  };

  let out = "";
  for (const node of nodes) {
    if (node.type === "text") {
      out += mode === "text" ? esc(node.value) : node.value;
    } else if (node.type === "var") {
      const value = lookup(node.key);
      if (typeof value !== "string") continue;
      const isBlock = resolveKey(node.key, map).endsWith("_html");
      if (mode === "subject") {
        if (!isBlock) out += value;
      } else if (!isBlock) {
        out += esc(value);
      } else if (mode === "html") {
        out += value;
      } else if (value) {
        out += `\u0000${blocks.push(value) - 1}\u0000`;
      }
    } else {
      const value = lookup(node.key);
      const truthy = Array.isArray(value) ? value.length > 0 : Boolean(value);
      if (node.inverted) {
        if (!truthy) out += renderNodes(node.children, scopes, map, mode, blocks);
      } else if (Array.isArray(value)) {
        for (const scope of value) out += renderNodes(node.children, [...scopes, scope], map, mode, blocks);
      } else if (truthy) {
        out += renderNodes(node.children, scopes, map, mode, blocks);
      }
    }
  }
  return out;
}

/**
 * **bold**, [label](https://…) and bare links, on text that is already escaped
 * — so the only markup in the result is what these rules add.
 */
function formatInline(escaped: string): string {
  return escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/g,
      (_m, label: string | undefined, href: string | undefined, bare: string | undefined) => {
        if (label && href) return `<a href="${href}" style="color:#a6101b;">${label}</a>`;
        // Sentence punctuation after a bare link is not part of it.
        const url = bare!.replace(/[.,;:!?)]+$/, "");
        return `<a href="${url}" style="color:#a6101b;">${url}</a>${bare!.slice(url.length)}`;
      }
    )
    .replace(/\n/g, "<br>\n");
}

/** Lay rendered text out as paragraphs, with blocks on their own rows. */
function layoutText(rendered: string, blocks: string[]): { content: string; preheader: string } {
  const paragraphs = rendered.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/);
  const html: string[] = [];
  let preheader = "";

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.replace(/^[ \t\n]+|[ \t\n]+$/g, "");
    if (!trimmed) continue;

    // A paragraph that is only blocks: insert them bare. A block inside a
    // sentence still renders, just between the words around it.
    if (trimmed.replace(BLOCK_MARK, "").trim() === "") {
      html.push(trimmed.replace(BLOCK_MARK, (_m, i) => blocks[Number(i)]));
      continue;
    }

    if (!preheader) preheader = trimmed.replace(BLOCK_MARK, "").replace(/\s+/g, " ");
    html.push(
      `<p style="margin:0 0 14px;">${formatInline(trimmed).replace(BLOCK_MARK, (_m, i) => blocks[Number(i)])}</p>`
    );
  }

  // The preheader went through esc() already; layout() escapes it again.
  const plainPreheader = preheader
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return { content: html.join("\n"), preheader: plainPreheader.slice(0, 140) };
}

/** Plain-text alternative, derived from the rendered HTML. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(head|style|script|title)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<span[^>]*display:\s*none[^>]*>[\s\S]*?<\/span>/gi, "")
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, "").trim();
      return text && text !== href ? `${text} (${href})` : href;
    })
    .replace(/<br\s*\/?>\n?/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|tr|li|table)>/gi, "\n")
    .replace(/<\/td>/gi, "  ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type TemplateFormat = "text" | "html";

export interface TemplateSource {
  subject: string;
  html: string;
  format?: TemplateFormat | null;
  placeholder_map?: Record<string, string> | null;
}

export interface TemplateCheck {
  /** Tags that match no store field and have no mapping — they render empty. */
  unknown: { tag: string }[];
  /** Tags resolved through a known alias, e.g. {{order_id}} → order_number. */
  matched: { tag: string; field: string }[];
  errors: string[];
}

/** What is wrong with a template, without rendering it. */
export function checkTemplate(template: TemplateSource): TemplateCheck {
  const map = template.placeholder_map ?? {};
  const subject = parseTemplate(template.subject);
  const html = parseTemplate(template.html);

  const unknown: TemplateCheck["unknown"] = [];
  const matched: TemplateCheck["matched"] = [];
  for (const tag of [...new Set([...subject.tags, ...html.tags])]) {
    if (KNOWN_KEYS.has(tag) || map[tag]) continue;
    const field = suggestPlaceholder(tag);
    if (field) matched.push({ tag, field });
    else unknown.push({ tag });
  }

  return {
    unknown,
    matched,
    errors: [
      ...subject.errors.map((e) => `Subject: ${e}`),
      ...html.errors,
      ...Object.values(map)
        .filter((target) => !KNOWN_KEYS.has(target))
        .map((target) => `Mapping points at "${target}", which is not a store field.`),
    ],
  };
}

/**
 * Drop lines from a text template whose details are all empty for this order,
 * e.g. "Tracking ID: {{tracking_id}}" before a tracking number is set.
 *
 * This is what lets the store team write plain lines instead of wrapping each
 * optional one in {{#…}} … {{/…}}. Only lines made of plain placeholders are
 * considered, and only when every placeholder on them resolves to an order
 * field that is empty — so a line using a per-item field (which only has a
 * value inside {{#items}}) or a block of its own is never touched, and the
 * wrappers keep working exactly as before.
 */
function dropEmptyLines(source: string, context: ContextScope, map: Record<string, string>): string {
  return source
    .split("\n")
    .filter((line) => {
      const tags = [...line.matchAll(TAG)];
      if (tags.length === 0 || tags.some(([, sigil]) => sigil)) return true;
      return !tags.every(([, , tag]) => context[resolveKey(tag, map)] === "");
    })
    .join("\n");
}

export function renderCustomTemplate(template: TemplateSource, data: OrderEmailData): RenderedEmail {
  const context = [buildTemplateContext(data)];
  const map = template.placeholder_map ?? {};
  const subject = renderNodes(parseTemplate(template.subject).nodes, context, map, "subject", [])
    .replace(/\s+/g, " ")
    .trim();

  let html: string;
  if (template.format === "html") {
    html = renderNodes(parseTemplate(template.html).nodes, context, map, "html", []);
  } else {
    const blocks: string[] = [];
    const source = dropEmptyLines(template.html, context[0], map);
    const rendered = renderNodes(parseTemplate(source).nodes, context, map, "text", blocks);
    const { content, preheader } = layoutText(rendered, blocks);
    html = layout(preheader || subject, content);
  }

  return { subject, html, text: htmlToText(html) };
}

/* ------------------------------------------------------------------ */
/* Choosing what to send                                               */
/* ------------------------------------------------------------------ */

export interface StoredTemplate extends TemplateSource {
  kind: OrderEmailKind;
  enabled: boolean;
  updated_at: string;
}

/**
 * The email to send for `kind`: the admin's template when one is saved and
 * enabled, otherwise the built-in design.
 *
 * Any problem loading or rendering the custom template falls back to the
 * built-in one rather than skipping the email — a customer is better served by
 * a plain confirmation than by none.
 */
export async function renderOrderEmail(
  supabase: SupabaseClient,
  kind: OrderEmailKind,
  data: OrderEmailData
): Promise<RenderedEmail> {
  try {
    const { data: row, error } = await supabase
      .from("email_templates")
      .select("subject, html, format, placeholder_map, enabled")
      .eq("kind", kind)
      .maybeSingle();

    if (error) {
      console.error(`[mail] could not load ${kind} template — using built-in`, error);
    } else if (row?.enabled && row.html.trim()) {
      const rendered = renderCustomTemplate(row, data);
      if (rendered.subject && rendered.html.trim()) return rendered;
      console.warn(`[mail] ${kind} template rendered empty — using built-in`);
    }
  } catch (error) {
    console.error(`[mail] ${kind} template failed — using built-in`, error);
  }
  return BUILT_IN_TEMPLATES[kind](data);
}
