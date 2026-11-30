import crypto from "crypto";
import { Types } from "mongoose";
import { User } from "../models/User";
import type { IPayment } from "../models/Payment";
import { hashPassword } from "../helpers/password.helper";
import { sendPaymentAccessEmail, sendPaymentWelcomeEmail } from "../helpers/email.helper";
import { resolveFrontendUrl } from "../config/environments";
import { sendPurchaseEvent } from "./metaPixel.service";
import { CustomError } from "../errors/customError.error";
import { CoachingIntake } from "../models/CoachingIntake";
import { Setting } from "../models/Setting";
import {
  COACHING_PLANS,
  OPTIONS,
  computeAlerts,
  computeArchetype,
  needsInjuryDescription,
  suggestPlan,
  type CoachingAnswers,
  type CoachingPlanId,
} from "../config/coaching";
import { prepareRetoPaymentBox } from "./payment.service";
import { sendCoachingIntakePaidEmail } from "../helpers/email.helper";

const PRICES_KEY = "coachingPrices";
const PLAN_IDS = Object.keys(COACHING_PLANS) as CoachingPlanId[];

type Prices = Record<CoachingPlanId, number>;

export async function getPrices(): Promise<Prices> {
  const stored = (await Setting.findOne({ key: PRICES_KEY }).lean())?.value as Partial<Prices> | undefined;
  return Object.fromEntries(
    PLAN_IDS.map((id) => [id, stored?.[id] ?? COACHING_PLANS[id].defaultPrice]),
  ) as Prices;
}

export async function listPlans() {
  const prices = await getPrices();
  return PLAN_IDS.map((id) => ({ id, name: COACHING_PLANS[id].name, months: COACHING_PLANS[id].months, price: prices[id] }));
}

export async function updatePrices(input: unknown) {
  const body = (input ?? {}) as Record<string, unknown>;
  const prices = {} as Prices;
  for (const id of PLAN_IDS) {
    const value = Number(body[id]);
    if (!Number.isFinite(value) || value < 1 || value > 10000) {
      throw new CustomError(`Precio inválido para ${COACHING_PLANS[id].name}`, 400);
    }
    prices[id] = Math.round(value * 100) / 100;
  }
  await Setting.findOneAndUpdate({ key: PRICES_KEY }, { value: prices }, { upsert: true });
  return listPlans();
}

// ---------- Validación del formulario (frontera de confianza) ----------

function text(value: unknown, field: string, max = 120): string {
  if (typeof value !== "string" || !value.trim()) throw new CustomError(`Falta ${field}`, 400);
  return value.trim().slice(0, max);
}

function num(value: unknown, field: string, min: number, max: number): number {
  const n = Number(value);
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
  });
  // El arquetipo y las alertas son internos: a la clienta solo le llega el plan sugerido.
  return { intakeId: intake.id as string, suggestedPlan: intake.suggestedPlan };
}

export async function checkout(intakeId: string, planInput: unknown, origin?: string) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Formulario no encontrado", 404);
  if (!PLAN_IDS.includes(planInput as CoachingPlanId)) throw new CustomError("Plan inválido", 400);
  const plan = planInput as CoachingPlanId;
  const intake = await CoachingIntake.findById(intakeId);
  if (!intake) throw new CustomError("Formulario no encontrado", 404);
  if (intake.status === "paid") throw new CustomError("Este formulario ya tiene un pago aprobado", 409);

  const prices = await getPrices();
  const [name, ...rest] = intake.basics.name.split(/\s+/);
  const member = await ensureMember(intake.basics);
  const box = await prepareRetoPaymentBox(
    { email: intake.basics.email, name, lastName: rest.join(" ") || "-" },
    origin,
    {
      plan,
      amount: prices[plan],
      accessMonths: COACHING_PLANS[plan].months,
      isPresale: false,
      reference: `Asesoria ${COACHING_PLANS[plan].name} - Scarlett Cordova`,
      member,
    },
  );

  intake.chosenPlan = plan;
  intake.status = "checkout";
  intake.clientTransactionId = box.clientTransactionId;
  intake.user = new Types.ObjectId(box.userId);
  await intake.save();

  const { userId: _userId, ...config } = box;
  return config;
}

// ---------- Cuenta (colección compartida con metodosk.ec) ----------

/*
 * La colección `users` es la misma que usa metodosk-backapp. Por eso se escribe
 * directo en la colección y con la forma de sus alumnas (role "member"): el
 * modelo User de este repo exige campos que esas cuentas no tienen, y guardarlo
 * con él rompería la cuenta o le cambiaría la contraseña a una alumna existente.
 */
async function ensureMember(basics: { email: string; name: string; whatsapp: string }) {
  const email = basics.email.toLowerCase().trim();
  const existing = await User.collection.findOne({ email }, { projection: { _id: 1 } });
  if (existing) return { userId: String(existing._id), isNew: false, plainPassword: null };

  const plainPassword = crypto.randomBytes(8).toString("hex");
  const [name, ...rest] = basics.name.trim().split(/\s+/);
  const now = new Date();
  const { insertedId } = await User.collection.insertOne({
    email,
    name: basics.name.trim(),
    lastName: rest.join(" ") || name,
    phone: basics.whatsapp,
    password: await hashPassword(plainPassword),
    role: "member",
    isVerified: true,
    mustChangePassword: true,
    challenges: [],
    accessUntil: null,
    subscriptionStatus: "none",
    // No compró el reto: que la tanda diaria de metodosk no le mande sus implementos.
    recursosEnviados: now,
    createdAt: now,
    updatedAt: now,
  });
  return { userId: String(insertedId), isNew: true, plainPassword };
}

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

/**
 * Pago de asesoría aprobado: suma los meses al acceso, avisa a la clienta y a
 * Scarlett. Con `alreadyApproved` (recarga de la página) solo devuelve el estado.
 */
export async function grantCoachingAccess(payment: IPayment, alreadyApproved: boolean) {
  const user = await User.collection.findOne({ _id: payment.user });
  const email = (user?.email as string | undefined) ?? undefined;
  let accessUntil = (user?.accessUntil as Date | null | undefined) ?? null;
  let emailSent = false;

  if (user && !alreadyApproved) {
    const now = new Date();
    const base = accessUntil && accessUntil > now ? accessUntil : now;
    accessUntil = addMonths(base, payment.accessMonths || 1);
    await User.collection.updateOne(
      { _id: user._id },
      { $set: { accessUntil, subscriptionStatus: "active", accessSource: "payment", updatedAt: now } },
    );

    const loginUrl = `${resolveFrontendUrl(process.env.FRONTEND_URL)}/login`;
    const name = String(user.name || "");
    try {
      if (payment.plainPassword) await sendPaymentWelcomeEmail(email || "", name, payment.plainPassword, loginUrl);
      else await sendPaymentAccessEmail(email || "", name, loginUrl);
      emailSent = true;
    } catch (err) {
      console.error("[Coaching] Failed to send access email:", err);
    }

    if (email) {
      sendPurchaseEvent({ email, value: payment.amount, currency: payment.currency || "USD", eventSourceUrl: process.env.FRONTEND_URL })
        .catch((err) => console.error("[MetaPixel] Purchase event failed:", err));
    }
  }

  await markIntakePaid(payment.clientTransactionId).catch((err) =>
    console.error("[Coaching] Failed to mark intake as paid:", err),
  );

  return {
    isNewUser: payment.isNewUser,
    plainPassword: payment.plainPassword || undefined,
    emailSent,
    email,
    accessUntil,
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
  const intakes = await CoachingIntake.find(filter).sort({ createdAt: -1 }).limit(500).lean();
  return { intakes };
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
