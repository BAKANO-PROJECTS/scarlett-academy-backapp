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
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  if (req.method === "HEAD") return void res.sendStatus(200);
  try {
    await coachingService.unsubscribe(String(req.params.id), req.query.t);
    if (req.method === "POST") return void res.status(200).end();
    res.type("text/plain").send("Desactivaste los correos de seguimiento de Lett’s. Tu cuenta y tus compras siguen igual.");
  } catch (error) {
    if (error instanceof CustomError && error.status === 404) return void res.status(404).send("Enlace no válido.");
    res.sendStatus(503);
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
