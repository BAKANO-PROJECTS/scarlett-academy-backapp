import { memberWelcome } from "./coaching/welcome";
import { pendingIntake } from "./coaching/direct";
export { checkoutDirect, completePaidIntake } from "./coaching/direct";
import { sendMilestone } from "./metaPixel.service";
import crypto from "crypto";
import { Types } from "mongoose";
import { User } from "../models/User";
import { CustomError } from "../errors/customError.error";
import { CoachingIntake, type ICoachingIntake } from "../models/CoachingIntake";
import {
  COACHING_PLANS,
  TERMS_VERSION,
  computeAlerts,
  computeArchetype,
  suggestPlan,
  type CoachingPlanId,
} from "../config/coaching";
import { prepareRetoPaymentBox } from "./payment/prepare";
import { TRIAL_DAYS, TRIAL_VERIFY_AMOUNT } from "../config/trial";
import { plansForIntakes } from "./trainingPlan.service";
import { PLAN_IDS, listPlans } from "./coaching/pricing";
import { parseAnswers, parseBasics } from "./coaching/intakeForm";
import { unsubscribeEmail } from "./presaleReminders.service";

// Precios, validación del formulario y acceso tras el pago viven en ./coaching/*;
// se re-exportan aquí para que los imports existentes sigan funcionando.
export { getPrices, listPlans, updatePrices } from "./coaching/pricing";
export { grantCoachingAccess, markIntakePaid } from "./coaching/access";

export async function submitIntake(body: unknown) {
  if ((await listPlans()).presale.active) {
    throw new CustomError("Elige tu plan y completa el pago antes de responder el cuestionario.", 409);
  }
  const b = (body ?? {}) as Record<string, unknown>;
  const basics = parseBasics(b.basics);
  const answers = parseAnswers(b.answers);
  const intake = await CoachingIntake.create({
    basics,
    answers,
    alerts: computeAlerts(answers),
    suggestedPlan: suggestPlan(answers),
    archetype: computeArchetype(answers, basics.age),
    followUp: { token: crypto.randomBytes(16).toString("hex"), lastDay: 0, coupons: [] },
  });
  await sendMilestone("CompleteRegistration", intake.id as string, basics.email, "/asesorias");
  // El arquetipo y las alertas son internos: a la clienta solo le llega el plan sugerido.
  return { intakeId: intake.id as string, suggestedPlan: intake.suggestedPlan };
}

/** Cupón vigente de la clienta (el más reciente que no venció). */
export function activeCoupon(intake: ICoachingIntake, now = new Date()) {
  const coupons = intake.followUp?.coupons ?? [];
  return [...coupons].reverse().find((c) => c.validUntil > now) ?? null;
}

/** Precio con cupón: no se suma a un plan que ya está en preventa. */
function priceWithCoupon(p: { price: number; isPresale: boolean }, percent: number | null) {
  if (!percent || p.isPresale) return { amount: p.price, discounted: false };
  return { amount: Math.round(p.price * (100 - percent)) / 100, discounted: true };
}

function checkToken(intake: ICoachingIntake | null, token: unknown): ICoachingIntake {
  if (!intake || typeof token !== "string" || !intake.followUp?.token) throw new CustomError("Enlace no válido", 404);
  const a = Buffer.from(intake.followUp.token);
  const b = Buffer.from(token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new CustomError("Enlace no válido", 404);
  return intake;
}

/** Retomar el plan desde un correo de seguimiento. */
export async function resume(intakeId: string, token: unknown) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Enlace no válido", 404);
  const intake = checkToken(await CoachingIntake.findById(intakeId), token);
  if (intake.status === "paid") throw new CustomError("Este formulario ya tiene un pago aprobado", 409);
  const coupon = activeCoupon(intake);
  return {
    intakeId: String(intake._id),
    name: intake.basics.name,
    suggestedPlan: intake.suggestedPlan,
    coupon: coupon ? { code: coupon.code, percent: coupon.percent, validUntil: coupon.validUntil.toISOString() } : null,
  };
}

export async function unsubscribe(intakeId: string, token: unknown) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Enlace no válido", 404);
  const intake = checkToken(await CoachingIntake.findById(intakeId), token);
  await unsubscribeEmail(intake.basics.email, intake.followUp.unsubscribedAt ?? new Date());
}

export async function checkout(intakeId: string, planInput: unknown, acceptedTerms: unknown, origin?: string, couponInput?: unknown, acceptedRecurring?: unknown, ip?: string, trial = false, expectedPrice?: unknown) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Formulario no encontrado", 404);
  if (!PLAN_IDS.includes(planInput as CoachingPlanId)) throw new CustomError("Plan inválido", 400);
  const plan = planInput as CoachingPlanId;
  const intake = await CoachingIntake.findById(intakeId);
  if (!intake) throw new CustomError("Formulario no encontrado", 404);
  if (intake.status === "paid") throw new CustomError("Este formulario ya tiene un pago aprobado", 409);
  if (acceptedTerms !== true) throw new CustomError("Acepta los términos y condiciones para continuar", 400);
  // Consentimiento explícito y aparte para guardar la tarjeta y renovar (lo exige Payphone).
  if (acceptedRecurring !== true) throw new CustomError("Autoriza la renovación automática para continuar", 400);

  let coupon: ReturnType<typeof activeCoupon> = null;
  if (typeof couponInput === "string" && couponInput.trim()) {
    coupon = activeCoupon(intake);
    // Único e intransferible: tiene que ser el cupón vigente de este mismo formulario.
    if (!coupon || coupon.code !== couponInput.trim().toUpperCase()) {
      throw new CustomError("Este cupón venció o no corresponde a tu formulario", 400);
    }
  }
  const { plans, trialDays } = await listPlans();
  const selected = plans.find((p) => p.id === plan);
  if (!selected?.available) {
    throw new CustomError("Este plan no está disponible. Elige otro plan.", 400);
  }
  const { amount, discounted } = priceWithCoupon(selected, coupon?.percent ?? null);
  // Las pestañas antiguas de la preventa anual no enviaban expectedPrice.
  const legacyAnnual = expectedPrice === undefined && selected.isPresale && plan === "annual" && amount === 297;
  if (!legacyAnnual && expectedPrice !== amount) {
    throw new CustomError("La oferta cambió. Actualiza el precio antes de continuar.", 409);
  }
  if (trial) {
    if (!trialDays) throw new CustomError("La preventa requiere el pago completo. Actualiza la página para continuar.", 409);
    // Una prueba por persona: el correo es lo que la identifica.
    const existing = await User.findOne({ email: intake.basics.email.toLowerCase().trim() }).select("trialUsedAt");
    if (existing?.trialUsedAt) {
      throw new CustomError("Ya usaste tu prueba gratis con este correo. Puedes empezar tu plan directamente.", 400);
    }
  }
  const [name, ...rest] = intake.basics.name.split(/\s+/);
  const planRef = `Asesoria ${COACHING_PLANS[plan].name}${discounted ? ` -${coupon!.percent}%` : ""}`;
  const box = await prepareRetoPaymentBox(
    { email: intake.basics.email, name, lastName: rest.join(" ") || "-" },
    origin,
    trial
      ? {
          plan,
          amount: TRIAL_VERIFY_AMOUNT,
          accessMonths: 0,
          isPresale: false,
          reference: `Verificacion de tarjeta (se anula hoy) - prueba ${TRIAL_DAYS} dias ${planRef}`,
          trialPriceCents: Math.round(amount * 100),
        }
      : {
          plan,
          amount,
          accessMonths: COACHING_PLANS[plan].months,
          bonusDays: selected.bonusDays,
          isPresale: selected.isPresale,
          reference: `${planRef} - Scarlett Cordova`,
        },
  );

  intake.chosenPlan = plan;
  intake.status = "checkout";
  intake.termsAcceptedAt = new Date();
  intake.termsVersion = TERMS_VERSION;
  intake.recurringConsentAt = new Date();
  intake.recurringConsentIp = ip ?? null;
  intake.clientTransactionId = box.clientTransactionId;
  intake.couponUsed = discounted ? coupon!.code : null;
  intake.user = new Types.ObjectId(box.userId);
  await intake.save();

  const { userId: _userId, ...config } = box;
  return config;
}

// ---------- Admin ----------

export async function listIntakes(query: { status?: string; alerts?: string }) {
  const filter: Record<string, unknown> = {};
  if (query.status && ["submitted", "checkout", "paid"].includes(query.status)) filter.status = query.status;
  if (query.alerts === "true") filter["alerts.0"] = { $exists: true };
  const found = await CoachingIntake.find(filter).sort({ createdAt: -1 }).limit(500).lean();
  const plans = await plansForIntakes(found.map((i) => i._id as Types.ObjectId));
  return { intakes: found.map((i) => ({ ...i, plan: plans.get(String(i._id)) ?? null })) };
}

export async function setReviewed(id: string, reviewed: boolean) {
  if (!Types.ObjectId.isValid(id)) throw new CustomError("Formulario no encontrado", 404);
  const intake = await CoachingIntake.findByIdAndUpdate(
    id,
    { reviewedAt: reviewed ? new Date() : null },
    { new: true },
  ).lean();
  if (!intake) throw new CustomError("Formulario no encontrado", 404);
  return { intake };
}

/** "Mi asesoría": el formulario más reciente de la clienta con sesión. */
export async function mine(userId: string) {
  const user = await User.findById(userId).lean();
  if (!user) throw new CustomError("Usuario no encontrado", 404);
  const intake = await CoachingIntake.findOne({
    $or: [{ user: user._id }, { "basics.email": user.email }],
  }).sort({ paidAt: -1, createdAt: -1 }).lean();
  const [pending, welcome] = await Promise.all([
    pendingIntake(userId, user.email, user.accessUntil),
    memberWelcome(userId, user),
  ]);
  return {
    name: user.name,
    accessUntil: user.accessUntil,
    pendingIntake: pending,
    welcome,
    intake: intake && {
      status: intake.status,
      plan: intake.chosenPlan ? COACHING_PLANS[intake.chosenPlan].name : null,
      suggestedPlan: COACHING_PLANS[intake.suggestedPlan].name,
      paidAt: intake.paidAt,
      reviewed: Boolean(intake.reviewedAt),
      createdAt: intake.createdAt,
      answers: { goal: intake.answers.goal, place: intake.answers.place, days: intake.answers.days, daysPerWeek: intake.answers.daysPerWeek },
    },
  };
}
