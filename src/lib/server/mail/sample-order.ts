import { getProducts } from "@/lib/sanity";
import type { Product } from "@/types/product";
import type { OrderEmailData, OrderEmailItem } from "./templates";

/** Used only if the catalog can't be read at all. */
const FALLBACK_ITEMS: OrderEmailItem[] = [
  { name: "Sample product", size: "M", color: null, quantity: 1, unitPrice: 999 },
];

const SAMPLE_DISCOUNT = 100;

/**
 * Two of the store's own products as order lines — the second with a quantity
 * of 2, so a preview shows how multiples read. Picked in catalog order rather
 * than at random, so the live preview doesn't change on every keystroke.
 */
function itemsFromCatalog(products: Product[]): OrderEmailItem[] {
  const usable = products.filter((p) => p?.name && Number(p.price) > 0).slice(0, 2);
  if (usable.length === 0) return FALLBACK_ITEMS;

  return usable.map((product, index) => {
    const sizes = product.sizes ?? [];
    return {
      name: product.name,
      // A middle size looks like a real pick more than the first or last.
      size: sizes.length ? sizes[Math.floor(sizes.length / 2)] : null,
      color: product.colors?.[0] ?? null,
      quantity: index === 1 ? 2 : 1,
      unitPrice: Number(product.price),
    };
  });
}

/**
 * A realistic order for previews and test sends — the admin template editor
 * and `scripts/test-order-emails.ts`. The items are real products from the
 * catalog; every optional field is filled, so a preview shows each part of a
 * template that real orders can reach.
 */
export async function sampleOrder(customerEmail = "customer@example.com"): Promise<OrderEmailData> {
  let items = FALLBACK_ITEMS;
  try {
    items = itemsFromCatalog(await getProducts());
  } catch (error) {
    console.warn("[mail] sample order could not read the catalog", error);
  }

  const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const discountAmount = Math.min(SAMPLE_DISCOUNT, subtotal);

  return {
    orderId: "00000000-0000-0000-0000-000000000000",
    orderNumber: "GM-TEST-0001",
    createdAt: new Date().toISOString(),
    customerName: "Riya Sen",
    customerEmail,
    customerPhone: "+91 98300 00000",
    items,
    subtotal,
    shippingCost: 0,
    discountAmount,
    couponCode: "WELCOME100",
    total: subtotal - discountAmount,
    paymentId: "pay_TEST1234567890",
    address: {
      fullName: "Riya Sen",
      phone: "+91 98300 00000",
      line1: "12 Lake Road",
      line2: "Flat 3B",
      city: "Kolkata",
      state: "West Bengal",
      postalCode: "700029",
      country: "India",
    },
    trackingNumber: "DLV123456789",
    trackingUrl: "https://www.delhivery.com/track/package/DLV123456789",
    estimatedDelivery: new Date(Date.now() + 4 * 86_400_000).toISOString(),
  };
}
