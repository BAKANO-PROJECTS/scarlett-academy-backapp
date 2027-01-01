import { Subscription } from "../models/Subscription";
import { CoachingIntake } from "../models/CoachingIntake";
import { IPayment } from "../models/Payment";
import { User } from "../models/User";
import { COACHING_PLANS, CoachingPlanId } from "../config/coaching";
import { PayphoneEnvironment } from "./payment/payphone";
import { sendRenewalReminderEmail } from "../helpers/email.helper";
import {
  COUNTRY_CODES,
  DAY,
  appUrl,
  cardLabel,
  codingPassword,
  digits,
  encryptCardHolder,
  reminderLeadMs,
} from "./subscription/helpers";
import { chargeOne } from "./subscription/charge";

// Utilidades de cifrado y el cobro con token viven en ./subscription/*;
// se re-exportan aquí para que los imports existentes sigan funcionando.
export { encryptCardHolder } from "./subscription/helpers";
export { chargeBody } from "./subscription/charge";

const MAX_CHARGES_PER_RUN = 25;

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

  const intake = payment.coachingCheckout ?? await CoachingIntake.findOne({ clientTransactionId: payment.clientTransactionId });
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

  // En la prueba gratis se cobró $1 de verificación: la renovación cobra el
  // precio que aceptó, y el correo de bienvenida ya le dijo la fecha y el monto.
  const trial = payment.isTrial && Boolean(payment.trialPriceCents);
  return Subscription.create({
    user: payment.user,
    plan,
    amountCents: trial ? payment.trialPriceCents! : Math.round(payment.amount * 100),
    isTrial: trial,
    reminderSentFor: trial ? accessUntil : null,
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
        to: user.email, name: user.name, plan: COACHING_PLANS[sub.plan].brand, amountCents: sub.amountCents,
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
    trialEndsAt: sub.isTrial ? sub.nextChargeAt : null,
    status: sub.status,
    nextChargeAt: sub.nextChargeAt,
    card: cardLabel(sub),
  };
}
