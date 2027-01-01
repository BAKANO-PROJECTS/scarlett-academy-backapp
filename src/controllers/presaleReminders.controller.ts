import { reminderLead } from "../services/academyMeta.service";
import { retryCheckoutNotices } from "../services/coaching/checkoutNotice";
import { dailyReport } from "../services/coaching/dailyReport";
import { canMeasure } from "./conversion.controller";
import type { Request, Response } from "express";
import { CustomError } from "../errors/customError.error";
import { confirmGuidance, dispatchReminders, prioritizePendingCheckouts, requestReminders, stopOnReply, unsubscribeReminder } from "../services/presaleReminders.service";
import { SITE } from "../config/presaleReminders";
import { timingSafeEqual } from "node:crypto";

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
    res.status(202).json({ data: { accepted: true, withdrawalToken: created?.withdrawalToken }, message: "Solicitud recibida." });
  } catch (e) {
    if (e instanceof CustomError) res.status(e.status).json({ message: e.message });
    else res.sendStatus(503);
  }
}

export async function unsubscribe(req: Request, res: Response) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  if (req.method === "HEAD") return void res.sendStatus(200);
  try {
    const valid = await unsubscribeReminder(req.query.t ?? req.body?.token);
    res.status(valid ? 200 : 404).type("text/plain").send(valid
      ? "Desactivaste los correos de seguimiento de Lett’s. Tu cuenta y tus compras siguen igual."
      : "Enlace no válido.");
  } catch { res.sendStatus(503); }
}

export async function confirm(req: Request, res: Response) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'" });
  if (req.method === "HEAD") return void res.sendStatus(200);
  if (typeof req.query.t !== "string" || !/^[a-f0-9]{64}$/.test(req.query.t)) return void res.sendStatus(404);
  if (req.method === "GET") {
    return void res.type("html").send(`<!doctype html><html lang="es"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1"><title>Scarlett Academy · Guía de pesas</title>
      <body style="font:18px/1.5 system-ui;background:#faf7f1;color:#192527;max-width:32em;margin:12vh auto;padding:1em">
      <h1>Tu guía de pesas</h1><p>Confirma que quieres recibir los consejos, precios y novedades de Scarlett Academy.
      Puedes darte de baja desde cualquier correo.</p><form method="post">
      <button style="padding:1em;background:#192527;color:white;border:0;border-radius:2em;font:inherit">Confirmar mis correos</button>
      </form></body></html>`);
  }
  try {
    const confirmed = await confirmGuidance(req.query.t);
    res.status(confirmed ? 200 : 404).type("text/plain").send(confirmed
      ? "Tu solicitud está confirmada. Revisa tu correo para ver la guía de Scarlett Academy."
      : "El enlace venció o la solicitud ya se canceló.");
  } catch { res.sendStatus(503); }
}

export async function reply(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const secret = process.env.GUIDANCE_REPLY_SECRET;
  const auth = Buffer.from(req.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  if (process.env.VERCEL_ENV !== "production" || !secret || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
    return void res.sendStatus(401);
  }
  const address = req.body?.email;
  if (typeof address !== "string" || address.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    return void res.sendStatus(400);
  }
  try {
    await stopOnReply(address);
    res.sendStatus(204);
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
      prioritizePendingCheckouts().catch(() => console.warn("[Asesorías] No se pudo priorizar el seguimiento"))
        .then(() => dispatchReminders()),
      retryCheckoutNotices().catch(() => console.warn("[Asesorías] No se pudo revisar la cola de avisos")),
      dailyReport().catch(() => console.warn("[Asesorías] No se pudo enviar el resumen diario")),
    ]);
    if (result.failed) console.warn("[Preventa] Errores de envío", result.failed);
    res.json(result);
  } catch { res.sendStatus(503); }
}
