/**
 * Which customer emails an admin's order change sends.
 *
 * Shared by the server (which sends) and the order editor's confirmation
 * modal (which says what is about to be sent), so the two cannot disagree.
 * No server imports: this runs in the browser too.
 */

/**
 * The emails the store sends right now. Everything else (cancelled, refunded,
 * the new-order alert to the store) is built and ready but switched off: it is
 * neither sent nor shown in the admin. Add a kind here to turn it back on.
 */
export const ACTIVE_EMAIL_KINDS: readonly string[] = [
  'order_confirmed',
  'order_shipped',
  'order_delivered',
];

export const isEmailActive = (kind: string) => ACTIVE_EMAIL_KINDS.includes(kind);

export const STATUS_EMAIL_KINDS = [
  'order_confirmed',
  'order_shipped',
  'order_delivered',
  'order_cancelled',
  'order_refunded',
] as const;
export type StatusEmailKind = (typeof STATUS_EMAIL_KINDS)[number];

export const STATUS_EMAIL_LABELS: Record<StatusEmailKind, string> = {
  order_confirmed: 'Order confirmed',
  order_shipped: 'Order shipped',
  order_delivered: 'Order delivered',
  order_cancelled: 'Order cancelled',
  order_refunded: 'Refund processed',
};

export interface OrderStatusSnapshot {
  order_status: string;
  payment_status: string;
}

/** Payment states where the customer has actually parted with money. */
const MONEY_TAKEN = new Set(['paid', 'refunded']);

/**
 * Emails for a change from `before` to `current`. Only real transitions count:
 * the editor re-submits every field on each save, so "status is shipped" alone
 * would also mean "was already shipped, the admin fixed the tracking number".
 */
export function statusChangeEmails(
  before: OrderStatusSnapshot,
  current: OrderStatusSnapshot
): StatusEmailKind[] {
  const kinds: StatusEmailKind[] = [];
  const became = (status: string) =>
    current.order_status === status && before.order_status !== status;

  // Normally already sent when the customer paid; then it shows as "already
  // sent" and only goes again if the admin asks. Never for an unpaid order.
  if (
    became('confirmed') &&
    (MONEY_TAKEN.has(before.payment_status) || MONEY_TAKEN.has(current.payment_status))
  ) {
    kinds.push('order_confirmed');
  }
  if (became('shipped')) kinds.push('order_shipped');
  if (became('delivered')) kinds.push('order_delivered');
  // An abandoned checkout is also recorded as cancelled; the customer never
  // paid and must not be told an order they never placed was cancelled.
  if (
    became('cancelled') &&
    (MONEY_TAKEN.has(before.payment_status) || MONEY_TAKEN.has(current.payment_status))
  ) {
    kinds.push('order_cancelled');
  }
  if (current.payment_status === 'refunded' && before.payment_status !== 'refunded') {
    kinds.push('order_refunded');
  }
  return kinds.filter(isEmailActive);
}
