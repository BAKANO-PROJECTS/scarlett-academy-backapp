import { reminderSummary } from "../services/presaleReminders.service";
import type { Request, Response } from "express";
import { recentCheckouts, recordEvent, summary, validEvent } from "../services/conversion.service";

const origins = new Set(["https://scarlettcordova.com", "https://www.scarlettcordova.com"]);
const robots = /bot|prerender|playwright|crawler|spider|slurp|headless|lighthouse|pagespeed|facebookexternalhit|meta-external|preview|curl\/|wget\/|python-requests/i;

export function canMeasure(req: Request) {
  const agent = req.get("user-agent");
  return process.env.VERCEL_ENV === "production" && origins.has(req.get("origin") ?? "") &&
    !/^(1|yes)$/i.test(req.get("DNT") ?? "") && req.get("Sec-GPC") !== "1" &&
    !/[?&](qa|test|preview|debug)(=|&|$)/i.test(req.originalUrl) &&
    !req.get("x-qa") && !!agent && !robots.test(agent);
}

// Límite por instancia sin identificar al visitante ni guardar direcciones de red.
let minute = 0;
let count = 0;
function overLimit() {
  const current = Math.floor(Date.now() / 60000);
  if (minute !== current) { minute = current; count = 0; }
  return ++count > 300;
}

export async function record(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  if (!canMeasure(req)) return void res.sendStatus(403);
  if (!req.is("application/json") || !validEvent(req.body)) return void res.sendStatus(400);
  if (overLimit()) return void res.sendStatus(429);
  try {
    const assigned = await recordEvent(req.body);
    if (!assigned) return void res.sendStatus(404);
    res.json({ data: typeof assigned === "string" ? { variant: assigned } : assigned });
  } catch {
    res.sendStatus(503);
  }
}

export async function adminSummary(_req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  try {
    const [report, reminders, checkouts] = await Promise.all([
      summary(), reminderSummary(), recentCheckouts().catch(() => null),
    ]);
    res.json({ data: { ...report, reminders, checkouts } });
  } catch {
    res.sendStatus(503);
  }
}
