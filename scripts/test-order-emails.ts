/**
 * Preview and test-send the order emails with sample data.
 *
 *   npx tsx scripts/test-order-emails.ts                     # write HTML previews only
 *   npx tsx scripts/test-order-emails.ts --to you@example.com
 *   npx tsx scripts/test-order-emails.ts --to you@example.com --only order_shipped
 *
 * Renders the built-in designs only; custom templates are previewed and
 * test-sent from the admin console (Email templates tab).
 *
 * Previews land in .email-previews/ (one .html per template) so a design can
 * be checked in a browser before anything is sent. Sending goes through the
 * real ZeptoMail sender with the .env configuration, but skips the
 * order_emails de-duplication table — nothing is written to Supabase.
 */
import dotenv from "dotenv";
dotenv.config();

import { mkdirSync, writeFileSync } from "fs";
import path from "path";

async function main() {
  // Imported after dotenv so SITE_URL and the mail config see .env.
  const templates = await import("../src/lib/server/mail/templates");
  const { sendMail, getMailConfig } = await import("../src/lib/server/mail/zeptomail");
  const { sampleOrder } = await import("../src/lib/server/mail/sample-order");

  const args = process.argv.slice(2);
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] ?? null : null);
  const to = flag("--to");
  const only = flag("--only");

  const sample = await sampleOrder(to || undefined);

  const all = {
    order_confirmed: templates.orderConfirmedEmail,
    store_new_order: templates.storeNewOrderEmail,
    order_shipped: templates.orderShippedEmail,
    order_delivered: templates.orderDeliveredEmail,
    order_cancelled: templates.orderCancelledEmail,
    order_refunded: templates.orderRefundedEmail,
  };

  const selected = Object.entries(all).filter(([kind]) => !only || kind === only);
  if (selected.length === 0) {
    console.error(`Unknown template "${only}". Choose from: ${Object.keys(all).join(", ")}`);
    process.exit(1);
  }

  const outDir = path.join(process.cwd(), ".email-previews");
  mkdirSync(outDir, { recursive: true });

  if (to && !getMailConfig()) {
    console.error("ZEPTOMAIL_TOKEN / MAIL_FROM_ADDRESS are not set in .env — cannot send.");
    process.exit(1);
  }

  let failed = 0;
  for (const [kind, render] of selected) {
    const email = render(sample);
    writeFileSync(path.join(outDir, `${kind}.html`), email.html);

    if (!to) {
      console.log(`preview  ${kind}  →  .email-previews/${kind}.html`);
      continue;
    }

    const result = await sendMail({
      to: [{ address: to, name: sample.customerName }],
      subject: `[TEST] ${email.subject}`,
      html: email.html,
      text: email.text,
    });
    if (result.ok) {
      console.log(`sent     ${kind}  (request ${result.requestId ?? "?"})`);
    } else {
      failed++;
      console.log(`FAILED   ${kind}  ${result.reason}`);
    }
  }

  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
