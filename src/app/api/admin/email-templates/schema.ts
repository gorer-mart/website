import { z } from "zod";
import { EMAIL_KIND_IDS } from "@/lib/server/mail/custom-templates";

/** Gmail clips messages over ~102 KB; far beyond that is a pasted mistake. */
export const TEMPLATE_HTML_MAX = 500_000;

export const kindSchema = z.enum(EMAIL_KIND_IDS);

export const templateBodySchema = z.object({
  subject: z.string().trim().min(1, "A subject is required.").max(300),
  html: z.string().max(TEMPLATE_HTML_MAX, "The template is too large."),
  format: z.enum(["text", "html"]).default("text"),
  placeholder_map: z
    .record(
      z.string().max(100),
      z.string().max(100)
    )
    .default({}),
});
