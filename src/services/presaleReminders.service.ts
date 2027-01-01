import { createHmac, randomBytes } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { RoutineProfile } from "../config/routine";
import { DEFAULT_PRESALE, type CoachingPlanId } from "../config/coaching";
import { GUIDE_VERSIONS, GUIDANCE, HOUR, REGISTRATION_VERSIONS, EMAIL_GUIDANCE, nextCheckout, nextGuidance, nextReminder, reminderMessage } from "../config/presaleReminders";
import { CustomError } from "../errors/customError.error";
import { sendCoachingFollowUpEmail } from "../helpers/email.helper";
import { CoachingIntake } from "../models/CoachingIntake";
import { Payment } from "../models/Payment";
import { PresaleReminder, reminderId, type Reminder } from "../models/PresaleReminder";
import { RoutineLead, routineKey } from "../models/RoutineLead";
import { User } from "../models/User";
import { listPlans } from "./coaching/pricing";

const cutoff = Date.parse(DEFAULT_PRESALE.deadline);
const version = "enero-2027-v1";

export function parseRequest(input: unknown) {
  const body = (input ?? {}) as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const plan = body.plan;
  const guidance = typeof body.consentVersion === "string" && GUIDE_VERSIONS.includes(body.consentVersion);
  const focus = body.focus;
  if (body.consent !== true || (body.consentVersion !== undefined && !guidance) ||
      (focus !== undefined && (!guidance || typeof focus !== "string" || !["casa", "gym", "gluteos", "progreso", "seguimiento"].includes(focus))) ||
      email.length > 150 ||
      !/^[a-z0-9_+.'%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(email) ||
      !((body.source === "plans" && plan === undefined) ||
        (body.source === "checkout" && typeof plan === "string" && ["monthly", "quarterly", "semester", "annual"].includes(plan)))) {
    throw new CustomError("Revisa el correo y la solicitud de avisos.", 400);
  }
  return { email, plan: plan as CoachingPlanId | undefined, source: body.source,
    ...(guidance ? { consentVersion: body.consentVersion as string, focus: focus as string | undefined } : {}) };
}

async function deliveryStatus(email: string, now: Date, pendingSince?: Date, authorized = false) {
  const [intake, user] = await Promise.all([
    CoachingIntake.exists({ "basics.email": email, $or: [{ status: "paid" }, { "followUp.unsubscribedAt": { $ne: null } }] }),
    User.findOne({ email }).select("_id accessUntil subscriptionStatus").lean(),
  ]);
  if (intake || user?.subscriptionStatus === "active" || (user?.accessUntil && user.accessUntil > now)) return { suppressed: true };
  if (!user) return { suppressed: false };
  const payments = { user: user._id, environment: "prod", plan: { $ne: "reto" } };
  if (await Payment.exists({ ...payments, status: "approved" })) return { suppressed: true };
  if (!pendingSince) return { suppressed: false };
  const pending = await Payment.findOne({
    ...payments, status: "pending", isTrial: { $ne: true }, coachingCheckout: { $exists: true },
    ...(authorized ? { "coachingCheckout.checkoutFollowUp": true } : {}),
    createdAt: { $gte: pendingSince, $lte: now },
  }).select("plan").sort({ createdAt: -1 }).lean();
  return { suppressed: false, pendingPlan: pending?.plan };
}

export async function requestReminders(input: unknown, address: string, now = new Date(), routineReference?: string) {
  const lead = parseRequest(input);
  const secret = process.env.CRON_SECRET;
  if (!secret || !process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) throw new CustomError("Avisos no disponibles.", 503);
  const { presale, plans } = await listPlans(now);
  const guidance = !!lead.consentVersion;
  const direct = guidance && lead.consentVersion !== GUIDANCE;
  if (guidance && !process.env.GUIDANCE_REPLY_SECRET) throw new CustomError("Avisos no disponibles.", 503);
  if ((!guidance && (+now > cutoff || !presale.active)) ||
      !plans.some(p => p.available && (guidance || p.isPresale) && (!lead.plan || p.id === lead.plan))) {
    throw new CustomError("La preventa ya no está disponible.", 409);
  }
  // La clave de red rota por hora. No guardar IP, pagos ni datos del cuestionario.
  const networkKey = createHmac("sha256", secret).update(Math.floor(+now / HOUR) + ":" + address).digest("hex");
  if (await PresaleReminder.countDocuments({ networkKey }).limit(12) >= 12) throw new CustomError("Intenta más tarde.", 429);
  if ((await deliveryStatus(lead.email, now)).suppressed) return;
  const _id = reminderId(lead.email);
  const data = { ...lead, consentAt: now, consentVersion: lead.consentVersion ?? version, networkKey,
    ...(routineReference ? { routineReference, lastRoutineAt: now } : {}),
    token: randomBytes(32).toString("hex"), expiresAt: new Date(guidance ? +now + 48 * HOUR : Math.min(cutoff, Date.parse(presale.deadline))),
    nextAt: now, step: direct ? 2 : 1, attempts: 0, sentAt: [], ...(direct ? { confirmedAt: now } : {}) };
  const result = await PresaleReminder.updateOne({ _id }, { $setOnInsert: data }, { upsert: true, runValidators: true });
  if (result.upsertedCount === 1) return { ...lead, withdrawalToken: direct ? data.token : undefined };
  // Una solicitud nueva y explícita puede ampliar el consentimiento anterior.
  // Un clic repetido nunca reactiva una baja ni reinicia un calendario activo.
  if (guidance) {
    const previous = await PresaleReminder.updateOne({
      _id, consentVersion: { $in: direct ? [version, GUIDANCE] : [version] }, confirmedAt: null,
      unsubscribedAt: null, purchasedAt: null, repliedAt: null,
      stopped: { $in: [null, "complete"] },
    }, { $set: { consentVersion: data.consentVersion, consentAt: now, expiresAt: data.expiresAt,
      ...(routineReference ? { routineReference, lastRoutineAt: now } : {}),
      focus: lead.focus, nextAt: now, step: data.step, attempts: 0, stopped: null,
      ...(direct ? { confirmedAt: now } : {}) } });
    if (previous.modifiedCount) return { ...lead, withdrawalToken: undefined };
  }
  return undefined;
}

// Otra solicitud explícita puede recuperar su nueva sesión sin reiniciar
// la secuencia de ofertas ni enviar correos a una dirección dada de baja.
export async function sendRequestedRoutine(email: string, reference: string, profile: RoutineProfile, now: Date) {
  if ((await deliveryStatus(email, now)).suppressed) return false;
  const lead = await PresaleReminder.findOneAndUpdate({
    ...eligible, _id: reminderId(email), email, confirmedAt: { $ne: null },
    routineReference: null, checkoutStartedAt: null, "sentAt.0": { $exists: true },
    $or: [{ lastRoutineAt: null }, { lastRoutineAt: { $lte: new Date(+now - HOUR) } }],
  }, { $set: { lastRoutineAt: now } }, { new: true }).lean();
  if (!lead) return false;
  const catalog = await listPlans(now);
  const message = reminderMessage({ ...lead, consentVersion: EMAIL_GUIDANCE, step: 2, routineReference: reference },
    catalog, now, Date.parse(catalog.presale.deadline), undefined, profile);
  if (!message || !await PresaleReminder.exists({ ...eligible, _id: lead._id })) return false;
  const id = routineKey(reference);
  const mailId = await sendCoachingFollowUpEmail({ ...message, idempotencyKey: "letts-routine/" + id });
  await RoutineLead.updateOne({ _id: id, mailState: "queued" }, { $set: { mailState: "sent", mailId } });
  return true;
}

export async function confirmGuidance(token: unknown, now = new Date()) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const match = { token, consentVersion: GUIDANCE, unsubscribedAt: null, purchasedAt: null, repliedAt: null, stopped: null };
  const result = await PresaleReminder.updateOne({ ...match, confirmedAt: null, expiresAt: { $gte: now } },
    { $set: { confirmedAt: now, step: 2, nextAt: now, attempts: 0 } });
  return !!result.matchedCount || !!await PresaleReminder.exists({ ...match, confirmedAt: { $ne: null } });
}

export async function stopOnReply(address: string, now = new Date()) {
  const email = address.trim().toLowerCase();
  await Promise.all([
    PresaleReminder.updateOne({ _id: reminderId(email), email, repliedAt: null, purchasedAt: null, unsubscribedAt: null },
      { $set: { repliedAt: now, nextAt: null, stopped: "reply" } }),
    CoachingIntake.updateMany({ "basics.email": email, status: { $ne: "paid" }, "followUp.unsubscribedAt": null },
      { $set: { "followUp.unsubscribedAt": now } }),
  ]);
}

// Ambas vías validan su enlace antes de aplicar la baja al correo completo.
// Los reintentos conservan la fecha original y completan cualquier escritura pendiente.
export async function unsubscribeEmail(email: string, now = new Date()) {
  await Promise.all([
    PresaleReminder.updateMany({ email, unsubscribedAt: null },
      { $set: { unsubscribedAt: now, nextAt: null, stopped: "unsubscribe" } }),
    CoachingIntake.updateMany({ "basics.email": email, status: { $ne: "paid" }, "followUp.unsubscribedAt": null },
      { $set: { "followUp.unsubscribedAt": now } }),
  ]);
}

export async function unsubscribeReminder(token: unknown, now = new Date()) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const lead = await PresaleReminder.findOne({ token }, "email unsubscribedAt").lean();
  if (!lead) return false;
  await unsubscribeEmail(lead.email, lead.unsubscribedAt ?? now);
  return true;
}

export async function notePurchase(email: string, now = new Date()) {
  await PresaleReminder.updateOne({ _id: reminderId(email), purchasedAt: null, consentAt: { $lte: now },
    $or: [{ consentVersion: { $in: GUIDE_VERSIONS } }, { expiresAt: { $gte: now } }] },
    { $set: { purchasedAt: now, nextAt: null, stopped: "purchase" } });
}

const eligible = { stopped: null, purchasedAt: null, unsubscribedAt: null, repliedAt: null };

// Adelantar un envío ya autorizado. El cron también recupera intentos anteriores
// al despliegue y los que se crearon antes de que saliera la primera guía.
async function scheduleCheckout(email: string, createdAt: Date, now: Date) {
  const slot = nextCheckout(createdAt, new Date(Math.max(+createdAt, +now - 5 * 60_000)));
  if (!slot || +now >= +createdAt + 72 * HOUR) return;
  const _id = reminderId(email);
  const first = {
    email, source: "checkout", consentAt: createdAt, confirmedAt: createdAt,
    consentVersion: EMAIL_GUIDANCE, networkKey: "checkout", token: randomBytes(32).toString("hex"),
    step: 3, attempts: 0, sentAt: [], expiresAt: new Date(+createdAt + 72 * HOUR),
    checkoutStartedAt: createdAt, nextAt: slot,
  };
  const added = await PresaleReminder.updateOne({ _id }, { $setOnInsert: first }, { upsert: true, runValidators: true });
  if (added.upsertedCount) return;
  // Una compra repetida conserva el calendario ya iniciado y las bajas previas.
  await PresaleReminder.updateOne({
    ...eligible, _id, checkoutStartedAt: null, confirmedAt: { $ne: null }, routineReference: null,
    consentVersion: { $in: REGISTRATION_VERSIONS }, consentAt: { $lte: createdAt }, attempts: 0,
    nextAt: { $gt: now }, "sentAt.0": { $exists: true },
  }, { $set: { checkoutStartedAt: createdAt, nextAt: slot } });
}

export async function prioritizePendingCheckouts(now = new Date()) {
  const attempts = await Payment.find({
    environment: "prod", status: "pending", isTrial: { $ne: true },
    "coachingCheckout.termsAcceptedAt": { $exists: true },
    createdAt: { $gte: new Date(+now - 72 * HOUR), $lte: new Date(+now - HOUR) },
  }, "user createdAt coachingCheckout.checkoutFollowUp").sort({ createdAt: -1 }).limit(100).maxTimeMS(3000).lean();
  if (!attempts.length) return;
  const users = await User.find({ _id: { $in: attempts.map(p => p.user) } }, "email").lean();
  const emails = new Map(users.map(user => [String(user._id), user.email]));
  const seen = new Set<string>();
  for (const payment of attempts) {
    const email = emails.get(String(payment.user));
    if (!email || seen.has(email)) continue;
    seen.add(email);
    if (payment.coachingCheckout?.checkoutFollowUp) {
      await scheduleCheckout(email, payment.createdAt, now);
      continue;
    }
    if (+payment.createdAt < +now - 24 * HOUR) continue;
    await PresaleReminder.updateOne({
      ...eligible, _id: reminderId(email), consentVersion: { $in: REGISTRATION_VERSIONS },
      confirmedAt: { $ne: null }, consentAt: { $lte: payment.createdAt }, checkoutReminderAt: null,
      step: { $gt: 2 }, nextAt: { $gt: now }, closingAt: null, attempts: 0,
      "sentAt.0": { $exists: true }, sentAt: { $not: { $elemMatch: { $gt: new Date(+now - HOUR) } } },
    }, { $min: { nextAt: now } });
  }
}

async function deliver(lead: Reminder, catalog: Awaited<ReturnType<typeof listPlans>>, now: Date) {
  const match = { ...eligible, _id: lead._id, step: lead.step, nextAt: lead.nextAt, consentVersion: lead.consentVersion };
  const routineId = lead.routineReference && routineKey(lead.routineReference);
  const stop = async (stopped: Reminder["stopped"]) => {
    const result = await PresaleReminder.updateOne(match, { $set: { nextAt: null, stopped }, $unset: { routineReference: 1 } });
    if (routineId && result.matchedCount) {
      await RoutineLead.updateOne({ _id: routineId, mailState: "queued" },
        { $set: { mailState: stopped === "failed" ? "failed" : "unavailable" } });
    }
  };
  const guidance = GUIDE_VERSIONS.includes(lead.consentVersion);
  const end = guidance ? Date.parse(catalog.presale.deadline) : Math.min(+lead.expiresAt, Date.parse(catalog.presale.deadline));
  if (!guidance && (!catalog.presale.active || +now > end || lead.step > 5 || lead.sentAt.length >= 5)) {
    await stop("complete");
    return "skipped";
  }
  if (guidance && !process.env.GUIDANCE_REPLY_SECRET) return "failed";
  const pendingSince = lead.checkoutStartedAt ?? (REGISTRATION_VERSIONS.includes(lead.consentVersion) && lead.step > 2 && !lead.checkoutReminderAt
    ? new Date(Math.max(+lead.consentAt, +now - 24 * HOUR)) : undefined);
  const status = await deliveryStatus(lead.email, now, pendingSince, !!lead.checkoutStartedAt);
  if (lead.checkoutStartedAt && (status.suppressed || !status.pendingPlan || +now >= +lead.checkoutStartedAt + 72 * HOUR ||
      !catalog.plans.some(plan => plan.id === status.pendingPlan && plan.available))) {
    await stop(status.suppressed ? "suppressed" : "complete");
    return "skipped";
  }
  const profile = routineId ? await RoutineLead.findOne({ _id: routineId, email: lead.email, expiresAt: { $gt: now } })
    .select("place goal experience completedFirst").lean() : null;
  const message = reminderMessage(lead, catalog, now, end, status.pendingPlan, profile ?? undefined);
  if (!message || status.suppressed) {
    await stop("suppressed");
    return "skipped";
  }
  if (!await PresaleReminder.exists(match)) return "skipped";
  let mailId: string | undefined;
  try {
    mailId = await sendCoachingFollowUpEmail(message);
  } catch {
    const minutes = [10, 30, 120][lead.attempts] ?? 0;
    const retry = new Date(+now + minutes * 60_000);
    if (!minutes || (!guidance && +retry > end)) await stop("failed");
    else await PresaleReminder.updateOne(match, { $set: { nextAt: retry }, $inc: { attempts: 1 } });
    return "failed";
  }
  if (routineId) {
    await RoutineLead.updateOne({ _id: routineId, mailState: "queued" }, { $set: { mailState: "sent", mailId } });
  }
  const checkoutSlot = lead.checkoutStartedAt && nextCheckout(lead.checkoutStartedAt, now);
  const next = lead.checkoutStartedAt
    ? checkoutSlot ? { step: lead.step + 1, at: +checkoutSlot } : null
    : guidance ? nextGuidance(lead, now, end) : nextReminder(lead, now, end);
  const changes = next ? { step: next.step, nextAt: new Date(next.at), attempts: 0,
    ...("closingAt" in next ? { closingAt: next.closingAt } : {}) }
    : { nextAt: null, stopped: guidance && !lead.checkoutStartedAt ? null : "complete" };
  await PresaleReminder.updateOne(match, {
    $set: { ...changes, ...("checkoutReminderAt" in message ? { checkoutReminderAt: message.checkoutReminderAt, plan: message.plan } : {}) },
    $push: { sentAt: now },
    ...(lead.routineReference ? { $unset: { routineReference: 1 } } : {}),
  });
  return "sent";
}

// Reclamo atómico con vencimiento. Si la función se corta tras entregar a Resend,
// la misma clave de idempotencia protege el reintento de ese paso.
export async function dispatchReminders(clock = () => new Date(), onlyId?: string) {
  const counts = { sent: 0, skipped: 0, failed: 0 };
  let catalog: Awaited<ReturnType<typeof listPlans>> | undefined;
  for (let i = 0; i < (onlyId ? 1 : 60); i++) {
    const now = clock();
    const lead = await PresaleReminder.findOneAndUpdate(
      { ...eligible, nextAt: { $type: "date", $lte: now },
        ...(onlyId ? { _id: onlyId } : {}),
        $or: [{ consentVersion: version, expiresAt: { $gte: now } },
          { consentVersion: { $in: GUIDE_VERSIONS }, confirmedAt: { $ne: null } },
          { consentVersion: GUIDANCE, confirmedAt: null, expiresAt: { $gte: now } }] },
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
      active: { $sum: { $cond: [{ $and: [{ $gt: ["$nextAt", null] },
        { $or: [{ $gte: ["$expiresAt", now] }, { $gt: ["$confirmedAt", null] }] }] }, 1, 0] } },
      confirmed: { $sum: { $cond: [{ $gt: ["$confirmedAt", null] }, 1, 0] } },
      replies: { $sum: { $cond: [{ $gt: ["$repliedAt", null] }, 1, 0] } },
      unsubscribed: { $sum: { $cond: ["$unsubscribedAt", 1, 0] } },
      failed: { $sum: { $cond: [{ $eq: ["$stopped", "failed"] }, 1, 0] } },
      purchased: { $sum: { $cond: ["$purchasedAt", 1, 0] } },
    } },
    { $project: { _id: 0 } },
  ]);
  return stats ?? { requested: 0, sent: 0, active: 0, unsubscribed: 0, failed: 0, purchased: 0, confirmed: 0, replies: 0 };
}
