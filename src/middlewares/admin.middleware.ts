import { Response, NextFunction } from "express";
import { AuthRequest } from "../types/AuthRequest";
import { authMiddleware } from "./auth.middleware";

export function adminMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  return authMiddleware(req, res, next, true);
}
