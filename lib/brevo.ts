import "server-only";

type BrevoMessage = {
  to: string;
  subject: string;
  htmlContent: string;
  textContent: string;
};

export class BrevoDeliveryError extends Error {
  constructor(
    readonly code: "not_configured" | "rejected" | "unavailable",
    readonly status?: number,
  ) {
    super(code);
    this.name = "BrevoDeliveryError";
  }
}

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character]!;
  });
}

export async function sendBrevoEmail(message: BrevoMessage) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME;
  if (!apiKey || !senderEmail || !senderName) {
    throw new BrevoDeliveryError("not_configured");
  }

  let response: Response;
  try {
    response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: senderName },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.htmlContent,
        textContent: message.textContent,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new BrevoDeliveryError("unavailable");
  }

  if (!response.ok) {
    console.error("Brevo rejected an email delivery", { status: response.status });
    throw new BrevoDeliveryError("rejected", response.status);
  }
}

export function getAppBaseUrl(requestUrl: string) {
  const configuredUrl =
    process.env.DEVOS_APP_URL ||
    process.env.DEVHUB_APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL;
  const url = new URL(configuredUrl || requestUrl);
  if (
    !configuredUrl &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  ) {
    throw new Error("DEVOS_APP_URL is required for secure invitation links.");
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
  ) {
    throw new Error("The DevOS application URL must use HTTPS.");
  }
  return url.origin;
}
