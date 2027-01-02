import { paidWelcome } from "./welcome";
import { paymentName } from "../payment/reference";
import { COACHING_PLANS } from "../../config/coaching";
import { CustomError } from "../../errors/customError.error";
import { sendCoachingWelcomeEmail } from "../../helpers/email.helper";
import { generateResetToken } from "../../helpers/token.helper";
import { CoachingIntake } from "../../models/CoachingIntake";
import { Payment, type IPayment } from "../../models/Payment";
import { Subscription } from "../../models/Subscription";
import { User, type IUser } from "../../models/User";
import { createFromConfirmation } from "../subscription.service";
import { reverseVerification } from "../subscription/trial";
import { applyCoachingAccess, trackCoachingAccess } from "./access";
import type { PurchaseContext } from "../academyMeta.service";

const SITE = "https://scarlettcordova.com";

async function directState(payment: IPayment) {
  const [intake, renewal] = await Promise.all([
    CoachingIntake.exists({ _id: payment._id, user: payment.user }),
    Subscription.exists({ user: payment.user, status: "active", environment: payment.environment }),
  ]);
  return { needsIntake: !intake, renewalActive: Boolean(renewal), trialReversed: Boolean(payment.reversedAt) };
}

export async function sendDirectWelcome(payment: IPayment, user: IUser, state?: Awaited<ReturnType<typeof directState>>) {
  if (!user.accessUntil || user.accessUntil <= new Date()) throw new CustomError("El acceso ya venció", 409);
  const setup = user.resetToken && user.resetTokenExpires && user.resetTokenExpires > new Date();
  await sendCoachingWelcomeEmail({
    to: user.email, name: user.name, plan: payment.plan === "reto" ? "Reto" : COACHING_PLANS[payment.plan].brand,
    loginUrl: SITE + "/login", accessUntil: user.accessUntil, password: null,
    bonusDays: payment.bonusDays,
    direct: {
      ...(state ?? await directState(payment)),
      setupUrl: setup ? SITE + "/restablecer-contrasena?token=" + encodeURIComponent(user.resetToken!) : undefined,
      recoveryUrl: SITE + "/recuperar-contrasena",
    },
    trial: payment.isTrial && payment.trialPriceCents
      ? { chargeAt: user.accessUntil, amountCents: payment.trialPriceCents, manageUrl: SITE + "/app/pagos" }
      : undefined,
  });
}

export async function replayDirect(payment: IPayment, id: number) {
  if (payment.status !== "approved" || payment.payphoneTransactionId !== id) {
    throw new CustomError("La transacción no coincide", 409);
  }
  const user = await User.findById(payment.user);
  if (!user) throw new CustomError("Cuenta no encontrada", 404);
  return {
    status: payment.status, transactionId: id, trial: payment.isTrial, isNewUser: payment.isNewUser,
    email: user.email, accessUntil: user.accessUntil, emailSent: Boolean(payment.coachingCheckout?.welcomeSentAt),
    bonusDays: payment.bonusDays ?? 0,
    // Una URL antigua de PayPhone no debe renovar el acceso al video.
    welcome: payment.updatedAt?.getTime() > Date.now() - 15 * 60_000 ? paidWelcome(payment, user.accessUntil) : null,
    ...await directState(payment),
  };
}

/** Actualiza pago y acceso en la misma transacción. Ningún efecto externo dentro del reintento. */
async function recordConfirmation(payment: IPayment, id: number, data: Record<string, unknown>) {
  const { statusCode } = data;
  const payerName = statusCode === 3 ? paymentName(data.optionalParameter4) : "";
  return Payment.db.transaction(async session => {
    const claimed = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $ne: "approved" } },
      { $set: {
        payphoneTransactionId: id, payphoneResponse: { statusCode, transactionId: id },
        ...(payerName ? { payerName } : {}),
        status: statusCode === 3 ? "approved" : statusCode === 2 ? "canceled" : "failed",
      } },
      { new: true, session },
    );
    if (!claimed || claimed.status !== "approved") return { claimed, user: null };
    const user = await User.findById(claimed.user).session(session);
    if (!user) throw new CustomError("Cuenta no encontrada", 404);

    // Si se abrieron dos cajas, la segunda verificación no amplía el acceso.
    if (claimed.isTrial && (user.trialUsedAt || (user.accessUntil && user.accessUntil > new Date()))) {
      claimed.status = "canceled";
      await claimed.save({ session });
      return { claimed, user: null };
    }

    // Un primer intento abandonado ya pudo crear la cuenta con contraseña aleatoria.
    // La clave real nunca se cambia ni se envía al navegador.
    const setup = claimed.isNewUser || (!user.accessSource && await Payment.exists({
      user: claimed.user, isNewUser: true, status: { $ne: "approved" }, "coachingCheckout.termsAcceptedAt": { $exists: true },
    }).session(session));
    if (setup && (!user.resetTokenExpires || user.resetTokenExpires <= new Date())) {
      user.resetToken = generateResetToken();
      user.resetTokenExpires = new Date(Date.now() + 3_600_000);
    }
    applyCoachingAccess(user, claimed);
    await user.save({ session });
    return { claimed, user };
  });
}

export async function confirmDirect(
  payment: IPayment, id: number, data: Record<string, unknown>, cardToken?: string,
  attribution?: PurchaseContext,
) {
  if ((data.transactionId != null && data.transactionId !== id) ||
      (data.clientTransactionId != null && data.clientTransactionId !== payment.clientTransactionId) ||
      (data.statusCode === 3 && (data.clientTransactionId !== payment.clientTransactionId ||
        data.amount !== Math.round(payment.amount * 100) || data.currency !== payment.currency))) {
    throw new CustomError("La confirmación de Payphone no coincide con el pago", 409);
  }
  const { claimed, user } = await recordConfirmation(payment, id, data);
  if (!claimed) {
    const current = await Payment.findById(payment._id);
    if (!current) throw new CustomError("Transacción no encontrada", 404);
    return replayDirect(current, id);
  }
  if (!user) {
    if (data.statusCode === 3 && claimed.isTrial) await reverseVerification(claimed);
    return { status: claimed.status, transactionId: id, emailSent: false, isNewUser: false };
  }
  const token = typeof data.cardToken === "string" && data.cardToken || cardToken;
  const subscription = await createFromConfirmation(claimed, data, token, user.accessUntil).catch(() => null);
  if (!subscription) console.error("[Coaching] Renovación no activada para el pago", String(claimed._id));
  // El dólar solo verifica la tarjeta, incluso cuando faltan datos para la renovación.
  const trialReversed = claimed.isTrial && await reverseVerification(claimed);
  const state = { needsIntake: true, trialReversed, renewalActive: Boolean(subscription) };
  const [emailSent] = await Promise.all([
    sendDirectWelcome(claimed, user, state).then(() => true).catch(() => {
      console.error("[Coaching] No se pudo enviar el correo de acceso");
      return false;
    }),
    trackCoachingAccess(user, claimed, attribution).catch(() => console.error("[Coaching] No se pudo medir la aprobación")),
  ]);
  if (emailSent) await Payment.updateOne({ _id: claimed._id }, { $set: { "coachingCheckout.welcomeSentAt": new Date() } })
    .catch(() => console.error("[Coaching] No se pudo registrar el envío del correo"));
  return {
    status: claimed.status, transactionId: id, trial: claimed.isTrial, isNewUser: claimed.isNewUser,
    email: user.email, accessUntil: user.accessUntil, emailSent, ...state,
    bonusDays: claimed.bonusDays ?? 0,
    welcome: paidWelcome(claimed, user.accessUntil),
  };
}
