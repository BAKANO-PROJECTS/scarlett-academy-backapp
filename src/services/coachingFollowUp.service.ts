import { COACHING_PLANS } from "../config/coaching";
import { PresaleReminder } from "../models/PresaleReminder";
import { REPLY_TO } from "../config/presaleReminders";
import crypto from "crypto";
import { User } from "../models/User";
import { CoachingIntake, type ICoachingIntake } from "../models/CoachingIntake";
import { resolveFrontendUrl } from "../config/environments";
import {
  FOLLOW_UP_DAYS,
  couponCode,
  followUpCopy,
  followUpDay,
  tierForDay,
  tierValidUntil,
} from "../config/coachingFollowUp";
import { sendCoachingFollowUpEmail } from "../helpers/email.helper";
import { activeCoupon, listPlans } from "./coaching.service";

const DAY_MS = 86_400_000;

function dateLabel(d: Date) {
  return d.toLocaleDateString("es-EC", { day: "numeric", month: "long", timeZone: "America/Guayaquil" });
}

/** Crea el cupón del tramo si todavía no existe. */
function ensureTierCoupon(intake: ICoachingIntake, day: number) {
  const tier = tierForDay(day);
  if (!tier) return;
  if (intake.followUp.coupons.some((c) => c.percent === tier.percent)) return;
  intake.followUp.coupons.push({
    code: couponCode(intake.basics.name, crypto.randomBytes(3).toString("hex").slice(0, 4)),
    percent: tier.percent,
    validUntil: tierValidUntil(intake.createdAt, tier.toDay),
  });
}

/**
 * Corre una vez al día (cron de Vercel). Manda el correo del día a cada
 * formulario sin pagar, uno por correo electrónico (el más reciente), y se
 * detiene si ya compró con otro formulario o pidió no recibir más.
 */
export async function runDailyFollowUp(apiBaseUrl: string, now = new Date()) {
  const since = new Date(now.getTime() - (FOLLOW_UP_DAYS + 1) * DAY_MS);
  const candidates = await CoachingIntake.find({
    status: { $ne: "paid" },
    createdAt: { $gte: since },
    "followUp.token": { $exists: true },
    "followUp.unsubscribedAt": null,
  }).sort({ createdAt: -1 });

  const skipEmails = new Set(
    (await CoachingIntake.distinct("basics.email", { status: "paid" })) as string[],
  );
  // La compra directa puede estar aprobada aun cuando falta el cuestionario.
  const emails = { $in: candidates.map(i => i.basics.email) };
  // No solapar con avisos de preventa ni reactivar una baja por otro formulario.
  const [active, reminders, unsubscribed] = await Promise.all([
    User.distinct("email", { email: emails, accessSource: "payment", accessUntil: { $gt: now } }),
    PresaleReminder.distinct("email", { email: emails }),
    CoachingIntake.distinct("basics.email", { "basics.email": emails, "followUp.unsubscribedAt": { $ne: null } }),
  ]);
  for (const email of [...active, ...reminders, ...unsubscribed]) skipEmails.add(email);
  const { presale, plans: catalog } = await listPlans(now);
  const plans = catalog.map(plan => ({ ...plan, name: COACHING_PLANS[plan.id].brand }));
  const offers = plans.filter(p => p.available && p.isPresale);
  const presaleOnly = presale.onlyPresale
    ? { offers, until: dateLabel(new Date(presale.deadline)) }
    : null;
  if (!plans.some(p => p.available)) return { sent: 0, skipped: candidates.length, failed: 0 };
  const front = resolveFrontendUrl(process.env.FRONTEND_URL);
  const seen = new Set<string>();
  const result = { sent: 0, skipped: 0, failed: 0 };

  for (const intake of candidates) {
    const email = intake.basics.email;
    if (seen.has(email) || skipEmails.has(email)) { result.skipped++; continue; }
    seen.add(email);

    const day = followUpDay(intake.createdAt, now);
    if (day < 1 || day > FOLLOW_UP_DAYS || intake.followUp.lastDay >= day) { result.skipped++; continue; }

    if (!presaleOnly) ensureTierCoupon(intake, day);
    const coupon = presaleOnly ? null : activeCoupon(intake, now);
    const id = String(intake._id);
    const token = intake.followUp.token;
    const copy = followUpCopy(day, {
      firstName: intake.basics.name.trim().split(/\s+/)[0] || "",
      answers: intake.answers,
      planName: plans.find(p => p.id === intake.suggestedPlan && p.available)?.name ?? offers[0]?.name ?? "",
      coupon: coupon ? { code: coupon.code, percent: coupon.percent, validUntil: dateLabel(coupon.validUntil) } : null,
      hasPresale: offers.length > 0,
      presaleOnly,
    });
    const ctaUrl = `${front}/asesorias?f=${id}&t=${token}${coupon ? `&cupon=${coupon.code}` : ""}`;
    const unsubscribeUrl = `${apiBaseUrl}/coaching/intakes/${id}/baja?t=${token}`;

    try {
      // La baja puede llegar después de seleccionar los formularios del día.
      if (!await CoachingIntake.exists({ _id: id, status: { $ne: "paid" }, "followUp.unsubscribedAt": null })) {
        result.skipped++;
        continue;
      }
      await sendCoachingFollowUpEmail({ to: email, copy, ctaUrl, unsubscribeUrl, day,
        replyTo: process.env.GUIDANCE_REPLY_SECRET ? REPLY_TO : undefined });
      intake.followUp.lastDay = day;
      intake.followUp.lastSentAt = now;
      await intake.save();
      result.sent++;
    } catch {
      console.error(`[FollowUp] Falló el envío del día ${day}`);
      result.failed++;
    }
  }
  return result;
}
