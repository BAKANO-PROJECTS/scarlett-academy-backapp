import crypto from "crypto";
import { User } from "../models/User";
import { CoachingIntake, type ICoachingIntake } from "../models/CoachingIntake";
import { COACHING_PLANS } from "../config/coaching";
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

  const paidEmails = new Set(
    (await CoachingIntake.distinct("basics.email", { status: "paid" })) as string[],
  );
  // La compra directa puede estar aprobada aun cuando falta el cuestionario.
  const activeEmails = await User.distinct("email", {
    email: { $in: candidates.map(i => i.basics.email) }, accessSource: "payment", accessUntil: { $gt: now },
  });
  activeEmails.forEach(email => paidEmails.add(email));
  const { presale, plans } = await listPlans();
  const annualPresale = presale.active && Boolean(presale.prices.annual);
  const annual = plans.find((p) => p.id === "annual")!;
  const presaleOnly = presale.onlyPresale && annual.isPresale
    ? { price: annual.price, regular: annual.regularPrice, until: dateLabel(new Date(presale.deadline)) }
    : null;
  const front = resolveFrontendUrl(process.env.FRONTEND_URL);
  const seen = new Set<string>();
  const result = { sent: 0, skipped: 0, failed: 0 };

  for (const intake of candidates) {
    const email = intake.basics.email;
    if (seen.has(email) || paidEmails.has(email)) { result.skipped++; continue; }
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
      planName: COACHING_PLANS[intake.suggestedPlan].name,
      coupon: coupon ? { code: coupon.code, percent: coupon.percent, validUntil: dateLabel(coupon.validUntil) } : null,
      annualPresale,
      presaleOnly,
    });
    const ctaUrl = `${front}/asesorias?f=${id}&t=${token}${coupon ? `&cupon=${coupon.code}` : ""}`;
    const unsubscribeUrl = `${apiBaseUrl}/coaching/intakes/${id}/baja?t=${token}`;

    try {
      await sendCoachingFollowUpEmail({ to: email, copy, ctaUrl, unsubscribeUrl, day });
      intake.followUp.lastDay = day;
      intake.followUp.lastSentAt = now;
      await intake.save();
      result.sent++;
    } catch (error) {
      console.error(`[FollowUp] día ${day} a ${email} falló:`, error);
      result.failed++;
    }
  }
  return result;
}
