import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/auth";
import { apiError } from "@/lib/server/http";
import { EMAIL_KINDS, PLACEHOLDERS } from "@/lib/server/mail/custom-templates";
import { getMailConfig } from "@/lib/server/mail/zeptomail";
import { isEmailActive } from "@/lib/order-email-rules";

export const dynamic = "force-dynamic";

/**
 * Everything the Email templates tab needs in one call: the email kinds, any
 * saved template for each, the placeholder catalogue, and whether sending is
 * configured at all.
 */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) {
    return apiError(
      auth.status === 401 ? "Authentication required." : "Administrator access required.",
      auth.status
    );
  }

  try {
    const supabase = createAdminSupabaseClient();
    const { data: rows, error } = await supabase
      .from("email_templates")
      .select("kind, subject, html, format, placeholder_map, enabled, updated_at");

    if (error) {
      // Migration 021 has not been run yet. PostgREST reports a missing table
      // as PGRST205 (not in its schema cache); 42P01 is Postgres's own code.
      if (error.code === "PGRST205" || error.code === "42P01") {
        return apiError(
          "The email_templates table does not exist yet. Run supabase/migrations/021_email_templates.sql.",
          503
        );
      }
      // 42703 = undefined_column: the table exists but 022 has not been run.
      if (error.code === "42703") {
        return apiError(
          "The email_templates table is missing a column. Run supabase/migrations/022_email_template_format.sql.",
          503
        );
      }
      return apiError("Could not load email templates.", 500, {
        scope: "admin.email-templates.GET",
        cause: error,
      });
    }

    const config = getMailConfig();

    return NextResponse.json({
      // Switched-off emails are not shown: nothing to edit for an email that never goes out.
      kinds: EMAIL_KINDS.filter((k) => isEmailActive(k.kind)).map((k) => ({
        ...k,
        template: rows?.find((r) => r.kind === k.kind) ?? null,
      })),
      placeholders: PLACEHOLDERS,
      mail: {
        configured: Boolean(config),
        from: config?.from.address ?? null,
        storeAlert: config?.storeAlertAddress ?? null,
      },
      adminEmail: auth.user.email ?? null,
    });
  } catch (error) {
    return apiError("Could not load email templates.", 500, {
      scope: "admin.email-templates.GET",
      cause: error,
    });
  }
}
