import { measureCheckout } from "../services/academyMeta.service";
import { canMeasure } from "./conversion.controller";
import { trackCheckout } from "../services/conversion.service";
import { notifyCheckout } from "../services/coaching/checkoutNotice";
import { Request, Response, NextFunction } from "express";
import { successResponse } from "../helpers/response.helper";
import { CustomError } from "../errors/customError.error";
import type { AuthRequest } from "../types/AuthRequest";
import * as coachingService from "../services/coaching.service";
import { runDailyFollowUp } from "../services/coachingFollowUp.service";

/** Igual que en payment.controller: el Origin real decide las credenciales de Payphone. */
/** IP real detrás del proxy de Vercel: se guarda como evidencia del consentimiento. */
function clientIp(req: Request): string | undefined {
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  return first || req.socket.remoteAddress || undefined;
}

function requestOrigin(req: Request): string | undefined {
  const header = req.headers.origin || req.headers.referer;
  return typeof header === "string" && header.trim() ? header.trim() : undefined;
}

export async function plans(_req: Request, res: Response, next: NextFunction) {
  try {
    res.set("Cache-Control", "no-store");
    successResponse(res, await coachingService.listPlans(), "Coaching plans");
  } catch (error) {
    next(error);
  }
}

export async function checkoutDirect(req: Request, res: Response, next: NextFunction) {
  try {
    const measure = canMeasure(req) && req.body?.measurement !== false;
    const box = await coachingService.checkoutDirect(req.body, requestOrigin(req), clientIp(req), measure);
    if (!req.body.trial && box.environment === "prod") {
      const tracking = measure ? trackCheckout(req.body.visitId, box.clientTransactionId, box.isPresale) : undefined;
      notifyCheckout(box.clientTransactionId, tracking);
    }
    const metaCheckoutId = measure && box.environment === "prod" && !req.body.trial
      ? measureCheckout(req, req.body.plan, box.displayAmount, box.isNewUser ? box.email : undefined) : undefined;
    successResponse(res, { ...box, metaCheckoutId }, "Pago preparado");
  } catch (error) {
    next(error);
  }
}

export async function completePaidIntake(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new CustomError("Inicia sesión para continuar", 401);
    const result = await coachingService.completePaidIntake(req.user.userId, req.body);
    successResponse(res, result, "Cuestionario guardado");
  } catch (error) {
    next(error);
  }
}

export async function submit(req: Request, res: Response, next: NextFunction) {
  try {
    // Honeypot: un bot rellena el campo oculto; respondemos ok sin guardar.
    if (req.body?.website) return successResponse(res, { intakeId: null, suggestedPlan: "monthly" }, "Intake saved", 201);
    successResponse(res, await coachingService.submitIntake(req.body), "Intake saved", 201);
  } catch (error) {
    next(error);
  }
}

export async function checkout(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await coachingService.checkout(String(req.params.id), req.body?.plan, req.body?.acceptedTerms, requestOrigin(req), req.body?.coupon, req.body?.acceptedRecurring, clientIp(req), req.body?.trial === true, req.body?.expectedPrice);
    if (result.environment === "prod" && !req.body.trial) notifyCheckout(result.clientTransactionId);
    const metaCheckoutId = result.environment === "prod" && !req.body.trial && canMeasure(req) && req.body.measurement !== false
      ? measureCheckout(req, req.body.plan, result.displayAmount) : undefined;
    successResponse(res, { ...result, metaCheckoutId }, "Coaching payment box prepared");
  } catch (error) {
    next(error);
  }
}

export async function resume(req: Request, res: Response, next: NextFunction) {
  try {
    successResponse(res, await coachingService.resume(String(req.params.id), req.query.t), "Intake resumed");
  } catch (error) {
    next(error);
  }
}

/** GET (link del correo) o POST (baja con un clic de Gmail/Yahoo). */
export async function unsubscribe(req: Request, res: Response) {
  try {
    await coachingService.unsubscribe(String(req.params.id), req.query.t);
    if (req.method === "POST") return void res.status(200).end();
    res.status(200).type("html").send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Listo</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#12110f;color:#fffaf4;font-family:Arial,sans-serif;padding:24px;box-sizing:border-box;">
<div style="max-width:420px;text-align:center;"><h1 style="font-weight:900;text-transform:uppercase;">Listo</h1><p style="line-height:1.6;">No te enviaremos más correos sobre tu formulario. Si algún día quieres empezar, te esperamos en <a style="color:#D7FF45;" href="https://scarlettcordova.com/asesorias">scarlettcordova.com/asesorias</a>.</p></div></body></html>`);
  } catch {
    res.status(404).type("html").send("<p>Enlace no válido.</p>");
  }
}

/** Cron diario de Vercel. Vercel manda `Authorization: Bearer <CRON_SECRET>`. */
export async function followUpCron(req: Request, res: Response, next: NextFunction) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol);
    const apiBase = `${proto}://${req.get("host")}/api`;
    successResponse(res, await runDailyFollowUp(apiBase), "Follow-up done");
  } catch (error) {
    next(error);
  }
}

export async function mine(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new CustomError("Unauthorized", 401);
    res.set("Cache-Control", "private, no-store");
    successResponse(res, await coachingService.mine(req.user.userId), "My coaching");
  } catch (error) {
    next(error);
  }
}

export async function adminList(req: Request, res: Response, next: NextFunction) {
  try {
    successResponse(res, await coachingService.listIntakes(req.query as { status?: string; alerts?: string }), "Intakes");
  } catch (error) {
    next(error);
  }
}

export async function adminReview(req: Request, res: Response, next: NextFunction) {
  try {
    successResponse(res, await coachingService.setReviewed(String(req.params.id), req.body?.reviewed === true), "Intake updated");
  } catch (error) {
    next(error);
  }
}

export async function adminUpdatePrices(req: Request, res: Response, next: NextFunction) {
  try {
    successResponse(res, await coachingService.updatePrices(req.body), "Prices updated");
  } catch (error) {
    next(error);
  }
}
