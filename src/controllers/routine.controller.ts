import type { Request, Response } from "express";
import { SITE } from "../config/presaleReminders";
import { routineRows } from "../config/routine";
import { CustomError } from "../errors/customError.error";
import { routineLead } from "../services/academyMeta.service";
import { createRoutine, loadRoutine, routineMail } from "../services/coaching/routine";
import { routinePreview } from "../services/coaching/stream";
import { canMeasure } from "./conversion.controller";

function endpoint(handler: (req: Request) => Promise<object>) {
  return async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (process.env.VERCEL_ENV !== "production" || ![SITE, "https://www.scarlettcordova.com"].includes(req.get("origin") ?? "")) {
      return void res.sendStatus(403);
    }
    if (!req.is("application/json")) return void res.sendStatus(415);
    try {
      res.json({ data: await handler(req) });
    } catch (e) {
      if (e instanceof CustomError) res.status(e.status).json({ message: e.message });
      else res.sendStatus(503);
    }
  };
}

export const create = endpoint(async req => {
  const address = req.get("x-vercel-forwarded-for")?.split(",")[0].trim() || req.get("x-real-ip") || req.ip || "";
  const { email, data, newReminder } = await createRoutine(req.body, address);
  if (req.body?.measurement !== false && canMeasure(req)) routineLead(req, email, newReminder);
  return data;
});

export const resume = endpoint(async req => {
  const profile = await loadRoutine(req.body?.reference);
  return { ...profile, rows: routineRows(profile) };
});

export const mail = endpoint(req => routineMail(req.body?.reference));

export const video = endpoint(async req => {
  const profile = await loadRoutine(req.body?.reference);
  const first = routineRows(profile)[0];
  const embed = first?.clip && routinePreview(first.clip);
  if (!embed) throw new CustomError("Video no disponible.", 404);
  return embed;
});

export const progress = endpoint(async req => {
  if (req.body?.completedFirst !== true) throw new CustomError("Confirma el primer ejercicio.", 400);
  return loadRoutine(req.body.reference, true);
});
