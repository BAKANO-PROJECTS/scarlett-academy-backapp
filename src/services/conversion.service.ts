import { createHash, randomInt } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { COACHING_PLANS, type CoachingPlanId } from "../config/coaching";
import { ConversionReview, ConversionVisit, type Layout, type Offer } from "../models/Conversion";
import { Payment } from "../models/Payment";
import { payerLabel } from "./payment/reference";
import { decide, initial, type Counts, type Decision, type Stats, type Variant } from "./conversionDecision";

const CUTOFF = "2027-01-12";
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const directId = /^prod-vip-[a-f\d]{32}$/;
const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Guayaquil" });
function period(now: Date) {
  const today = dayFormat.format(now);
  const offer: Offer = today < CUTOFF ? "presale" : "regular";
  return { offer, today };
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const visitKey = (id: string, offer: Offer, since: string) => hash(`${offer}:${since}:${id.toLowerCase()}`);
const empty = (): Counts => ({ views: 0, selections: 0, checkouts: 0, purchases: 0 });
const monthlyAds = new Set(["SC13", "SC16", "SC20", "SC22V", "SC23", "SC24"]);
const counters = {
  views: { $sum: 1 },
  selections: { $sum: { $cond: ["$selectedPlan", 1, 0] } },
  checkouts: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ["$attempts", []] } }, 0] }, 1, 0] } },
  purchases: { $sum: { $cond: ["$purchased", 1, 0] } },
};

async function statistics(offer: Offer, since: string, today: string, includeToday: boolean) {
  const stats: Stats = { control: empty(), clarity: empty(), action: empty() };
  const rows = await ConversionVisit.aggregate<Counts & { _id: Variant }>([
    { $match: { offer, since, day: { $gte: since, [includeToday ? "$lte" : "$lt"]: today } } },
    { $group: { _id: "$variant", ...counters } },
  ]).option({ maxTimeMS: 3000 });
  for (const { _id, ...counts } of rows) stats[_id] = counts;
  return stats;
}

async function layoutStatistics(today: string) {
  const layouts: Record<Layout, Counts> = { sample: empty(), offer: empty() };
  const rows = await ConversionVisit.aggregate<Counts & { _id: Layout }>([
    { $match: { offer: "presale", day: { $lte: today }, layout: { $in: ["sample", "offer"] } } },
    { $group: { _id: "$layout", ...counters } },
  ]).option({ maxTimeMS: 3000 });
  for (const { _id, ...counts } of rows) layouts[_id] = counts;
  return layouts;
}

async function latest(offer: Offer, today: string) {
  return ConversionReview.findOne({ _id: { $gte: offer + ":", $lte: offer + ":" + today } })
    .sort({ _id: -1 }).lean();
}

/** Solo la primera vista válida del día inicia una revisión. Dos instancias concurrentes
 * pueden calcularla, pero leen la misma decisión ganadora del upsert atómico. */
async function dailyReview(offer: Offer, today: string): Promise<Decision> {
  const _id = offer + ":" + today;
  const previous = await latest(offer, today);
  if (previous?._id === _id) return previous.decision;
  const prior = previous?.decision;
  const decision = prior
    ? decide(prior, await statistics(offer, prior.since, today, false), today, offer === "presale" ? CUTOFF : null)
    : initial(today);
  const row = await ConversionReview.findOneAndUpdate(
    { _id }, { $setOnInsert: { decision } }, { upsert: true, new: true, runValidators: true },
  ).lean();
  return row.decision;
}

// Solo para el panel de administración. El identificador de PayPhone se usa
// en memoria para vincular el intento y nunca sale en la respuesta.
export async function recentCheckouts(now = new Date()) {
  const from = dayFormat.format(new Date(+now - 29 * 86400000));
  const payments = await Payment.find({
    environment: "prod", isTrial: { $ne: true },
    $or: [{ "coachingCheckout.termsAcceptedAt": { $exists: true } }, { checkoutNotice: { $exists: true } }],
    createdAt: { $gte: new Date(from + "T00:00:00-05:00"), $lte: now },
  }, "createdAt plan amount status clientTransactionId payerName coachingCheckout.basics.name coachingCheckout.origin")
    .sort({ createdAt: -1 }).limit(50).maxTimeMS(3000).lean();
  if (!payments.length) return [];
  const ids = payments.map(payment => hash(payment.clientTransactionId));
  const visits = await ConversionVisit.find({ attempts: { $in: ids } }, "attempts channel creative")
    .maxTimeMS(3000).lean();
  const attribution = new Map<string, { channel?: string; creative?: string }>();
  for (const visit of visits) {
    for (const attempt of visit.attempts ?? []) {
      attribution.set(attempt, { channel: visit.channel, creative: visit.creative });
    }
  }
  return payments.map((payment, index) => {
    const { createdAt, plan, amount, status, coachingCheckout } = payment;
    const payerName = payerLabel(payment);
    return {
      createdAt, plan, amount, status, ...(payerName ? { payerName } : {}),
      ...campaignOrigin(coachingCheckout?.origin), ...attribution.get(ids[index]!),
    };
  });
}

export async function summary(now = new Date()) {
  const { offer, today } = period(now);
  const decision = (await latest(offer, today))?.decision ?? initial(today);
  const from = dayFormat.format(new Date(+now - 29 * 86400000));
  const [stats, layouts, links] = await Promise.all([
    statistics(offer, decision.since, today, true),
    layoutStatistics(today),
    ConversionVisit.aggregate([
      { $match: { offer, day: { $gte: from, $lte: today }, focus: { $exists: true } } },
      { $group: {
        _id: { focus: "$focus", channel: "$channel", creative: "$creative" },
        ...counters,
        guideOpened: { $sum: { $cond: ["$guideOpened", 1, 0] } },
        guideStarted: { $sum: { $cond: ["$guideStarted", 1, 0] } },
        guideSubmitted: { $sum: { $cond: ["$guideSubmitted", 1, 0] } },
      } },
      { $sort: { purchases: -1, views: -1 } },
    ]).option({ maxTimeMS: 3000 }),
  ]);
  return { offer, today, decision, stats, layouts, links: links.map(({ _id, ...counts }) => ({ ..._id, ...counts })) };
}

export function campaignOrigin(input: unknown) {
  if (!input || typeof input !== "object") return;
  const { channel, creative } = input as Record<string, unknown>;
  if (typeof channel !== "string" || !["meta", "instagram", "tiktok", "sk", "whatsapp", "email", "directo"].includes(channel) ||
      typeof creative !== "string" || !/^(?:[A-Z]{1,2}[1-9][0-9]?|SC22V|general|registro_pendiente)$/.test(creative)) return;
  return { channel, creative };
}

type Event = { visitId: string } & (
  { event: "view"; focus?: string; channel?: string; creative?: string; experiment?: "monthly-offer" } |
  { event: "guideOpened" | "guideStarted" | "guideSubmitted" } |
  { event: "select"; plan: CoachingPlanId }
);
export function validEvent(body: unknown): body is Event {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const { visitId, event, plan } = body as Record<string, unknown>;
  if (typeof visitId !== "string" || !uuid.test(visitId)) return false;
  if (event === "view") {
    const size = Object.keys(body).length;
    if (size === 2) return true;
    const { focus, experiment } = body as Record<string, unknown>;
    const origin = campaignOrigin(body);
    if (!origin || typeof focus !== "string" || !["gluteos", "casa", "gym", "progreso", "seguimiento"].includes(focus)) return false;
    if (size === 5) return true;
    return size === 6 && experiment === "monthly-offer" && origin.channel === "meta" && monthlyAds.has(origin.creative);
  }
  if (event === "guideOpened" || event === "guideStarted" || event === "guideSubmitted") {
    return Object.keys(body).length === 2;
  }
  return event === "select" && Object.keys(body).length === 3 &&
    typeof plan === "string" && Object.hasOwn(COACHING_PLANS, plan);
}

export async function recordEvent(event: Event, now = new Date()): Promise<Variant | { variant: Variant; layout: Layout } | null> {
  const { offer, today } = period(now);
  if (event.event === "view") {
    const { stage, active, challenger, since } = await dailyReview(offer, today);
    const variant = stage === "testing" && challenger && randomInt(2) ? challenger : active;
    const experiment = offer === "presale" && event.experiment === "monthly-offer";
    // El reparto es independiente de la ronda de textos. Solo se asigna al insertar una visita nueva.
    const layout = experiment ? (parseInt(hash("monthly-offer:" + event.visitId.toLowerCase())[0]!, 16) < 8 ? "sample" : "offer") : undefined;
    const record = await ConversionVisit.findOneAndUpdate(
      { _id: visitKey(event.visitId, offer, since) },
      { $setOnInsert: { day: today, offer, since, variant, layout,
        focus: event.focus, channel: event.channel, creative: event.creative } },
      { upsert: true, new: true, runValidators: true, projection: { variant: 1, layout: 1 } },
    ).lean();
    return experiment && record.layout ? { variant: record.variant, layout: record.layout } : record.variant;
  }

  const current = await latest(offer, today);
  if (!current) return null;
  const _id = visitKey(event.visitId, offer, current.decision.since);
  if (event.event !== "select") {
    const flags = { guideOpened: true, ...(event.event !== "guideOpened" ? { guideStarted: true } : {}),
      ...(event.event === "guideSubmitted" ? { guideSubmitted: true } : {}) };
    const visit = await ConversionVisit.findOneAndUpdate({ _id }, { $set: flags }, { projection: { variant: 1 } }).lean();
    return visit?.variant ?? null;
  }
  const saved = await ConversionVisit.findOneAndUpdate(
    { _id, selectedPlan: { $exists: false } }, { $set: { selectedPlan: event.plan } },
    { new: true, projection: { variant: 1 } },
  ).lean();
  return saved?.variant ?? (await ConversionVisit.findById(_id, "variant").lean())?.variant ?? null;
}

// El ciclo de vida de la función se extiende solo para la métrica. Ningún error
// de telemetría puede alterar, retrasar o invalidar la respuesta de PayPhone.
function background(operation: () => Promise<void>) {
  const failed = () => console.warn("[Conversion] Métrica no registrada");
  const task = operation().catch(failed);
  try { waitUntil(task); } catch { failed(); }
  return task;
}

export function trackCheckout(id: unknown, transaction: string, isPresale: boolean) {
  if (process.env.VERCEL_ENV !== "production" || typeof id !== "string" || !uuid.test(id) || !directId.test(transaction)) return;
  return background(async () => {
    const { offer, today } = period(new Date());
    if ((offer === "presale") !== isPresale) return;
    const current = await latest(offer, today);
    if (!current) return;
    // Varios intentos siguen contando como un solo inicio. Cualquiera puede confirmarse.
    await ConversionVisit.updateOne(
      { _id: visitKey(id, offer, current.decision.since), purchased: { $ne: true } },
      { $addToSet: { attempts: hash(transaction) } },
    );
  });
}

export function trackPurchase(transaction: unknown) {
  if (process.env.VERCEL_ENV !== "production" || typeof transaction !== "string" || !directId.test(transaction)) return;
  background(async () => {
    await ConversionVisit.updateOne(
      { attempts: hash(transaction), purchased: { $ne: true } },
      { $set: { purchased: true } },
    );
  });
}
