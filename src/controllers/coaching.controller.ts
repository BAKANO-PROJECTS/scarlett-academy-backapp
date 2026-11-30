import { Request, Response, NextFunction } from "express";
import { successResponse } from "../helpers/response.helper";
import * as coachingService from "../services/coaching.service";

/** Igual que en payment.controller: el Origin real decide las credenciales de Payphone. */
function requestOrigin(req: Request): string | undefined {
  const header = req.headers.origin || req.headers.referer;
  return typeof header === "string" && header.trim() ? header.trim() : undefined;
}

export async function plans(_req: Request, res: Response, next: NextFunction) {
  try {
    successResponse(res, await coachingService.listPlans(), "Coaching plans");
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
    const result = await coachingService.checkout(String(req.params.id), req.body?.plan, req.body?.acceptedTerms, requestOrigin(req));
    successResponse(res, result, "Coaching payment box prepared");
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
