import { notePurchase } from "../presaleReminders.service";
import { User, type IUser } from "../../models/User";
import type { IPayment } from "../../models/Payment";
import { CoachingIntake, type ICoachingIntake } from "../../models/CoachingIntake";
import { resolveFrontendUrl } from "../../config/environments";
import { COACHING_LAUNCH, COACHING_PLANS, type CoachingPlanId } from "../../config/coaching";
import { TRIAL_DAYS } from "../../config/trial";
import { addMonths, DAY } from "../subscription/helpers";
import { sendMilestone, sendPurchaseEvent } from "../metaPixel.service";
import type { PurchaseContext } from "../academyMeta.service";
import { ensurePlanForIntake } from "../trainingPlan.service";
import { sendCoachingIntakePaidEmail, sendCoachingWelcomeEmail } from "../../helpers/email.helper";

export function applyCoachingAccess(user: IUser, payment: IPayment, now = new Date()) {
  // En preventa se puede entrar y llenar el cuestionario antes de que empiece el plazo.
  const launch = payment.isPresale && !payment.isTrial ? Date.parse(COACHING_LAUNCH) : 0;
  const base = new Date(Math.max(now.getTime(), user.accessUntil?.getTime() ?? 0, launch));
  // Prueba gratis: 7 días, no meses. El primer cobro real los extiende.
  user.accessUntil = payment.isTrial
    ? new Date(base.getTime() + TRIAL_DAYS * 86_400_000)
    : new Date(+addMonths(base, payment.accessMonths || 1) + (payment.bonusDays ?? 0) * DAY);
  user.subscriptionStatus = "active";
  user.accessSource = "payment";
  if (payment.isTrial) user.trialUsedAt = now;
}

export async function trackCoachingAccess(user: IUser, payment: IPayment, attribution?: PurchaseContext) {
  const path = "/asesorias";
  // El $1 de verificación no es una venta: la compra se mide en el primer cobro.
  if (payment.environment === "prod") {
    if (process.env.VERCEL_ENV === "production" && payment.isPresale && !payment.isTrial) {
      await notePurchase(user.email).catch(() => console.warn("[Preventa] No se registró la conversión"));
    }
    if (payment.coachingCheckout?.measureMeta === false || attribution === false) return;
    if (payment.isTrial) {
      await sendMilestone("StartTrial", payment.clientTransactionId, user.email, path);
    } else {
      await sendPurchaseEvent({
        attribution,
        planId: payment.plan,
        email: user.email, value: payment.amount, currency: payment.currency || "USD",
        eventId: payment.clientTransactionId, contentName: "Asesoría " + payment.plan,
        eventSourceUrl: "https://scarlettcordova.com" + path,
      });
    }
  }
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
    applyCoachingAccess(user, payment);
    await user.save();

    const loginUrl = `${resolveFrontendUrl(process.env.FRONTEND_URL)}/login`;
    try {
      await sendCoachingWelcomeEmail({
        to: user.email,
        name: user.name,
        plan: COACHING_PLANS[payment.plan as CoachingPlanId]?.name ?? "online",
        accessUntil: user.accessUntil!,
        bonusDays: payment.bonusDays,
        password: payment.plainPassword,
        loginUrl,
        trial: payment.isTrial && payment.trialPriceCents
          ? { chargeAt: user.accessUntil!, amountCents: payment.trialPriceCents, manageUrl: `${resolveFrontendUrl(process.env.FRONTEND_URL)}/app/pagos` }
          : undefined,
      });
      emailSent = true;
    } catch (err) {
      console.error("[Coaching] Failed to send access email:", err);
    }

    await trackCoachingAccess(user, payment);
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
  await notifyPaidIntake(intake);
}

export async function notifyPaidIntake(intake: ICoachingIntake, front = process.env.FRONTEND_URL || "") {
  const to = process.env.COACHING_NOTIFY_EMAIL;
  if (!to) return;
  await sendCoachingIntakePaidEmail({
    to,
    name: intake.basics.name,
    plan: COACHING_PLANS[intake.chosenPlan ?? intake.suggestedPlan].name,
    alerts: intake.alerts,
    archetype: intake.archetype,
    whatsapp: intake.basics.whatsapp,
    adminUrl: `${front.replace(/\/$/, "")}/admin/asesorias`,
  }).catch((err) => console.error("[Coaching] Notify email failed:", err));
}
