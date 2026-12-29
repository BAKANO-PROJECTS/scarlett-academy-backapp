import { Request } from "express";

export interface JwtPayload {
  userId: string;
  email: string;
  accountType: string;
  sessionVersion?: number;
}

export interface AuthRequest extends Request {
  user?: JwtPayload;
  file?: Express.Multer.File;
}
