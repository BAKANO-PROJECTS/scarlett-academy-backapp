import { COACHING_PLANS, TERMS_VERSION, computeAlerts, computeArchetype, suggestPlan } from "../../config/coaching";
import { isOriginAllowed, resolveEnvironment } from "../../config/environments";
import { TRIAL_DAYS, TRIAL_VERIFY_AMOUNT } from "../../config/trial";
import { CustomError } from "../../errors/customError.error";
import { CoachingIntake } from "../../models/CoachingIntake";
import { Payment } from "../../models/Payment";
import { User } from "../../models/User";
import { sendMilestone } from "../metaPixel.service";
import { campaignOrigin } from "../conversion.service";
import { prepareRetoPaymentBox } from "../payment/prepare";
import { COUNTRY_CODES } from "../subscription/helpers";
import { ensurePlanForIntake } from "../trainingPlan.service";
import { notifyPaidIntake } from "./access";
import { parseAnswers, parseBasics } from "./intakeForm";
import { listPlans, PLAN_IDS } from "./pricing";
import { routineForCheckout } from "./routine";

function field(value: unknown, label: string, max = 120) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max || /[\r\n]/.test(value)) {
    throw new CustomError(`Revisa el campo ${label}`, 400);
  }
  return value.trim();
}

/** La oferta y su importe se verifican antes de crear el pago, sin inventar respuestas. */
export async function checkoutDirect(body: unknown, requestOrigin?: string, ip?: string, measureMeta?: boolean) {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.plan !== "string" || !Object.hasOwn(COACHING_PLANS, b.plan) || typeof b.trial !== "boolean") throw new CustomError("Opción de pago inválida", 400);
  if (b.acceptedTerms !== true || b.acceptedRecurring !== true) {
    throw new CustomError("Acepta los términos y la renovación automática para pagar", 400);
  }
  const email = field(b.email, "correo", 160).toLowerCase();
  const name = field(b.name, "nombre");
  const country = field(b.country, "país");
  const city = field(b.city, "ciudad");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CustomError("Correo inválido", 400);
  if (!Object.hasOwn(COUNTRY_CODES, country)) throw new CustomError("Selecciona un país válido", 400);

  let origin: string;
  try { origin = new URL(requestOrigin ?? "").origin; }
  catch { throw new CustomError("Origen de pago inválido", 403); }
  const test = resolveEnvironment(origin) === "test";
  if (!isOriginAllowed(origin) || (!test && !["https://scarlettcordova.com", "https://www.scarlettcordova.com"].includes(origin))) {
    throw new CustomError("Origen de pago no permitido", 403);
  }
  if (test && process.env.VERCEL_ENV === "production") {
    throw new CustomError("Los pagos de prueba requieren un servidor de pruebas", 403);
  }
  if (test && (!process.env.PAYPHONE_TEST_TOKEN || !process.env.PAYPHONE_TEST_STORE_ID)) {
    throw new CustomError("Pagos de prueba no configurados", 503);
  }

  const { plans, trialDays } = await listPlans();
  if (b.trial && !trialDays) {
    throw new CustomError("La preventa requiere el pago completo. Actualiza la página para continuar.", 409);
  }
  const plan = plans.find(p => p.id === b.plan);
  if (!plan?.available || plan.price !== b.expectedPrice || !Number.isFinite(plan.price) || plan.price <= 0 ||
      (b.expectedBonusDays !== undefined && b.expectedBonusDays !== plan.bonusDays)) {
    throw new CustomError("La oferta cambió. Actualiza el precio antes de continuar.", 409);
  }
  const existing = await User.findOne({ email }).select("accessUntil trialUsedAt isVerified role subscriptionStatus");
  const now = new Date();
  if (existing && (!existing.isVerified || existing.role !== "user" ||
      (existing.accessUntil ? existing.accessUntil > now : existing.subscriptionStatus === "active"))) {
    throw new CustomError("Revisa tu acceso en Mi cuenta antes de volver a pagar.", 409);
  }
  if (b.trial && existing?.trialUsedAt) throw new CustomError("Ya usaste tu prueba. Puedes pagar tu plan directamente.", 400);

  const [first, ...rest] = name.split(/\s+/);
  const routine = b.routineReference === undefined ? undefined :
    await routineForCheckout(b.routineReference, email, b.completedFirst);
  const { userId: _userId, ...box } = await prepareRetoPaymentBox(
    { name: first, lastName: rest.join(" ") || "-", email },
    origin,
    {
      plan: plan.id,
      amount: b.trial ? TRIAL_VERIFY_AMOUNT : plan.price,
      accessMonths: b.trial ? 0 : plan.months,
      bonusDays: b.trial ? 0 : plan.bonusDays,
      trialPriceCents: b.trial ? Math.round(plan.price * 100) : undefined,
      isPresale: plan.isPresale,
      reference: b.trial ? `Verificación de tarjeta · Prueba de ${TRIAL_DAYS} días · ${COACHING_PLANS[plan.id].brand}`
        : `Lett’S · ${COACHING_PLANS[plan.id].brand}`,
      coachingCheckout: {
        ...(routine ? { routine } : {}),
        basics: { name, city, country },
        termsAcceptedAt: now,
        termsVersion: TERMS_VERSION,
        measureMeta,
        ...(b.checkoutFollowUp === true && !test && !b.trial ? { checkoutFollowUp: true } : {}),
        origin: measureMeta ? campaignOrigin(b.origin) : undefined,
        recurringConsentAt: now,
        recurringConsentIp: ip ?? null,
      },
    },
  );
  return box;
}

/** Los cobros de renovación no llevan coachingCheckout ni generan otra evaluación. */
function latestDirectPayment(userId: string) {
  return Payment.findOne({
    user: userId, status: "approved", plan: { $in: PLAN_IDS }, "coachingCheckout.termsAcceptedAt": { $exists: true },
  }).sort({ createdAt: -1 }).select("user plan clientTransactionId environment coachingCheckout updatedAt").lean();
}

export async function pendingIntake(userId: string, email: string, accessUntil: Date | null) {
  if (!accessUntil || accessUntil <= new Date()) return null;
  const payment = await latestDirectPayment(userId);
  if (!payment?.coachingCheckout || await CoachingIntake.exists({ _id: payment._id })) return null;
  return { name: payment.coachingCheckout.basics.name, city: payment.coachingCheckout.basics.city,
    country: payment.coachingCheckout.basics.country, email,
    ...(payment.coachingCheckout.routine ? { routine: payment.coachingCheckout.routine } : {}) };
}

export async function completePaidIntake(userId: string, body: unknown) {
  const user = await User.findById(userId).select("email accessUntil");
  if (!user?.accessUntil || user.accessUntil <= new Date()) throw new CustomError("Tu acceso no está activo", 403);
  const payment = await latestDirectPayment(userId);
  if (!payment?.coachingCheckout) throw new CustomError("No hay una compra pendiente de cuestionario", 409);
  const key = { _id: payment._id, user: payment.user, clientTransactionId: payment.clientTransactionId };
  const result = { intakeId: String(payment._id) };
  if (await CoachingIntake.exists(key)) return result;

  const b = (body ?? {}) as Record<string, unknown>;
  const { basics: contact, routine: _routine, checkoutFollowUp: _checkoutFollowUp, ...consent } = payment.coachingCheckout;
  const basics = parseBasics({ ...(b.basics as object), ...contact, email: user.email });
  const answers = parseAnswers(b.answers);
  let intake;
  try {
    // Reutilizar el _id del pago aprovecha la unicidad nativa, incluso con dos pestañas.
    intake = await CoachingIntake.create({
      ...key, ...consent, status: "paid", paidAt: payment.updatedAt, chosenPlan: payment.plan,
      basics, answers, alerts: computeAlerts(answers), suggestedPlan: suggestPlan(answers),
      archetype: computeArchetype(answers, basics.age),
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000 && await CoachingIntake.exists(key)) return result;
    throw err;
  }
  await Promise.all([
    ensurePlanForIntake(intake).catch(() => console.error("[Coaching] Fase pendiente de generación")),
    notifyPaidIntake(intake, "https://scarlettcordova.com"),
    payment.environment === "prod"
      ? sendMilestone("CompleteRegistration", result.intakeId, user.email, "/")
      : undefined,
  ]);
  return result;
}
