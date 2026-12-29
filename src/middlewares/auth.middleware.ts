import { Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { isObjectIdOrHexString } from "mongoose";
import { AuthRequest, JwtPayload } from "../types/AuthRequest";
import { User } from "../models/User";

export async function authMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
  admin = false,
) {
  res.set("Cache-Control", "private, no-store");
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ message: "No token provided" });
    return;
  }

  const token = authHeader.split(" ")[1];

  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(
      token,
      process.env.JWT_SECRET as string,
      { algorithms: ["HS256"] },
    ) as JwtPayload;
  } catch (error) {
    res.status(401).json({ message: "Invalid or expired token" });
    return;
  }

  if (admin && decoded.accountType !== "admin") {
    res.status(403).json({ message: "Forbidden: admin access required" });
    return;
  }
  if (!isObjectIdOrHexString(decoded.userId)) {
    res.status(401).json({ message: "Invalid or expired token" });
    return;
  }

  try {
    const user = await User.findById(decoded.userId).select("sessionVersion role").lean();
    // Los JWT anteriores al cambio y las cuentas sin versión parten de cero.
    if (!user || (decoded.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
      res.status(401).json({ message: "Invalid or expired token" });
      return;
    }
    if (admin && user.role !== "admin") {
      res.status(403).json({ message: "Forbidden: admin access required" });
      return;
    }
    req.user = decoded;
    next();
  } catch (error) {
    // Un fallo de MongoDB es temporal y no debe cerrar una sesión válida.
    next(error);
  }
}
