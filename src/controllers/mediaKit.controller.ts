import { Request, Response, NextFunction } from "express";
import { successResponse } from "../helpers/response.helper";
import * as instagramService from "../services/instagram.service";

/** Datos en vivo de Instagram para /media-kit. null si todavía no hay token: el frontend usa sus cifras de respaldo. */
export async function getMediaKit(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await instagramService.getMediaKit();
    res.set("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    successResponse(res, data, data ? "Media kit en vivo" : "Sin conexión a Instagram todavía");
  } catch (error) {
    next(error);
  }
}
