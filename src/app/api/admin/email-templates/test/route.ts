import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { apiError, readJson } from "@/lib/server/http";
import { BUILT_IN_TEMPLATES, renderCustomTemplate } from "@/lib/server/mail/custom-templates";
import { sampleOrder } from "@/lib/server/mail/sample-order";
import { getMailConfig, sendMail } from "@/lib/server/mail/zeptomail";
import { kindSchema, templateBodySchema } from "../schema";

export const dynamic = "force-dynamic";

/**
 * Send the template being edited — saved or not — to one inbox, filled with
 * the sample order. Nothing is recorded in `order_emails`, so a test never
 * stops a real order's email from going out.
 */
const testSchema = z.object({
  kind: kindSchema,
  to: z.string().trim().email("Enter a valid email address."),
  template: templateBodySchema.nullable().default(null),
});

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) {
    return apiError(
      auth.status === 401 ? "Authentication required." : "Administrator access required.",
      auth.status
    );
  }

  const body = testSchema.safeParse(await readJson(request));
  if (!body.success) return apiError(body.error.issues[0]?.message ?? "Invalid request.", 400);

  if (!getMailConfig()) {
    return apiError("Email is not configured: set ZEPTOMAIL_TOKEN and MAIL_FROM_ADDRESS.", 503);
  }

  const { kind, to, template } = body.data;
  const data = await sampleOrder(to);
  const email = template ? renderCustomTemplate(template, data) : BUILT_IN_TEMPLATES[kind](data);

  const result = await sendMail({
    to: [{ address: to }],
    subject: `[TEST] ${email.subject}`,
    html: email.html,
    text: email.text,
  });

  if (!result.ok) {
    // ZeptoMail's reason (unverified domain, bad token) is what the admin needs
    // to fix the setup, and contains nothing secret.
    return apiError(`ZeptoMail did not accept the email: ${result.reason}`, 502);
  }

  return NextResponse.json({ success: true });
}
