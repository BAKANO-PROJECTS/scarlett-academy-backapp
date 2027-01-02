import { paidWelcome } from "./coaching/welcome";
import axios, { AxiosError } from "axios";
import { Payment } from "../models/Payment";
import { User } from "../models/User";
import { CustomError } from "../errors/customError.error";
import { hashPassword } from "../helpers/password.helper";
import {
  sendPaymentAccessEmail,
  sendPaymentWelcomeEmail,
} from "../helpers/email.helper";
import { sendPurchaseEvent } from "./metaPixel.service";
import { resolveFrontendUrl } from "../config/environments";
import { ACCESS_MONTHS } from "../config/pricing";
import { confirmDirect, replayDirect, sendDirectWelcome } from "./coaching/confirmation";
import { grantCoachingAccess } from "./coaching/access";
import { cancelForUser, createFromConfirmation } from "./subscription.service";
import { reverseVerification } from "./subscription/trial";
import {
  PAYPHONE_BOX_CONFIRM_URL,
  PayphoneEnvironment,
  getAuthHeaders,
} from "./payment/payphone";
import { generatePassword } from "./payment/prepare";
import { paymentName } from "./payment/reference";

// Credenciales de Payphone y preparación del cobro viven en ./payment/*;
// se re-exportan aquí para que los imports existentes sigan funcionando.
export { getPayphoneCredentials } from "./payment/payphone";
export type { PayphoneEnvironment } from "./payment/payphone";
export { prepareRetoPayment, prepareRetoPaymentBox } from "./payment/prepare";

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

export async function confirmPayment(id: string, clientTxId: string, cardToken?: string, attribution?: import("./academyMeta.service").PurchaseContext) {
  try {
    if (typeof clientTxId !== "string" || typeof id !== "string" || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) {
      throw new CustomError("Datos de pago inválidos", 400);
    }
    const direct = /^(test|prod)-vip-/.test(clientTxId)
      ? await Payment.findOne({ clientTransactionId: clientTxId }) : null;
    if (direct?.coachingCheckout && direct.status === "approved") return await replayDirect(direct, Number(id));
    const environment: PayphoneEnvironment = clientTxId.startsWith("test-")
      ? "test"
      : "prod";
    const response = await axios.post(
      PAYPHONE_BOX_CONFIRM_URL,
      { id: Number(id), clientTxId },
      { headers: getAuthHeaders(environment) },
    );

    const data = response.data as {
      statusCode?: number;
      transactionId?: number;
      clientTransactionId?: string;
      message?: string;
      optionalParameter4?: string;
    };

    const payment = direct ?? await Payment.findOne({ clientTransactionId: clientTxId });
    if (!payment) throw new CustomError("Transaction not found", 404);
    if (payment.coachingCheckout) return await confirmDirect(payment, Number(id), data, cardToken, attribution);

    // Recargar /pay-response no debe volver a sumar meses de acceso.
    const alreadyApproved = payment.status === "approved";
    let status: "approved" | "canceled" | "failed";
    if (data.statusCode === 3) status = "approved";
    else if (data.statusCode === 2) status = "canceled";
    else status = "failed";

    const payerName = paymentName(data.optionalParameter4);
    if (!alreadyApproved && status === "approved" && payerName) payment.payerName = payerName;
    payment.status = status;
    payment.payphoneTransactionId = data.transactionId ?? null;
    payment.payphoneResponse = data;
    await payment.save();

    if (status !== "approved") {
      return {
        status,
        transactionId: data.transactionId,
        data,
        isNewUser: false,
        plainPassword: undefined,
        emailSent: false,
        email: undefined,
      };
    }

    // Asesorías: no cambian la contraseña de una cuenta existente (ver coaching.service).
    if (payment.plan !== "reto") {
      const granted = await grantCoachingAccess(payment, alreadyApproved);
      if (!alreadyApproved) {
        // Con tokenización habilitada Payphone devuelve el ctoken: deja lista la renovación.
        const confirmation = data as Record<string, unknown>;
        const token = cardToken || (confirmation.cardToken as string | undefined);
        const sub = await createFromConfirmation(payment, confirmation, token, granted.accessUntil ?? null).catch((err) => {
          console.error("[Subscription] No se pudo guardar la renovación:", err);
          return null;
        });
        // Prueba gratis: con el token guardado, el $1 de verificación se anula.
        // Sin token no se anula: sería regalar la prueba sin poder cobrar después.
        if (payment.isTrial && sub) await reverseVerification(payment);
        else if (payment.isTrial) console.error(`[Trial] ${payment.clientTransactionId}: sin token de Payphone, no se anula el $1 ni habrá cobro automático`);
      }
      return {
        status,
        transactionId: data.transactionId,
        data,
        trial: payment.isTrial,
        ...granted,
        welcome: !alreadyApproved && data.transactionId === Number(id) && data.clientTransactionId === clientTxId
          ? paidWelcome(payment, granted.accessUntil) : null,
      };
    }

    const user = await User.findById(payment.user);
    if (user && !alreadyApproved) {
      if (!payment.plainPassword) {
        payment.plainPassword = generatePassword();
        user.password = await hashPassword(payment.plainPassword);
        user.$inc("sessionVersion", 1);
        user.resetToken = null;
        user.resetTokenExpires = null;
        await payment.save();
      }
      // Suma los meses comprados sobre el acceso vigente (si aún no venció).
      const now = new Date();
      const base = user.accessUntil && user.accessUntil > now ? user.accessUntil : now;
      user.accessUntil = addMonths(base, payment.accessMonths || ACCESS_MONTHS);
      user.subscriptionStatus = "active";
      user.accessSource = "payment";
      if (payment.isPresale) user.foundingMember = true;
      await user.save();
    }

    let emailSent = false;
    if (payment.plainPassword && !alreadyApproved) {
      const loginUrl = `${resolveFrontendUrl(process.env.FRONTEND_URL)}/login`;
      try {
        await sendPaymentWelcomeEmail(
          user?.email || "",
          user?.name || "",
          payment.plainPassword,
          loginUrl,
        );
        emailSent = true;
      } catch (err) {
        console.error("Failed to send payment welcome email:", err);
      }
    }

    if (user?.email && !alreadyApproved && payment.environment === "prod") {
      await sendPurchaseEvent({
        eventId: payment.clientTransactionId,
        contentName: "Reto",
        email: user.email,
        value: payment.amount,
        currency: payment.currency || "USD",
        eventSourceUrl: process.env.FRONTEND_URL,
      }).catch((err) =>
        console.error("[MetaPixel] Purchase event failed:", err),
      );
    }

    return {
      status,
      transactionId: data.transactionId,
      data,
      isNewUser: payment.isNewUser,
      plainPassword: payment.plainPassword || undefined,
      emailSent,
      email: user?.email,
      accessUntil: user?.accessUntil ?? null,
    };
  } catch (error) {
    if (error instanceof CustomError) throw error;
    const axiosError = error as AxiosError<{ message?: string }>;
    throw new CustomError(
      axiosError.response?.data?.message || "Error confirming payment",
      axiosError.response?.status || 500,
    );
  }
}

export async function resendWelcomeEmail(clientTransactionId: string) {
  if (typeof clientTransactionId !== "string") throw new CustomError("Transacción inválida", 400);
  const payment = await Payment.findOne({ clientTransactionId });
  if (!payment) {
    throw new CustomError("Transaction not found", 404);
  }

  if (payment.status !== "approved") {
    throw new CustomError("Payment is not approved", 400);
  }

  const user = await User.findById(payment.user);
  if (!user) {
    throw new CustomError("User not found", 404);
  }

  const loginUrl = `${resolveFrontendUrl(process.env.FRONTEND_URL)}/login`;
  if (payment.coachingCheckout) {
    await sendDirectWelcome(payment, user);
  } else if (payment.plainPassword) {
    await sendPaymentWelcomeEmail(
      user.email,
      user.name,
      payment.plainPassword,
      loginUrl,
    );
  } else {
    await sendPaymentAccessEmail(user.email, user.name, loginUrl);
  }

  return { email: user.email };
}

export async function cancelPendingPayments(userId: string) {
  const result = await Payment.updateMany(
    { user: userId, status: "pending" },
    { status: "canceled" },
  );
  return { canceled: result.modifiedCount };
}

export async function cancelSubscription(userId: string) {
  const user = await User.findById(userId);
  if (!user) {
    throw new CustomError("User not found", 404);
  }

  user.subscriptionStatus = "canceled";
  await user.save();
  // Sin renovación: se borra la tarjeta guardada.
  await cancelForUser(userId);

  return { email: user.email, subscriptionStatus: user.subscriptionStatus };
}
