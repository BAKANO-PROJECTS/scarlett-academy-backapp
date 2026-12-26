import axios from "axios";
import crypto from "crypto";

const META_API_VERSION = "v24.0";
const META_GRAPH_URL = "https://graph.facebook.com";

function getPixelId(): string {
  return process.env.META_PIXEL_ID || "";
}

function getAccessToken(): string {
  return process.env.META_PIXEL_TOKEN || "";
}

function hashSha256(value: string): string {
  return crypto.createHash("sha256").update(value.toLowerCase().trim()).digest("hex");
}

function eventTime(): number {
  return Math.floor(Date.now() / 1000);
}

export async function sendEvents(events: object[]): Promise<void> {
  if (process.env.VERCEL_ENV !== "production" || !events.length) return;
  const pixelId = getPixelId();
  const accessToken = getAccessToken();

  if (!pixelId || !accessToken) {
    console.warn("[MetaPixel] META_PIXEL_ID or META_PIXEL_TOKEN not configured — skipping.");
    return;
  }

  const url = `${META_GRAPH_URL}/${META_API_VERSION}/${pixelId}/events`;

  try {
    const response = await axios.post(
      url,
      { data: events },
      { headers: { Authorization: `Bearer ${accessToken}` }, timeout: 3000 },
    );
    if (response.data?.events_received !== events.length) {
      console.warn("[MetaPixel] Meta no confirmó el lote completo");
      return;
    }
    const names = events.map(e => (e as { event_name: string }).event_name).join(",");
    console.log("[MetaPixel] Aceptados", names);
  } catch (err: any) {
    console.error("[MetaPixel] Error sending event:", err?.response?.data?.error?.code ?? err?.code);
  }
}

export async function sendMilestone(name: "CompleteRegistration" | "StartTrial", id: string, email: string, path: string) {
  await sendEvents([{
    event_name: name,
    event_id: name + "_" + hashSha256(id),
    event_time: eventTime(),
    action_source: "website",
    event_source_url: "https://scarlettcordova.com" + path,
    user_data: { em: [hashSha256(email)] },
  }]);
}

// ─── Purchase ────────────────────────────────────────────────────────────────

export async function sendPurchaseEvent(data: {
  attribution?: ReturnType<typeof import("./academyMeta.service").purchaseContext>;
  email: string;
  value: number;
  currency?: string;
  eventSourceUrl?: string;
  clientIp?: string;
  userAgent?: string;
  eventId: string;
  contentName?: string;
  planId?: string;
}): Promise<void> {
  const event = {
    event_name: "Purchase",
    event_time: eventTime(),
    event_id: hashSha256(data.eventId),
    action_source: "website",
    event_source_url: data.eventSourceUrl || process.env.FRONTEND_URL || "",
    user_data: {
      ...data.attribution,
      em: [hashSha256(data.email)],
      ...(data.clientIp ? { client_ip_address: data.clientIp } : {}),
      ...(data.userAgent ? { client_user_agent: data.userAgent } : {}),
    },
    custom_data: {
      currency: data.currency || "USD",
      value: data.value,
      ...(data.planId ? { content_ids: [data.planId] } : {}),
      content_name: data.contentName || "Quema Grasa, Construye Musculo",
      content_type: "product",
    },
  };

  await sendEvents([event]);
}

// ─── ViewContent ─────────────────────────────────────────────────────────────

export async function sendViewContentEvent(data: {
  eventSourceUrl?: string;
  clientIp?: string;
  userAgent?: string;
  email?: string;
}): Promise<void> {
  const event: Record<string, unknown> = {
    event_name: "ViewContent",
    event_time: eventTime(),
    action_source: "website",
    event_source_url: data.eventSourceUrl || process.env.FRONTEND_URL || "",
    user_data: {
      ...(data.email ? { em: [hashSha256(data.email)] } : {}),
      ...(data.clientIp ? { client_ip_address: data.clientIp } : {}),
      ...(data.userAgent ? { client_user_agent: data.userAgent } : {}),
    },
    custom_data: {
      content_name: "Quema Grasa, Construye Musculo",
      content_type: "product",
    },
  };

  await sendEvents([event]);
}

// ─── AddToCart ───────────────────────────────────────────────────────────────

export async function sendAddToCartEvent(data: {
  value?: number;
  currency?: string;
  eventSourceUrl?: string;
  clientIp?: string;
  userAgent?: string;
  email?: string;
}): Promise<void> {
  const event: Record<string, unknown> = {
    event_name: "AddToCart",
    event_time: eventTime(),
    action_source: "website",
    event_source_url: data.eventSourceUrl || process.env.FRONTEND_URL || "",
    user_data: {
      ...(data.email ? { em: [hashSha256(data.email)] } : {}),
      ...(data.clientIp ? { client_ip_address: data.clientIp } : {}),
      ...(data.userAgent ? { client_user_agent: data.userAgent } : {}),
    },
    custom_data: {
      content_name: "Quema Grasa, Construye Musculo",
      content_type: "product",
      ...(data.value !== undefined ? { value: data.value, currency: data.currency || "USD" } : {}),
    },
  };

  await sendEvents([event]);
}
