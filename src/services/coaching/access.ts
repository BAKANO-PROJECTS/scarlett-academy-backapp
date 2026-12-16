import { User } from "../../models/User";
import type { IPayment } from "../../models/Payment";
import { CoachingIntake } from "../../models/CoachingIntake";
import { resolveFrontendUrl } from "../../config/environments";
import { COACHING_PLANS, type CoachingPlanId } from "../../config/coaching";
import { TRIAL_DAYS } from "../../config/trial";
import { sendMilestone, sendPurchaseEvent } from "../metaPixel.service";
import { ensurePlanForIntake } from "../trainingPlan.service";
import { sendCoachingIntakePaidEmail, sendCoachingWelcomeEmail } from "../../helpers/email.helper";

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
    // Prueba gratis: 7 días, no meses. El primer cobro real los extiende.
    user.accessUntil = payment.isTrial
      ? new Date(base.getTime() + TRIAL_DAYS * 86_400_000)
      : addMonths(base, payment.accessMonths || 1);
    user.subscriptionStatus = "active";
    user.accessSource = "payment";
    if (payment.isTrial) user.trialUsedAt = now;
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
        trial: payment.isTrial && payment.trialPriceCents
          ? { chargeAt: user.accessUntil!, amountCents: payment.trialPriceCents, manageUrl: `${resolveFrontendUrl(process.env.FRONTEND_URL)}/app/pagos` }
          : undefined,
      });
      emailSent = true;
    } catch (err) {
      console.error("[Coaching] Failed to send access email:", err);
    }

    // El $1 de verificación no es una venta: la compra se mide en el primer cobro.
    if (payment.environment === "prod") {
      if (payment.isTrial) {
        await sendMilestone("StartTrial", payment.clientTransactionId, user.email, "/asesorias");
      } else {
        await sendPurchaseEvent({
          email: user.email, value: payment.amount, currency: payment.currency || "USD",
          eventId: payment.clientTransactionId, contentName: "Asesoría " + payment.plan,
          eventSourceUrl: "https://scarlettcordova.com/asesorias",
        });
      }
    }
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
