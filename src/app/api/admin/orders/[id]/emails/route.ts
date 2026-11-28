import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/auth";
import { apiError, readJson } from "@/lib/server/http";
import { normalizeTrackingUrl } from "@/lib/tracking";
import { STATUS_EMAIL_KINDS } from "@/lib/order-email-rules";
import { getMailConfig } from "@/lib/server/mail/zeptomail";
import { loadOrderEmailData } from "@/lib/server/mail/order-emails";
import { renderOrderEmail } from "@/lib/server/mail/custom-templates";

export const dynamic = "force-dynamic";

const isUUID = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function denied(status: 401 | 403) {
  return apiError(
    status === 401 ? "Authentication required." : "Administrator access required.",
    status
  );
}

/**
 * What the order editor's save modal needs before it asks the admin to
 * confirm: which emails this order has already had, and whether sending works.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return denied(auth.status);

  const { id } = await params;
  if (!isUUID(id)) return apiError("Invalid order id.", 400);

  try {
    const supabase = createAdminSupabaseClient();
    const { data, error } = await supabase
      .from("order_emails")
      .select("kind, recipient, sent_at")
      .eq("order_id", id);

    if (error) {
      return apiError("Could not load this order's emails.", 500, {
        scope: "admin.orders.emails.GET",
        cause: error,
      });
    }

    return NextResponse.json({
      sent: data ?? [],
      mailConfigured: Boolean(getMailConfig()),
    });
  } catch (error) {
    return apiError("Could not load this order's emails.", 500, {
      scope: "admin.orders.emails.GET",
      cause: error,
    });
  }
}

/**
 * Render one email exactly as it would go to this order's customer, with the
 * editor's unsaved tracking details filled in — so the admin sees the real
 * email before confirming the save.
 */
const previewSchema = z.object({
  kind: z.enum(STATUS_EMAIL_KINDS),
  tracking_number: z.string().trim().max(120).nullable().optional(),
  tracking_url: z.string().trim().max(2048).nullable().optional(),
  estimated_delivery: z.string().trim().max(60).nullable().optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return denied(auth.status);

  const { id } = await params;
  if (!isUUID(id)) return apiError("Invalid order id.", 400);

  const body = previewSchema.safeParse(await readJson(request));
  if (!body.success) return apiError(body.error.issues[0]?.message ?? "Invalid preview.", 400);

  try {
    const supabase = createAdminSupabaseClient();
    const data = await loadOrderEmailData(supabase, id);
    if (!data) return apiError("Order not found.", 404);

    const { kind, tracking_number, tracking_url, estimated_delivery } = body.data;
    if (tracking_number !== undefined) data.trackingNumber = tracking_number || null;
    if (tracking_url !== undefined) data.trackingUrl = normalizeTrackingUrl(tracking_url);
    if (estimated_delivery !== undefined) {
      const date = estimated_delivery ? new Date(estimated_delivery) : null;
      data.estimatedDelivery = date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
    }

    const rendered = await renderOrderEmail(supabase, kind, data);
    return NextResponse.json({
      subject: rendered.subject,
      html: rendered.html,
      to: data.customerEmail || null,
    });
  } catch (error) {
    return apiError("Could not preview the email.", 500, {
      scope: "admin.orders.emails.POST",
      cause: error,
    });
  }
}
