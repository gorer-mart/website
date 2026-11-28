import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/auth";
import { apiError, readJson } from "@/lib/server/http";
import { checkTemplate } from "@/lib/server/mail/custom-templates";
import { kindSchema, templateBodySchema } from "../schema";

export const dynamic = "force-dynamic";

const saveSchema = templateBodySchema.extend({ enabled: z.boolean() });

function denied(status: 401 | 403) {
  return apiError(
    status === 401 ? "Authentication required." : "Administrator access required.",
    status
  );
}

/**
 * Save the template for one email kind.
 *
 * A template with broken blocks ({{#items}} never closed) is refused outright,
 * since it would render with half the email missing. Unknown placeholders are
 * allowed — they render empty, and the editor already warns about them — but
 * only while the template is switched off, so nothing goes to customers with
 * gaps in it by accident.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ kind: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return denied(auth.status);

  const kind = kindSchema.safeParse((await params).kind);
  if (!kind.success) return apiError("Unknown email type.", 404);

  const body = saveSchema.safeParse(await readJson(request));
  if (!body.success) {
    return apiError(body.error.issues[0]?.message ?? "Invalid template.", 400);
  }

  const { subject, html, format, placeholder_map, enabled } = body.data;
  if (enabled && !html.trim()) return apiError("The message is empty.", 400);

  const check = checkTemplate({ subject, html, placeholder_map });
  if (check.errors.length > 0) return apiError(check.errors[0], 400);
  if (enabled && check.unknown.length > 0) {
    return apiError(
      `Map or remove {{${check.unknown[0].tag}}} before turning this template on — it would show up blank.`,
      400
    );
  }

  try {
    const supabase = createAdminSupabaseClient();
    const { data, error } = await supabase
      .from("email_templates")
      .upsert({
        kind: kind.data,
        subject,
        html,
        format,
        placeholder_map,
        enabled,
        updated_at: new Date().toISOString(),
        updated_by: auth.user.id,
      })
      .select("kind, subject, html, format, placeholder_map, enabled, updated_at")
      .single();

    if (error) {
      return apiError("Could not save the template.", 500, {
        scope: "admin.email-templates.PUT",
        cause: error,
      });
    }

    return NextResponse.json({ success: true, template: data });
  } catch (error) {
    return apiError("Could not save the template.", 500, {
      scope: "admin.email-templates.PUT",
      cause: error,
    });
  }
}

/** Remove the saved template, so this email goes back to the built-in design. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ kind: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return denied(auth.status);

  const kind = kindSchema.safeParse((await params).kind);
  if (!kind.success) return apiError("Unknown email type.", 404);

  try {
    const supabase = createAdminSupabaseClient();
    const { error } = await supabase.from("email_templates").delete().eq("kind", kind.data);
    if (error) {
      return apiError("Could not reset the template.", 500, {
        scope: "admin.email-templates.DELETE",
        cause: error,
      });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiError("Could not reset the template.", 500, {
      scope: "admin.email-templates.DELETE",
      cause: error,
    });
  }
}
