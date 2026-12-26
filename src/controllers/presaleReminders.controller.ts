import { reminderLead } from "../services/academyMeta.service";
import { retryCheckoutNotices } from "../services/coaching/checkoutNotice";
import { canMeasure } from "./conversion.controller";
import type { Request, Response } from "express";
import { CustomError } from "../errors/customError.error";
import { dispatchReminders, requestReminders, unsubscribeReminder } from "../services/presaleReminders.service";
import { SITE } from "../config/presaleReminders";

export async function request(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  if (process.env.VERCEL_ENV !== "production" || ![SITE, "https://www.scarlettcordova.com"].includes(req.get("origin") ?? "")) {
    return void res.sendStatus(403);
  }
  if (!req.is("application/json")) return void res.sendStatus(415);
  const address = req.get("x-vercel-forwarded-for")?.split(",")[0].trim() || req.get("x-real-ip") || req.ip || "";
  try {
    const created = await requestReminders(req.body, address);
    if (created && canMeasure(req) && req.body?.measurement !== false) reminderLead(req, created.email, created.source);
    res.status(202).json({ data: { accepted: true }, message: "Solicitud recibida." });
  } catch (e) {
    if (e instanceof CustomError) res.status(e.status).json({ message: e.message });
    else res.sendStatus(503);
  }
}

export async function unsubscribe(req: Request, res: Response) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  if (req.method === "HEAD") return void res.sendStatus(200);
  try {
    const valid = await unsubscribeReminder(req.query.t);
    res.status(valid ? 200 : 404).type("text/plain").send(valid
      ? "Ya no recibirás avisos de preventa de Scarlett Academy. Tu cuenta y tus compras siguen igual."
      : "Enlace no válido.");
  } catch { res.sendStatus(503); }
}

export async function dispatch(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET;
  if (process.env.VERCEL_ENV !== "production" || !secret || req.get("authorization") !== "Bearer " + secret) {
    return void res.sendStatus(401);
  }
  try {
    const [result] = await Promise.all([
      dispatchReminders(),
      retryCheckoutNotices().catch(() => console.warn("[Asesorías] No se pudo revisar la cola de avisos")),
    ]);
    if (result.failed) console.warn("[Preventa] Errores de envío", result.failed);
    res.json(result);
  } catch { res.sendStatus(503); }
}
