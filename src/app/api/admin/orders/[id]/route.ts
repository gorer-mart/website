import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/auth";
import { apiError, readJson } from "@/lib/server/http";
import { TRACKING_URL_MAX_LENGTH, normalizeTrackingUrl } from "@/lib/tracking";
import {
  notifyOrderStatusChange,
  sendOrderEmail,
  type SendOutcome,
} from "@/lib/server/mail/order-emails";
import { STATUS_EMAIL_KINDS } from "@/lib/order-email-rules";
import { z } from "zod";

// Statuses must match the payment_status / order_status enums in the database.
const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
] as const;
const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"] as const;

const updateSchema = z.object({
  order_status: z.enum(ORDER_STATUSES).optional(),
  payment_status: z.enum(PAYMENT_STATUSES).optional(),
  tracking_number: z.string().trim().max(120).nullable().optional(),
  tracking_url: z
    .string()
    .trim()
    .max(TRACKING_URL_MAX_LENGTH, "That tracking link is too long.")
    .nullable()
    .optional(),
  estimated_delivery: z.string().trim().max(60).nullable().optional(),
  /**
   * The customer emails the admin confirmed in the editor's save modal. When
   * present, exactly these are sent (and awaited, so the result can be shown);
   * when absent, whatever the status transition calls for goes out as usual.
   */
  emails: z
    .array(
      z.object({
        kind: z.enum(STATUS_EMAIL_KINDS),
        /** Send even if this email already went out for the order. */
        resend: z.boolean().default(false),
      })
    )
    .max(STATUS_EMAIL_KINDS.length)
    .optional(),
});

const isUUID = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) {
    return apiError(
      auth.status === 401 ? "Authentication required." : "Administrator access required.",
      auth.status
    );
  }

  try {
    const { id } = await params;

    if (!isUUID(id)) {
      return apiError("Invalid order id.", 400);
    }

    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message ?? "Invalid update payload.", 400);
    }
    const { order_status, payment_status, tracking_number, tracking_url, estimated_delivery, emails } =
      parsed.data;

    const supabase = createAdminSupabaseClient();

    // Build patch body dynamically based on what was provided
    const updateData: any = {};
    if (order_status !== undefined) updateData.order_status = order_status;
    if (payment_status !== undefined) updateData.payment_status = payment_status;
    if (tracking_number !== undefined) updateData.tracking_number = tracking_number || null;
    if (tracking_url !== undefined) {
      // Reject rather than silently drop: an admin who pasted a broken link
      // needs to know, otherwise the customer just never sees a button.
      const normalized = normalizeTrackingUrl(tracking_url);
      if (tracking_url && !normalized) {
        return apiError(
          "That tracking link is not a valid web address. Use the full https:// link from the courier.",
          400
        );
      }
      updateData.tracking_url = normalized;
    }
    if (estimated_delivery !== undefined) {
      updateData.estimated_delivery = estimated_delivery
        ? new Date(estimated_delivery).toISOString()
        : null;
    }

    if (Object.keys(updateData).length === 0) {
      return apiError("Nothing to update.", 400);
    }

    updateData.updated_at = new Date().toISOString();

    // The status before this save, so customer emails go out on transitions
    // only — the editor re-submits every field each time it saves.
    const { data: previous } = await supabase
      .from("orders")
      .select("order_status, payment_status")
      .eq("id", id)
      .maybeSingle();

    const { data: updatedOrder, error } = await supabase
      .from("orders")
      .update(updateData)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error(`Error updating order ${id}:`, error);
      return NextResponse.json({ error: "Could not update the order." }, { status: 500 });
    }

    // Sent after the save, so each email reads the order as now stored — the
    // new tracking link, not the old one. A failed send is reported, never
    // turned into a failed save.
    let emailResults: SendOutcome[] | undefined;
    if (emails) {
      emailResults = [];
      for (const { kind, resend } of emails) {
        try {
          emailResults.push(await sendOrderEmail(supabase, id, kind, { resend }));
        } catch (mailError) {
          console.error(`[mail] ${kind} for order ${id} failed`, mailError);
          emailResults.push({ kind, status: "failed", reason: "Unexpected error while sending." });
        }
      }
    } else if (previous) {
      notifyOrderStatusChange(id, previous, updatedOrder);
    }

    return NextResponse.json({
      success: true,
      message: "Order updated successfully",
      order: updatedOrder,
      emails: emailResults,
    });
  } catch (error: any) {
    console.error("PUT order detail API error:", error);
    return NextResponse.json({ error: "Could not update the order." }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) {
    return apiError(
      auth.status === 401 ? "Authentication required." : "Administrator access required.",
      auth.status
    );
  }

  try {
    const { id } = await params;
    if (!isUUID(id)) {
      return apiError("Invalid order id.", 400);
    }

    const supabase = createAdminSupabaseClient();

    // Clean up order items first
    await supabase.from("order_items").delete().eq("order_id", id);

    const { error } = await supabase.from("orders").delete().eq("id", id);
    if (error) {
      console.error(`Error deleting order ${id}:`, error);
      return NextResponse.json({ error: "Could not delete the order." }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: "Order deleted successfully",
    });
  } catch (error: any) {
    console.error("DELETE order API error:", error);
    return NextResponse.json({ error: "Could not delete the order." }, { status: 500 });
  }
}

