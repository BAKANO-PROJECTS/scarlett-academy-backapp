import crypto from "crypto";
import { Types } from "mongoose";
import { User } from "../models/User";
import type { IPayment } from "../models/Payment";
import { resolveFrontendUrl } from "../config/environments";
import { sendPurchaseEvent } from "./metaPixel.service";
import { CustomError } from "../errors/customError.error";
import { CoachingIntake, type ICoachingIntake } from "../models/CoachingIntake";
import { Setting } from "../models/Setting";
import {
  COACHING_PLANS,
  DEFAULT_PRESALE,
  OPTIONS,
  TERMS_VERSION,
  computeAlerts,
  computeArchetype,
  needsInjuryDescription,
  suggestPlan,
  type CoachingAnswers,
  type CoachingPlanId,
} from "../config/coaching";
import { prepareRetoPaymentBox } from "./payment.service";
import { ensurePlanForIntake, plansForIntakes } from "./trainingPlan.service";
import { sendCoachingIntakePaidEmail, sendCoachingWelcomeEmail } from "../helpers/email.helper";

const PRICES_KEY = "coachingPrices";
const PLAN_IDS = Object.keys(COACHING_PLANS) as CoachingPlanId[];

type Prices = Record<CoachingPlanId, number>;
interface PriceSettings {
  regular: Prices;
  presale: { deadline: string; prices: Partial<Prices>; onlyPresale?: boolean };
}

async function getPriceSettings(): Promise<PriceSettings> {
  const stored = (await Setting.findOne({ key: PRICES_KEY }).lean())?.value as Partial<PriceSettings> | undefined;
  return {
    regular: Object.fromEntries(
      PLAN_IDS.map((id) => [id, stored?.regular?.[id] ?? COACHING_PLANS[id].defaultPrice]),
    ) as Prices,
    presale: stored?.presale ?? DEFAULT_PRESALE,
  };
}

function presaleActive(settings: PriceSettings, now = new Date()): boolean {
  const deadline = new Date(settings.presale.deadline);
  return !Number.isNaN(deadline.getTime()) && now < deadline;
}

/** Precio que se cobra hoy: el de preventa si sigue vigente y el plan lo tiene. */
export async function getPrices(): Promise<Prices> {
  const settings = await getPriceSettings();
  const active = presaleActive(settings);
  return Object.fromEntries(
    PLAN_IDS.map((id) => [id, (active && settings.presale.prices[id]) || settings.regular[id]]),
  ) as Prices;
}

export async function listPlans() {
  const settings = await getPriceSettings();
  const active = presaleActive(settings);
  return {
    presale: {
      active,
      deadline: settings.presale.deadline,
      prices: settings.presale.prices,
      onlyPresale: active && (settings.presale.onlyPresale ?? DEFAULT_PRESALE.onlyPresale),
    },
    plans: PLAN_IDS.map((id) => {
      const presalePrice = active ? settings.presale.prices[id] : undefined;
      return {
        id,
        name: COACHING_PLANS[id].name,
        months: COACHING_PLANS[id].months,
        price: presalePrice || settings.regular[id],
        regularPrice: settings.regular[id],
        isPresale: Boolean(presalePrice),
        // En modo "solo preventa" los demás planes se muestran con su precio normal pero no se venden.
        available: !(active && (settings.presale.onlyPresale ?? DEFAULT_PRESALE.onlyPresale)) || Boolean(presalePrice),
      };
    }),
  };
}

function price(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 10000) throw new CustomError(`Precio inválido: ${label}`, 400);
  return Math.round(n * 100) / 100;
}

/** body: { regular: {monthly, semester, annual}, presale: { deadline, prices: {plan?: number} } } */
export async function updatePrices(input: unknown) {
  const body = (input ?? {}) as { regular?: Record<string, unknown>; presale?: { deadline?: unknown; prices?: Record<string, unknown>; onlyPresale?: unknown } };
  const regular = Object.fromEntries(
    PLAN_IDS.map((id) => [id, price(body.regular?.[id], COACHING_PLANS[id].name)]),
  ) as Prices;
  const deadline = new Date(String(body.presale?.deadline ?? ""));
  if (Number.isNaN(deadline.getTime())) throw new CustomError("Fecha de fin de preventa inválida", 400);
  const presalePrices: Partial<Prices> = {};
  for (const id of PLAN_IDS) {
    const raw = body.presale?.prices?.[id];
    if (raw === undefined || raw === null || raw === "") continue;
    presalePrices[id] = price(raw, `preventa ${COACHING_PLANS[id].name}`);
  }
  await Setting.findOneAndUpdate(
    { key: PRICES_KEY },
    { value: { regular, presale: { deadline: deadline.toISOString(), prices: presalePrices, onlyPresale: body.presale?.onlyPresale !== false } } },
    { upsert: true },
  );
  return listPlans();
}

// ---------- Validación del formulario (frontera de confianza) ----------

function text(value: unknown, field: string, max = 120): string {
  if (typeof value !== "string" || !value.trim()) throw new CustomError(`Falta ${field}`, 400);
  return value.trim().slice(0, max);
}

function num(value: unknown, field: string, min: number, max: number): number {
  const n = Number(typeof value === "string" ? value.replace(",", ".") : value);
  if (!Number.isFinite(n) || n < min || n > max) throw new CustomError(`${field} inválido`, 400);
  return n;
}

function pick<K extends keyof typeof OPTIONS>(key: K, value: unknown): (typeof OPTIONS)[K][number] {
  if (!(OPTIONS[key] as readonly unknown[]).includes(value)) throw new CustomError(`Respuesta inválida: ${key}`, 400);
  return value as (typeof OPTIONS)[K][number];
}

function parseBasics(raw: unknown) {
  const b = (raw ?? {}) as Record<string, unknown>;
  const email = text(b.email, "correo", 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CustomError("Correo inválido", 400);
  return {
    name: text(b.name, "nombre"),
    age: num(b.age, "Edad", 14, 99),
    heightCm: num(b.heightCm, "Estatura", 120, 230),
    weightKg: num(b.weightKg, "Peso", 30, 250),
    city: text(b.city, "ciudad"),
    country: text(b.country, "país"),
    whatsapp: text(b.whatsapp, "WhatsApp", 30),
    email,
  };
}

function parseAnswers(raw: unknown): CoachingAnswers {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(a.conditions) || a.conditions.length === 0) throw new CustomError("Responde la pregunta 5", 400);
  const conditions = [...new Set(a.conditions.map((c) => pick("conditions", c)))];
  if (conditions.includes("none") && conditions.length > 1) throw new CustomError("«Ninguna» no se combina con otras", 400);
  const answers: CoachingAnswers = {
    goal: pick("goal", a.goal),
    bodyResponse: pick("bodyResponse", a.bodyResponse),
    experience: pick("experience", a.experience),
    place: pick("place", a.place),
    days: pick("days", a.days),
    conditions,
    food: pick("food", a.food),
    blocker: pick("blocker", a.blocker),
    hasMedicalAuthorization: conditions.includes("pregnancy_postpartum") ? a.hasMedicalAuthorization === true : undefined,
  };
  if (conditions.includes("other")) answers.otherCondition = text(a.otherCondition, "cuál es la otra condición", 300);
  if (needsInjuryDescription(conditions)) answers.injuryDescription = text(a.injuryDescription, "la descripción de la lesión", 500);
  return answers;
}

export async function submitIntake(body: unknown) {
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
  // El arquetipo y las alertas son internos: a la clienta solo le llega el plan sugerido.
  return { intakeId: intake.id as string, suggestedPlan: intake.suggestedPlan };
}

/** Cupón vigente de la clienta (el más reciente que no venció). */
export function activeCoupon(intake: ICoachingIntake, now = new Date()) {
  const coupons = intake.followUp?.coupons ?? [];
  return [...coupons].reverse().find((c) => c.validUntil > now) ?? null;
}

/** Precio con cupón: no se suma a un plan que ya está en preventa. */
async function priceWithCoupon(plan: CoachingPlanId, percent: number | null) {
  const { plans } = await listPlans();
  const p = plans.find((x) => x.id === plan)!;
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
  if (!intake.followUp.unsubscribedAt) {
    intake.followUp.unsubscribedAt = new Date();
    await intake.save();
  }
}

export async function checkout(intakeId: string, planInput: unknown, acceptedTerms: unknown, origin?: string, couponInput?: unknown, acceptedRecurring?: unknown, ip?: string) {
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
  const { plans: available } = await listPlans();
  if (!available.find((p) => p.id === plan)?.available) {
    throw new CustomError("Por ahora solo está disponible la preventa del Anual VIP", 400);
  }
  const { amount, discounted } = await priceWithCoupon(plan, coupon?.percent ?? null);
  const [name, ...rest] = intake.basics.name.split(/\s+/);
  const box = await prepareRetoPaymentBox(
    { email: intake.basics.email, name, lastName: rest.join(" ") || "-" },
    origin,
    {
      plan,
      amount,
      accessMonths: COACHING_PLANS[plan].months,
      isPresale: false,
      reference: `Asesoria ${COACHING_PLANS[plan].name}${discounted ? ` -${coupon!.percent}%` : ""} - Scarlett Cordova`,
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

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

/**
 * Pago de asesoría aprobado: suma los meses al acceso y le escribe a la clienta.
 * A diferencia del reto, nunca cambia la contraseña de una cuenta que ya existe.
 * Con `alreadyApproved` (recarga de /pay-response) solo devuelve el estado.
 */
export async function grantCoachingAccess(payment: IPayment, alreadyApproved: boolean) {
  const user = await User.findById(payment.user);
  let emailSent = false;

  if (user && !alreadyApproved) {
    const now = new Date();
    const base = user.accessUntil && user.accessUntil > now ? user.accessUntil : now;
    user.accessUntil = addMonths(base, payment.accessMonths || 1);
    user.subscriptionStatus = "active";
    user.accessSource = "payment";
    await user.save();

    const loginUrl = `${resolveFrontendUrl(process.env.FRONTEND_URL)}/login`;
    try {
      await sendCoachingWelcomeEmail({
        to: user.email,
        name: user.name,
        plan: COACHING_PLANS[payment.plan as CoachingPlanId]?.name ?? "online",
        accessUntil: user.accessUntil!,
        password: payment.plainPassword,
        loginUrl,
      });
      emailSent = true;
    } catch (err) {
      console.error("[Coaching] Failed to send access email:", err);
    }

    sendPurchaseEvent({ email: user.email, value: payment.amount, currency: payment.currency || "USD", eventSourceUrl: process.env.FRONTEND_URL })
      .catch((err) => console.error("[MetaPixel] Purchase event failed:", err));
  }

  await markIntakePaid(payment.clientTransactionId).catch((err) =>
    console.error("[Coaching] Failed to mark intake as paid:", err),
  );
  // La Fase 1 queda armada apenas paga, para que Scarlett la vea (y la apruebe si tiene alertas).
  const paidIntake = await CoachingIntake.findOne({ clientTransactionId: payment.clientTransactionId });
  if (paidIntake) await ensurePlanForIntake(paidIntake).catch((err) => console.error("[Coaching] Failed to build plan:", err));

  return {
    isNewUser: payment.isNewUser,
    plainPassword: payment.plainPassword || undefined,
    emailSent,
    email: user?.email,
    accessUntil: user?.accessUntil ?? null,
  };
}

/** Lo llama la confirmación de Payphone. Idempotente: solo avisa la primera vez. */
export async function markIntakePaid(clientTransactionId: string) {
  const intake = await CoachingIntake.findOneAndUpdate(
    { clientTransactionId, status: { $ne: "paid" } },
    { status: "paid", paidAt: new Date() },
    { new: true },
  );
  if (!intake) return;
  const to = process.env.COACHING_NOTIFY_EMAIL;
  if (!to) return;
  await sendCoachingIntakePaidEmail({
    to,
    name: intake.basics.name,
    plan: COACHING_PLANS[intake.chosenPlan ?? intake.suggestedPlan].name,
    alerts: intake.alerts,
    archetype: intake.archetype,
    whatsapp: intake.basics.whatsapp,
    adminUrl: `${(process.env.FRONTEND_URL || "").replace(/\/$/, "")}/admin/asesorias`,
  }).catch((err) => console.error("[Coaching] Notify email failed:", err));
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
  return {
    name: user.name,
    accessUntil: user.accessUntil,
    intake: intake && {
      status: intake.status,
      plan: intake.chosenPlan ? COACHING_PLANS[intake.chosenPlan].name : null,
      suggestedPlan: COACHING_PLANS[intake.suggestedPlan].name,
      paidAt: intake.paidAt,
      reviewed: Boolean(intake.reviewedAt),
      createdAt: intake.createdAt,
      answers: { goal: intake.answers.goal, place: intake.answers.place, days: intake.answers.days },
    },
  };
}
