import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { waitUntil } from "@vercel/functions";
import type { Request } from "express";
import { COACHING_PLANS, type CoachingPlanId } from "../config/coaching";
import { PresaleReminder, reminderId } from "../models/PresaleReminder";
import { RoutineLead } from "../models/RoutineLead";
import { User } from "../models/User";
import { listPlans } from "./coaching/pricing";
import { sendEvents } from "./metaPixel.service";

const site = "https://scarlettcordova.com";
const pages: Record<string, string> = {
  "/": "Planes de entrenamiento online",
  "/preventa": "Planes de entrenamiento online",
  "/rutina": "Planes de entrenamiento online",
  "/inicio": "Scarlett Córdova — Home",
  "/asesorias": "Asesorías online",
  "/media-kit": "",
};
type Signal = {
  id: string;
  path: string;
  action: "visit" | "checkoutPage" | "select";
  plan?: CoachingPlanId;
};

export function validSignal(body: unknown): body is Signal {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const { id, path, action, plan } = body as Record<string, unknown>;
  if (Object.keys(body).some(k => !["id", "path", "action", "plan", "fbp", "fbc"].includes(k))) return false;
  if (typeof id !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ||
      typeof path !== "string" || !Object.hasOwn(pages, path)) return false;
  if (action === "select") return ["/", "/preventa", "/asesorias", "/rutina"].includes(path) &&
    typeof plan === "string" && Object.hasOwn(COACHING_PLANS, plan);
  return plan === undefined && (action === "visit" || (action === "checkoutPage" && path === "/asesorias"));
}

// Nunca reenviar la URL del navegador, el cuestionario, la tarjeta ni el cuerpo de la petición.
export function purchaseContext(req: Request) {
  const ip = req.get("x-vercel-forwarded-for")?.split(",")[0].trim() ||
    req.get("x-real-ip") || req.ip;
  const { fbp, fbc } = req.body ?? {};
  return {
    client_user_agent: req.get("user-agent")?.slice(0, 512),
    ...(ip && isIP(ip) ? { client_ip_address: ip } : {}),
    ...(typeof fbp === "string" && /^fb\.\d\.\d{13}\.\d{1,24}$/.test(fbp) ? { fbp } : {}),
    ...(typeof fbc === "string" && /^fb\.\d\.\d{13}\.[a-zA-Z0-9_-]{1,400}$/.test(fbc) ? { fbc } : {}),
  };
}

export type PurchaseContext = ReturnType<typeof purchaseContext> | false;

function context(req: Request, path: string) {
  return {
    event_time: Math.floor(Date.now() / 1000),
    action_source: "website",
    event_source_url: site + path,
    user_data: purchaseContext(req),
  };
}

// La medición nunca debe interrumpir el acceso, una solicitud ni el pago.
function background(job: () => Promise<void>) {
  const failed = () => console.warn("[MetaPixel] Medición no disponible");
  try { waitUntil(job().catch(failed)); } catch { failed(); }
}

function product(plan: CoachingPlanId, value: number) {
  return { content_type: "product", content_ids: [plan], value, currency: "USD" };
}

export function recordSignal(req: Request, signal: Signal) {
  const base = context(req, signal.path);
  const build = (event_name: string, custom_data?: object) => ({
    ...base, event_name, event_id: event_name + "_" + signal.id, custom_data,
  });
  background(async () => {
    if (signal.action === "select") {
      const plan = (await listPlans()).plans.find(p => p.id === signal.plan && p.available);
      if (plan) await sendEvents([build("AddToCart", product(plan.id, plan.price))]);
      return;
    }
    const events = [build("PageView")];
    const name = pages[signal.path];
    if (signal.action === "visit" && name) events.push(build("ViewContent", { content_name: name }));
    await sendEvents(events);
  });
}

// Lead solo desde escrituras confirmadas. No se revela al navegador si el correo ya existía.
export function routineLead(req: Request, email: string, newReminder: boolean) {
  const base = context(req, "/rutina");
  const visitId = req.body?.visitId;
  const id = typeof visitId === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(visitId)
    ? visitId : randomUUID();
  background(async () => {
    if (await User.exists({ email })) return;
    if (!newReminder && await PresaleReminder.exists({ _id: reminderId(email) })) return;
    const previous = await RoutineLead.findOneAndUpdate(
      { email, expiresAt: { $gt: new Date() } }, { $set: { measuredAt: new Date() } },
      { sort: { expiresAt: 1, _id: 1 }, new: false },
    ).lean();
    if (!previous || previous.measuredAt) return;
    await sendEvents([{ ...base, event_name: "Lead", event_id: "Lead_" + id,
      custom_data: { content_name: "Rutina de entrenamiento" } }]);
  });
}

export function reminderLead(req: Request, email: string, source: string) {
  const base = context(req, source === "checkout" ? "/asesorias" : "/");
  background(async () => {
    if (await User.exists({ email })) return;
    if (await RoutineLead.exists({ email, measuredAt: { $ne: null } })) return;
    await sendEvents([{ ...base, event_name: "Lead", event_id: "Lead_" + randomUUID(),
      custom_data: { content_name: "Avisos de preventa" } }]);
  });
}

export function measureCheckout(req: Request, plan: CoachingPlanId, amount: number, newUserEmail?: string) {
  const base = context(req, "/asesorias");
  const event_id = "InitiateCheckout_" + randomUUID();
  background(async () => {
    const events: object[] = [{ ...base, event_name: "InitiateCheckout", event_id, custom_data: product(plan, amount) }];
    if (newUserEmail && !await PresaleReminder.exists({ _id: reminderId(newUserEmail) }) &&
        !await RoutineLead.exists({ email: newUserEmail, measuredAt: { $ne: null } })) {
      events.push({ ...base, event_name: "Lead", event_id: "Lead_" + randomUUID(),
        custom_data: { content_name: "Registro en el pago" } });
    }
    await sendEvents(events);
  });
  return event_id;
}
