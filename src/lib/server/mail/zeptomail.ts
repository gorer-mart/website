/**
 * ZeptoMail transactional sender, over its REST API.
 *
 * The HTTP API rather than SMTP: on serverless every send would otherwise open
 * a fresh SMTP connection (handshake, TLS, auth), which is slower and fails
 * more often than a single HTTPS request, and needs no extra dependency.
 *
 * Configuration is optional on purpose. Unlike the Razorpay and Supabase keys,
 * a missing mail token must never stop the shop from taking orders, so these
 * variables are read here instead of in `env.ts`'s required schema, and an
 * unconfigured deployment just logs that the email was skipped.
 */

export interface MailAddress {
  address: string;
  name?: string;
}

export interface MailMessage {
  to: MailAddress[];
  subject: string;
  html: string;
  text?: string;
  /** Overrides the default reply-to. */
  replyTo?: MailAddress;
}

export type SendResult =
  | { ok: true; requestId?: string }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; skipped?: false; reason: string };

export interface MailConfig {
  token: string;
  apiHost: string;
  from: MailAddress;
  replyTo?: MailAddress;
  /** Where store-side alerts (new order) go. */
  storeAlertAddress?: string;
}

/** A send that hangs must not hold a webhook or an admin save open. */
const SEND_TIMEOUT_MS = 10_000;

/**
 * Read the mail configuration, or `null` when mail is not set up.
 *
 * `ZEPTOMAIL_TOKEN` is the "Send Mail token" from ZeptoMail → Mail Agents →
 * SMTP/API. It is accepted with or without the `Zoho-enczapikey ` prefix the
 * dashboard shows, since both get pasted.
 */
export function getMailConfig(): MailConfig | null {
  const rawToken = process.env.ZEPTOMAIL_TOKEN?.trim();
  const fromAddress = process.env.MAIL_FROM_ADDRESS?.trim();
  if (!rawToken || !fromAddress) return null;

  const token = rawToken.startsWith("Zoho-enczapikey")
    ? rawToken
    : `Zoho-enczapikey ${rawToken}`;

  const apiHost = (process.env.ZEPTOMAIL_API_HOST?.trim() || "api.zeptomail.in")
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");

  const replyToAddress = process.env.MAIL_REPLY_TO?.trim();

  return {
    token,
    apiHost,
    from: { address: fromAddress, name: process.env.MAIL_FROM_NAME?.trim() || "Gorer Mart" },
    replyTo: replyToAddress ? { address: replyToAddress, name: "Gorer Mart" } : undefined,
    storeAlertAddress: process.env.STORE_ALERT_EMAIL?.trim() || undefined,
  };
}

let warnedUnconfigured = false;

/** Logged once per instance, not once per email. */
export function warnMailUnconfigured() {
  if (warnedUnconfigured) return;
  warnedUnconfigured = true;
  console.warn(
    "[mail] ZEPTOMAIL_TOKEN / MAIL_FROM_ADDRESS not set — transactional emails are being skipped"
  );
}

export async function sendMail(message: MailMessage): Promise<SendResult> {
  const config = getMailConfig();
  if (!config) {
    warnMailUnconfigured();
    return { ok: false, skipped: true, reason: "mail not configured" };
  }

  const recipients = message.to.filter((r) => r.address);
  if (recipients.length === 0) {
    return { ok: false, skipped: true, reason: "no recipient" };
  }

  const replyTo = message.replyTo ?? config.replyTo;

  const body = {
    from: config.from,
    to: recipients.map((r) => ({ email_address: { address: r.address, name: r.name || undefined } })),
    reply_to: replyTo ? [replyTo] : undefined,
    subject: message.subject,
    htmlbody: message.html,
    textbody: message.text,
  };

  try {
    const response = await fetch(`https://${config.apiHost}/v1.1/email`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: config.token,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    const payload: any = await response.json().catch(() => null);

    if (!response.ok) {
      // ZeptoMail explains rejections in `error.details` — unverified sender
      // domain, bad token, malformed address. Log it whole; it is the only
      // useful clue when mail silently stops arriving.
      const reason = JSON.stringify(payload?.error ?? payload ?? response.statusText);
      console.error(`[mail] ZeptoMail rejected "${message.subject}" (${response.status}): ${reason}`);
      return { ok: false, reason };
    }

    return { ok: true, requestId: payload?.request_id };
  } catch (error) {
    console.error(`[mail] ZeptoMail request failed for "${message.subject}"`, error);
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
