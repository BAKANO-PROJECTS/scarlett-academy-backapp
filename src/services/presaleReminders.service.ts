import { createHmac, randomBytes } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { DEFAULT_PRESALE, type CoachingPlanId } from "../config/coaching";
import { HOUR, nextReminder, reminderMessage } from "../config/presaleReminders";
import { CustomError } from "../errors/customError.error";
import { sendCoachingFollowUpEmail } from "../helpers/email.helper";
import { CoachingIntake } from "../models/CoachingIntake";
import { Payment } from "../models/Payment";
import { PresaleReminder, reminderId, type Reminder } from "../models/PresaleReminder";
import { User } from "../models/User";
import { listPlans } from "./coaching/pricing";

const cutoff = Date.parse(DEFAULT_PRESALE.deadline);
const version = "enero-2027-v1";

export function parseRequest(input: unknown) {
  const body = (input ?? {}) as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const plan = body.plan;
  if (body.consent !== true || email.length > 150 ||
      !/^[a-z0-9_+.'%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(email) ||
      !((body.source === "plans" && plan === undefined) ||
        (body.source === "checkout" && typeof plan === "string" && ["monthly", "quarterly", "semester", "annual"].includes(plan)))) {
    throw new CustomError("Revisa el correo y la solicitud de avisos.", 400);
  }
  return { email, plan: plan as CoachingPlanId | undefined, source: body.source };
}

async function suppressed(email: string, now: Date) {
  const [intake, user] = await Promise.all([
    CoachingIntake.exists({ "basics.email": email, $or: [{ status: "paid" }, { "followUp.unsubscribedAt": { $ne: null } }] }),
    User.findOne({ email }).select("_id accessUntil subscriptionStatus").lean(),
  ]);
  if (intake || user?.subscriptionStatus === "active" || (user?.accessUntil && user.accessUntil > now)) return true;
  return !!user && !!await Payment.exists({
    user: user._id, environment: "prod", status: "approved", plan: { $ne: "reto" },
  });
}

export async function requestReminders(input: unknown, address: string, now = new Date()) {
  const lead = parseRequest(input);
  const secret = process.env.CRON_SECRET;
  if (!secret || !process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) throw new CustomError("Avisos no disponibles.", 503);
  const { presale, plans } = await listPlans(now);
  if (+now > cutoff || !presale.active || !plans.some(p => p.available && p.isPresale && (!lead.plan || p.id === lead.plan))) {
    throw new CustomError("La preventa ya no está disponible.", 409);
  }
  // La clave de red rota por hora. No guardar IP, pagos ni datos del cuestionario.
  const networkKey = createHmac("sha256", secret).update(Math.floor(+now / HOUR) + ":" + address).digest("hex");
  if (await PresaleReminder.countDocuments({ networkKey }).limit(12) >= 12) throw new CustomError("Intenta más tarde.", 429);
  if (await suppressed(lead.email, now)) return;
  const _id = reminderId(lead.email);
  const data = { ...lead, consentAt: now, consentVersion: version, networkKey,
    token: randomBytes(32).toString("hex"), expiresAt: new Date(Math.min(cutoff, Date.parse(presale.deadline))),
    nextAt: now, step: 1, attempts: 0, sentAt: [] };
  const result = await PresaleReminder.updateOne({ _id }, { $setOnInsert: data }, { upsert: true, runValidators: true });
  return result.upsertedCount === 1 ? lead : undefined;
}

export async function unsubscribeReminder(token: unknown, now = new Date()) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const result = await PresaleReminder.updateOne({ token, unsubscribedAt: null },
    { $set: { unsubscribedAt: now, nextAt: null, stopped: "unsubscribe" } });
  return !!result.matchedCount || !!await PresaleReminder.exists({ token });
}

export async function notePurchase(email: string, now = new Date()) {
  await PresaleReminder.updateOne({ _id: reminderId(email), purchasedAt: null, consentAt: { $lte: now }, expiresAt: { $gte: now } },
    { $set: { purchasedAt: now, nextAt: null, stopped: "purchase" } });
}

const eligible = { stopped: null, purchasedAt: null, unsubscribedAt: null, consentVersion: version };

async function deliver(lead: Reminder, catalog: Awaited<ReturnType<typeof listPlans>>, now: Date) {
  const match = { ...eligible, _id: lead._id, step: lead.step, nextAt: lead.nextAt };
  const stop = (stopped: Reminder["stopped"]) =>
    PresaleReminder.updateOne(match, { $set: { nextAt: null, stopped } });
  const end = Math.min(+lead.expiresAt, Date.parse(catalog.presale.deadline));
  if (!catalog.presale.active || +now > end || lead.step > 5 || lead.sentAt.length >= 5) {
    await stop("complete");
    return "skipped";
  }
  const message = reminderMessage(lead, catalog, now, end);
  if (!message || await suppressed(lead.email, now)) {
    await stop("suppressed");
    return "skipped";
  }
  if (!await PresaleReminder.exists(match)) return "skipped";
  try {
    await sendCoachingFollowUpEmail(message);
  } catch {
    const minutes = [10, 30, 120][lead.attempts] ?? 0;
    const retry = new Date(+now + minutes * 60_000);
    if (!minutes || +retry > end) await stop("failed");
    else await PresaleReminder.updateOne(match, { $set: { nextAt: retry }, $inc: { attempts: 1 } });
    return "failed";
  }
  const next = nextReminder(lead, now, end);
  await PresaleReminder.updateOne(match, {
    $set: next ? { step: next.step, nextAt: new Date(next.at), attempts: 0 } : { nextAt: null, stopped: "complete" },
    $push: { sentAt: now },
  });
  return "sent";
}

// Reclamo atómico con vencimiento. Si la función se corta tras entregar a Resend,
// la misma clave de idempotencia protege el reintento de ese paso.
export async function dispatchReminders(clock = () => new Date()) {
  const counts = { sent: 0, skipped: 0, failed: 0 };
  if (+clock() > cutoff) return counts;
  let catalog: Awaited<ReturnType<typeof listPlans>> | undefined;
  for (let i = 0; i < 60; i++) {
    const now = clock();
    const lead = await PresaleReminder.findOneAndUpdate(
      { ...eligible, nextAt: { $type: "date", $lte: now }, expiresAt: { $gte: now } },
      { $set: { nextAt: new Date(+now + 10 * 60_000) } },
      { new: true, sort: { nextAt: 1 } },
    ).lean();
    if (!lead) break;
    catalog ??= await listPlans(now);
    const state = await deliver(lead, catalog, clock());
    counts[state]++;
    if (state !== "skipped") await pause(550);
  }
  return counts;
}

export async function reminderSummary(now = new Date()) {
  const [stats] = await PresaleReminder.aggregate([
    { $group: {
      _id: null, requested: { $sum: 1 }, sent: { $sum: { $size: "$sentAt" } },
      active: { $sum: { $cond: [{ $and: [{ $gt: ["$nextAt", null] }, { $gte: ["$expiresAt", now] }] }, 1, 0] } },
      unsubscribed: { $sum: { $cond: ["$unsubscribedAt", 1, 0] } },
      failed: { $sum: { $cond: [{ $eq: ["$stopped", "failed"] }, 1, 0] } },
      purchased: { $sum: { $cond: ["$purchasedAt", 1, 0] } },
    } },
    { $project: { _id: 0 } },
  ]);
  return stats ?? { requested: 0, sent: 0, active: 0, unsubscribed: 0, failed: 0, purchased: 0 };
}
