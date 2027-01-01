import { Response, NextFunction } from "express";
import type { AuthRequest } from "../types/AuthRequest";
import { CustomError } from "../errors/customError.error";
import { successResponse } from "../helpers/response.helper";
import * as training from "../services/trainingPlan.service";

const uid = (req: AuthRequest) => {
  if (!req.user) throw new CustomError("Unauthorized", 401);
  return req.user.userId;
};

export async function plan(req: AuthRequest, res: Response, next: NextFunction) {
  try { successResponse(res, await training.getPlan(uid(req)), "Training plan"); } catch (e) { next(e); }
}
export async function video(req: AuthRequest, res: Response, next: NextFunction) {
  res.set("Cache-Control", "private, no-store");
  try { successResponse(res, await training.trainingVideo(uid(req), String(req.params.key)), "Video"); } catch (e) { next(e); }
}
export async function session(req: AuthRequest, res: Response, next: NextFunction) {
  try { successResponse(res, await training.saveSession(uid(req), req.body), "Session saved"); } catch (e) { next(e); }
}
export async function progress(req: AuthRequest, res: Response, next: NextFunction) {
  try { successResponse(res, await training.progress(uid(req)), "Progress"); } catch (e) { next(e); }
}
export async function adminGetPlan(req: AuthRequest, res: Response, next: NextFunction) {
  try { successResponse(res, await training.adminGetPlan(String(req.params.id)), "Plan"); } catch (e) { next(e); }
}
export async function adminUpdatePlan(req: AuthRequest, res: Response, next: NextFunction) {
  try { successResponse(res, await training.adminUpdatePlan(String(req.params.id), req.body), "Plan updated"); } catch (e) { next(e); }
}
export async function approve(req: AuthRequest, res: Response, next: NextFunction) {
  try { successResponse(res, await training.approvePlan(String(req.params.id)), "Plan approved"); } catch (e) { next(e); }
}
