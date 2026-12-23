import { Request, Response, NextFunction } from "express";
import { sendViewContentEvent, sendAddToCartEvent } from "../services/metaPixel.service";
import { canMeasure } from "./conversion.controller";
import { recordSignal, validSignal } from "../services/academyMeta.service";

let minute = 0;
let count = 0;
export function academy(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  if (!canMeasure(req)) return void res.sendStatus(403);
  if (!req.is("application/json") || !validSignal(req.body)) return void res.sendStatus(400);
  const current = Math.floor(Date.now() / 60000);
  if (current !== minute) { minute = current; count = 0; }
  if (++count > 600) return void res.sendStatus(429);
  recordSignal(req, req.body);
  res.status(202).end();
}

function clientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") return forwarded.split(",")[0].trim();
  return req.socket?.remoteAddress || "";
}

function userAgent(req: Request): string {
  return req.headers["user-agent"] || "";
}

export async function viewContent(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email, eventSourceUrl } = req.body as { email?: string; eventSourceUrl?: string };

    await sendViewContentEvent({
      email,
      eventSourceUrl: eventSourceUrl || req.headers.referer,
      clientIp: clientIp(req),
      userAgent: userAgent(req),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function addToCart(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email, value, currency, eventSourceUrl } = req.body as {
      email?: string;
      value?: number;
      currency?: string;
      eventSourceUrl?: string;
    };

    await sendAddToCartEvent({
      email,
      value,
      currency,
      eventSourceUrl: eventSourceUrl || req.headers.referer,
      clientIp: clientIp(req),
      userAgent: userAgent(req),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
