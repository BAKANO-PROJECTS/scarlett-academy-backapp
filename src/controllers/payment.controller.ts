import { canMeasure } from "./conversion.controller";
import { purchaseContext } from "../services/academyMeta.service";
import { trackPurchase } from "../services/conversion.service";
import { Request, Response, NextFunction } from "express";
import { AuthRequest } from "../types/AuthRequest";
import { CustomError } from "../errors/customError.error";
import { successResponse } from "../helpers/response.helper";
import * as paymentService from "../services/payment.service";
import * as ebookPaymentService from "../services/ebookPayment.service";
import * as subscriptionService from "../services/subscription.service";

/**
 * El Origin real de la petición manda sobre lo que envíe el cliente en el body.
 * Así nadie puede forzar credenciales de prueba desde producción.
 */
function requestOrigin(req: Request): string | undefined {
  const header = req.headers.origin || req.headers.referer;
  if (typeof header === "string" && header.trim()) return header.trim();
  const fromBody = (req.body as { origin?: string } | undefined)?.origin;
  return typeof fromBody === "string" && fromBody.trim() ? fromBody.trim() : undefined;
}

/** Payphone Button: redirección a la pasarela. Precio resuelto en servidor. */
export async function prepare(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { email, name, lastName } = req.body;
    if (!email || !name || !lastName) {
      throw new CustomError("Incomplete data", 400);
    }

    const result = await paymentService.prepareRetoPayment(
      { email, name, lastName },
      requestOrigin(req),
    );
    successResponse(res, result, "Payment prepared successfully");
  } catch (error) {
    next(error);
  }
}

/** Payphone Payment Box: config para el SDK del frontend. */
export async function prepareBox(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { email, name, lastName } = req.body;
    if (!email || !name || !lastName) {
      throw new CustomError("Incomplete data", 400);
    }

    const result = await paymentService.prepareRetoPaymentBox(
      { email, name, lastName },
      requestOrigin(req),
    );
    successResponse(res, result, "Payment box prepared successfully");
  } catch (error) {
    next(error);
  }
}

export async function confirm(req: Request, res: Response, next: NextFunction) {
  try {
    res.set("Cache-Control", "no-store");
    const { id, clientTransactionId, ctoken } = req.method === "POST" ? req.body ?? {} : req.query;
    if (!id || !clientTransactionId) {
      throw new CustomError("Incomplete parameters", 400);
    }
    const result = await paymentService.confirmPayment(
      id as string,
      clientTransactionId as string,
      typeof ctoken === "string" && ctoken ? ctoken : undefined,
      !canMeasure(req) || req.body?.measurement === false ? false : purchaseContext(req),
    );
    // Solo una confirmación directa aprobada y con vínculo previo puede sumar una compra.
    if (result.status === "approved" && "trial" in result && result.trial === false && canMeasure(req)) {
      trackPurchase(clientTransactionId);
    }
    const message =
      result.status === "approved"
        ? "Payment approved successfully"
        : "Payment not completed";
    successResponse(res, result, message);
  } catch (error) {
    next(error);
  }
}

export async function prepareEbookBox(req: Request, res: Response, next: NextFunction) {
  try {
    const { email, name, lastName, extras } = req.body;
    if (!email || !name || !lastName) throw new CustomError("Incomplete data", 400);
    const result = await ebookPaymentService.prepareEbookPaymentBox({
      email,
      name,
      lastName,
      extras,
      origin: requestOrigin(req),
    });
    successResponse(res, result, "Ebook payment box prepared successfully");
  } catch (error) {
    next(error);
  }
}

export async function confirmEbook(req: Request, res: Response, next: NextFunction) {
  try {
    const { id, clientTransactionId } = req.body;
    const result = await ebookPaymentService.confirmEbookPayment(id, clientTransactionId);
    successResponse(
      res,
      result,
      result.status === "approved" ? "Ebook payment approved successfully" : "Payment not completed",
    );
  } catch (error) {
    next(error);
  }
}

export async function returnEbook(req: Request, res: Response, next: NextFunction) {
  try {
    const { id, clientTransactionId } = req.query;
    const result = await ebookPaymentService.confirmEbookPayment(id, clientTransactionId);
    if (!result.returnUrl) throw new CustomError("Missing payment return URL", 500);
    res.redirect(303, result.returnUrl);
  } catch (error) {
    next(error);
  }
}

export async function resendWelcomeEmail(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { clientTransactionId } = req.body;
    if (!clientTransactionId) {
      throw new CustomError("clientTransactionId required", 400);
    }
    const result = await paymentService.resendWelcomeEmail(clientTransactionId);
    successResponse(res, result, "Welcome email sent successfully");
  } catch (error) {
    next(error);
  }
}

export async function resendWelcomePublic(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { clientTransactionId } = req.body;
    if (!clientTransactionId) {
      throw new CustomError("clientTransactionId required", 400);
    }
    const result = await paymentService.resendWelcomeEmail(clientTransactionId);
    successResponse(res, result, "Welcome email sent successfully");
  } catch (error) {
    next(error);
  }
}

export async function cancelPending(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user) throw new CustomError("Unauthorized", 401);
    const result = await paymentService.cancelPendingPayments(req.user.userId);
    successResponse(res, result, "Pending payments canceled successfully");
  } catch (error) {
    next(error);
  }
}

export async function cancelSubscription(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user) throw new CustomError("Unauthorized", 401);
    const result = await paymentService.cancelSubscription(req.user.userId);
    successResponse(res, result, "Subscription canceled successfully");
  } catch (error) {
    next(error);
  }
}

/** Renovación automática vigente de la clienta (null si no tiene). */
export async function mySubscription(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new CustomError("Unauthorized", 401);
    successResponse(res, await subscriptionService.mineForUser(req.user.userId), "My subscription");
  } catch (error) {
    next(error);
  }
}

/** Vercel Cron diario: avisos previos y cobros de renovación con cardToken. */
export async function renewalsCron(req: Request, res: Response, next: NextFunction) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const summary = await subscriptionService.runRenewals();
    console.log("[cron] renovaciones:", JSON.stringify(summary));
    successResponse(res, summary, "Renewals done");
  } catch (error) {
    next(error);
  }
}
