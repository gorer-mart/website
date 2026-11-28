import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { apiError, readJson } from "@/lib/server/http";
import {
  BUILT_IN_TEMPLATES,
  checkTemplate,
  renderCustomTemplate,
} from "@/lib/server/mail/custom-templates";
import { sampleOrder } from "@/lib/server/mail/sample-order";
import { kindSchema, templateBodySchema } from "../schema";

export const dynamic = "force-dynamic";

/**
 * Render a template against the sample order, for the editor's live preview.
 *
 * Rendering happens here rather than in the browser so the preview runs the
 * exact code that sends real emails. Without `template` it renders the
 * built-in design, which is what the email sends while no custom one is on.
 */
const previewSchema = z.object({
  kind: kindSchema,
  template: templateBodySchema.extend({ subject: z.string().max(300) }).nullable().default(null),
});

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) {
    return apiError(
      auth.status === 401 ? "Authentication required." : "Administrator access required.",
      auth.status
    );
  }

  const body = previewSchema.safeParse(await readJson(request));
  if (!body.success) return apiError(body.error.issues[0]?.message ?? "Invalid preview.", 400);

  const { kind, template } = body.data;
  const data = await sampleOrder();

  if (!template) {
    return NextResponse.json({ ...BUILT_IN_TEMPLATES[kind](data), check: null });
  }

  return NextResponse.json({
    ...renderCustomTemplate(template, data),
    check: checkTemplate(template),
  });
}
