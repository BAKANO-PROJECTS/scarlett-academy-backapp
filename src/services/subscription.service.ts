import axios, { AxiosError } from "axios";
import crypto from "crypto";
import { Subscription, ISubscription } from "../models/Subscription";
import { CoachingIntake } from "../models/CoachingIntake";
import { Payment, IPayment } from "../models/Payment";
import { User } from "../models/User";
import { COACHING_PLANS, CoachingPlanId } from "../config/coaching";
import { resolveFrontendUrl } from "../config/environments";
import { getPayphoneCredentials, PayphoneEnvironment } from "./payment.service";
import {
  sendRenewalFailedEmail,
  sendRenewalReceiptEmail,
  sendRenewalReminderEmail,
} from "../helpers/email.helper";

const PAYPHONE_TOKEN_CHARGE_URL = "https://pay.payphonetodoesposible.com/api/transaction/web";
const MAX_CHARGES_PER_RUN = 25;

/** Lo que el formulario guarda (nombre) → ISO 3166-1 alfa-2 que pide Payphone en billTo. */
const COUNTRY_CODES: Record<string, string> = {
  Ecuador: "EC", Colombia: "CO", Perú: "PE", México: "MX", "Estados Unidos": "US", España: "ES",
  Chile: "CL", Argentina: "AR", Venezuela: "VE", Bolivia: "BO", Panamá: "PA", "Costa Rica": "CR",
  Guatemala: "GT", "República Dominicana": "DO", Uruguay: "UY", Paraguay: "PY", Canadá: "CA", Italia: "IT",
};

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

const DAY = 24 * 60 * 60 * 1000;
/** Aviso previo: 3 días para el mensual, 7 para semestral y anual. */
const reminderLeadMs = (intervalMonths: number) => (intervalMonths >= 6 ? 7 : 3) * DAY;

function codingPassword(environment: PayphoneEnvironment): string | null {
  const key = environment === "test"
    ? process.env.PAYPHONE_TEST_CODING_PASSWORD || process.env.PAYPHONE_CODING_PASSWORD
    : process.env.PAYPHONE_CODING_PASSWORD;
  return key || null;
}

/**
 * Cifra el nombre del titular como lo pide Payphone: AES-256-CBC "sin vector de
 * inicialización" (IV de ceros), PKCS7 y base64. La clave es la "clave de
 * codificación" de la app en Payphone Developer y tiene que medir 32 bytes.
 */
export function encryptCardHolder(name: string, key: string): string {
  const keyBytes = Buffer.from(key, "utf8");
  if (keyBytes.length !== 32) throw new Error("La clave de codificación de Payphone debe tener 32 caracteres");
  const cipher = crypto.createCipheriv("aes-256-cbc", keyBytes, Buffer.alloc(16, 0));
  return Buffer.concat([cipher.update(name, "utf8"), cipher.final()]).toString("base64");
}

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const cardLabel = (s: ISubscription) =>
  `${s.card.brand || "tarjeta"}${s.card.lastDigits ? ` terminada en ${s.card.lastDigits}` : ""}`;
const appUrl = (path: string) => `${resolveFrontendUrl(process.env.FRONTEND_URL)}${path}`;

/**
 * Primer pago de asesoría aprobado con cardToken: deja lista la renovación.
 *
 * Solo si la clienta marcó la casilla de renovación automática. Payphone exige
 * cobrar con los datos reales del titular que devuelve la confirmación, así
 * que sin ellos no se guarda nada. Nunca rompe la confirmación del pago.
 */
export async function createFromConfirmation(
  payment: IPayment,
  confirmation: Record<string, unknown>,
  cardToken: string | undefined,
  accessUntil: Date | null,
) {
  if (!cardToken || !accessUntil) return null;
  const plan = payment.plan as CoachingPlanId;
  if (!COACHING_PLANS[plan]) return null;

  const intake = await CoachingIntake.findOne({ clientTransactionId: payment.clientTransactionId });
  if (!intake?.recurringConsentAt) {
    console.warn(`[Subscription] ${payment.clientTransactionId}: sin consentimiento de renovación, no se guarda la tarjeta`);
    return null;
  }

  const holder = {
    email: String(confirmation.email ?? "").trim(),
    phoneNumber: digits(confirmation.phoneNumber),
    documentId: String(confirmation.document ?? "").trim(),
    name: String(confirmation.optionalParameter4 ?? "").trim(),
  };
  if (!holder.email || !holder.phoneNumber || !holder.documentId || !holder.name) {
    console.error(`[Subscription] ${payment.clientTransactionId}: la confirmación no trajo los datos del titular, no se puede renovar`);
    return null;
  }

  const environment = payment.environment as PayphoneEnvironment;
  const key = codingPassword(environment);
  if (!key) {
    console.error("[Subscription] Falta PAYPHONE_CODING_PASSWORD: no se puede cifrar el titular, no se guarda la tarjeta");
    return null;
  }

  // Una sola suscripción viva por clienta: la nueva tarjeta reemplaza a la anterior.
  await cancelForUser(String(payment.user));

  return Subscription.create({
    user: payment.user,
    plan,
    amountCents: Math.round(payment.amount * 100),
    intervalMonths: COACHING_PLANS[plan].months,
    environment,
    cardToken,
    cardHolder: encryptCardHolder(holder.name, key),
    holder,
    card: {
      brand: (confirmation.cardBrand as string) || null,
      lastDigits: (confirmation.lastDigits as string) || null,
    },
    billing: {
      city: intake.basics.city,
      country: COUNTRY_CODES[intake.basics.country] ?? "EC",
      ipAddress: intake.recurringConsentIp || "",
    },
    consent: {
      acceptedAt: intake.recurringConsentAt,
      ip: intake.recurringConsentIp || "",
      termsVersion: intake.termsVersion || "",
    },
    nextChargeAt: accessUntil,
  });
}

/** Cancela y borra la tarjeta guardada. La clienta conserva lo que ya pagó. */
export async function cancelForUser(userId: string) {
  const result = await Subscription.updateMany(
    { user: userId, status: { $ne: "canceled" } },
    { status: "canceled", cardToken: null, cardHolder: null, canceledAt: new Date() },
  );
  return { canceled: result.modifiedCount };
}

/** Cuerpo de transaction/web: datos reales del titular y order completo (obligatorio). */
export function chargeBody(s: ISubscription, clientTransactionId: string, storeId: string) {
  const planName = COACHING_PLANS[s.plan].name;
  const [firstName, ...rest] = s.holder.name.split(/\s+/);
  return {
    cardToken: s.cardToken,
    cardHolder: s.cardHolder,
    documentId: s.holder.documentId,
    phoneNumber: s.holder.phoneNumber,
    email: s.holder.email,
    amount: s.amountCents,
    amountWithoutTax: s.amountCents,
    amountWithTax: 0,
    tax: 0,
    currency: "USD",
    clientTransactionId,
    storeId,
    optionalParameter: `Renovación asesoría ${planName} - Scarlett Cordova`,
    order: {
      billTo: {
        address1: s.billing.city,
        address2: s.billing.city,
        country: s.billing.country,
        state: s.billing.city,
        locality: s.billing.city,
        firstName,
        lastName: rest.join(" ") || firstName,
        phoneNumber: `+${s.holder.phoneNumber}`,
        email: s.holder.email,
        postalCode: "",
        customerId: String(s.user),
        ipAddress: s.billing.ipAddress,
      },
      lineItems: [
        {
          productName: `Asesoría ${planName}`,
          unitPrice: s.amountCents,
          quantity: 1,
          totalAmount: s.amountCents,
          taxAmount: 0,
          productSKU: `asesoria-${s.plan}`,
          productDescription: `Renovación de ${s.intervalMonths} ${s.intervalMonths === 1 ? "mes" : "meses"} de asesoría online`,
        },
      ],
    },
  };
}

type ChargeResult = "approved" | "declined" | "unknown";

async function chargeOne(sub: ISubscription, now: Date): Promise<ChargeResult> {
  const user = await User.findById(sub.user);
  const plan = COACHING_PLANS[sub.plan].name;
  // Un id por período: si Payphone ya lo procesó, no puede volver a cobrarlo.
  const period = sub.nextChargeAt.toISOString().slice(0, 10).replace(/-/g, "");
  const clientTransactionId = `ren-${sub.id}-${period}`;
  const { token, storeId } = getPayphoneCredentials(sub.environment);

  let data: Record<string, unknown> = {};
  let result: ChargeResult;
  try {
    const response = await axios.post(PAYPHONE_TOKEN_CHARGE_URL, chargeBody(sub, clientTransactionId, storeId), {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      timeout: 30000,
    });
    data = response.data ?? {};
    result = data.statusCode === 3 ? "approved" : "declined";
  } catch (error) {
    const axiosError = error as AxiosError<Record<string, unknown>>;
    data = axiosError.response?.data ?? { message: axiosError.message };
    // Con respuesta de Payphone sabemos que no cobró; sin respuesta no lo sabemos.
    result = axiosError.response && axiosError.response.status < 500 ? "declined" : "unknown";
  }

  await Payment.create({
    user: sub.user,
    plan: sub.plan,
    amount: sub.amountCents / 100,
    currency: "USD",
    status: result === "approved" ? "approved" : "failed",
    accessMonths: sub.intervalMonths,
    environment: sub.environment,
    payphoneTransactionId: typeof data.transactionId === "number" ? data.transactionId : null,
    clientTransactionId,
    payphoneResponse: data,
  }).catch((err) => console.error(`[Subscription] No se guardó el pago ${clientTransactionId}:`, err));

  if (result === "approved") {
    let accessUntil: Date | null = null;
    if (user) {
      const base = user.accessUntil && user.accessUntil > now ? user.accessUntil : now;
      user.accessUntil = accessUntil = addMonths(base, sub.intervalMonths);
      user.subscriptionStatus = "active";
      user.accessSource = "payment";
      await user.save();
    }
    sub.nextChargeAt = addMonths(sub.nextChargeAt, sub.intervalMonths);
    sub.lastFailure = null;
    sub.chargingAt = null;
    await sub.save();
    if (user && accessUntil) {
      await sendRenewalReceiptEmail({
        to: user.email, name: user.name, plan, amountCents: sub.amountCents, accessUntil,
        nextChargeAt: sub.nextChargeAt, card: cardLabel(sub),
        authorizationCode: (data.authorizationCode as string) || null, manageUrl: appUrl("/app/pagos"),
      }).catch((err) => console.error("[Subscription] Recibo no enviado:", err));
    }
    return result;
  }

  // Rechazado o sin respuesta: no se reintenta (past_due ya no entra a ninguna corrida).
  sub.status = "past_due";
  sub.lastFailure = String(data.message ?? data.transactionStatus ?? "Cobro no aprobado");
  sub.chargingAt = null;
  await sub.save();
  if (result === "unknown") {
    console.error(`[Subscription] ${clientTransactionId}: Payphone no respondió, revisar en Payphone Business antes de cobrar de nuevo`);
  } else if (user) {
    await sendRenewalFailedEmail({
      to: user.email, name: user.name, plan, amountCents: sub.amountCents,
      accessUntil: user.accessUntil, payUrl: appUrl("/asesorias"),
    }).catch((err) => console.error("[Subscription] Aviso de rechazo no enviado:", err));
  }
  return result;
}

/** Corrida diaria (Vercel Cron): avisos previos y cobros vencidos. */
export async function runRenewals(now: Date = new Date()) {
  const summary = { reminders: 0, approved: 0, declined: 0, unknown: 0 };

  const upcoming = await Subscription.find({
    status: "active",
    nextChargeAt: { $gt: now, $lte: new Date(now.getTime() + 7 * DAY) },
  });
  for (const sub of upcoming) {
    if (sub.reminderSentFor?.getTime() === sub.nextChargeAt.getTime()) continue;
    if (sub.nextChargeAt.getTime() - now.getTime() > reminderLeadMs(sub.intervalMonths)) continue;
    const user = await User.findById(sub.user);
    if (!user) continue;
    try {
      await sendRenewalReminderEmail({
        to: user.email, name: user.name, plan: COACHING_PLANS[sub.plan].name, amountCents: sub.amountCents,
        chargeAt: sub.nextChargeAt, card: cardLabel(sub), manageUrl: appUrl("/app/pagos"),
      });
      sub.reminderSentFor = sub.nextChargeAt;
      await sub.save();
      summary.reminders++;
    } catch (err) {
      console.error("[Subscription] Aviso previo no enviado:", err);
    }
  }

  for (let i = 0; i < MAX_CHARGES_PER_RUN; i++) {
    // Reclamo atómico: si dos corridas se cruzan, solo una cobra.
    const sub = await Subscription.findOneAndUpdate(
      { status: "active", chargingAt: null, cardToken: { $ne: null }, nextChargeAt: { $lte: now } },
      { chargingAt: now },
      { new: true, sort: { nextChargeAt: 1 } },
    );
    if (!sub) break;
    // Sin aviso previo no se cobra: se corre la fecha para que el aviso salga primero.
    if (sub.reminderSentFor?.getTime() !== sub.nextChargeAt.getTime()) {
      sub.nextChargeAt = new Date(now.getTime() + reminderLeadMs(sub.intervalMonths));
      sub.chargingAt = null;
      await sub.save();
      continue;
    }
    summary[await chargeOne(sub, now)]++;
  }
  return summary;
}

/** Para la cuenta de la clienta: qué se va a cobrar y cuándo. */
export async function mineForUser(userId: string) {
  const sub = await Subscription.findOne({ user: userId, status: { $ne: "canceled" } }).sort({ createdAt: -1 });
  if (!sub) return null;
  return {
    plan: COACHING_PLANS[sub.plan].name,
    amount: sub.amountCents / 100,
    intervalMonths: sub.intervalMonths,
    status: sub.status,
    nextChargeAt: sub.nextChargeAt,
    card: cardLabel(sub),
  };
}
