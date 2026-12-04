import axios, { AxiosError } from "axios";
import crypto from "crypto";
import { Payment } from "../models/Payment";
import { User } from "../models/User";
import { CustomError } from "../errors/customError.error";
import { hashPassword } from "../helpers/password.helper";
import {
  sendPaymentAccessEmail,
  sendPaymentWelcomeEmail,
} from "../helpers/email.helper";
import { sendPurchaseEvent } from "./metaPixel.service";
import {
  AppEnvironment,
  resolveEnvironment,
  resolveFrontendUrl,
} from "../config/environments";
import { ACCESS_MONTHS, PAYMENT_REFERENCE, currentPricing } from "../config/pricing";
import type { PaymentPlan } from "../models/Payment";
import { grantCoachingAccess } from "./coaching.service";
import { cancelForUser, createFromConfirmation } from "./subscription.service";

/** Lo que se cobra. Por defecto, el reto con el precio vigente. */
interface Offer {
  plan: PaymentPlan;
  amount: number;
  accessMonths: number;
  isPresale: boolean;
  reference: string;
}

function retoOffer(): Offer {
  const pricing = currentPricing();
  return {
    plan: "reto",
    amount: pricing.amount,
    accessMonths: pricing.accessMonths,
    isPresale: pricing.isPresale,
    reference: PAYMENT_REFERENCE,
  };
}

const PAYPHONE_BASE_URL = "https://pay.payphonetodoesposible.com/api/button";
const PAYPHONE_BOX_CONFIRM_URL =
  "https://paymentbox.payphonetodoesposible.com/api/confirm";

export type PayphoneEnvironment = AppEnvironment;

/**
 * Credenciales de Payphone según entorno.
 * prod -> PAYPHONE_TOKEN / PAYPHONE_STORE_ID
 * test -> PAYPHONE_TEST_TOKEN / PAYPHONE_TEST_STORE_ID (fallback a las de prod)
 */
export function getPayphoneCredentials(environment: PayphoneEnvironment) {
  const token =
    environment === "test"
      ? process.env.PAYPHONE_TEST_TOKEN || process.env.PAYPHONE_TOKEN
      : process.env.PAYPHONE_TOKEN;
  const storeId =
    environment === "test"
      ? process.env.PAYPHONE_TEST_STORE_ID || process.env.PAYPHONE_STORE_ID
      : process.env.PAYPHONE_STORE_ID;

  if (!token || !storeId) {
    throw new CustomError(
      `Missing Payphone credentials for environment "${environment}"`,
      500,
    );
  }
  return { token, storeId };
}

function getAuthHeaders(environment: PayphoneEnvironment) {
  const { token } = getPayphoneCredentials(environment);
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

function generatePassword() {
  return crypto.randomBytes(8).toString("hex");
}

async function findOrCreateGuestUser(input: {
  email: string;
  name: string;
  lastName: string;
}) {
  const normalizedEmail = input.email.toLowerCase().trim();
  let user = await User.findOne({ email: normalizedEmail });

  if (user) {
    return { user, isNew: false, plainPassword: null };
  }

  const plainPassword = generatePassword();
  user = await User.create({
    name: input.name.trim(),
    lastName: input.lastName.trim(),
    email: normalizedEmail,
    password: await hashPassword(plainPassword),
    isVerified: true,
    verificationToken: null,
    verificationTokenExpires: null,
    subscriptionStatus: "none",
    accessUntil: null,
  });

  return { user, isNew: true, plainPassword };
}

/**
 * Crea el registro de pago pendiente. El monto lo decide el servidor
 * según la ventana de preventa: nunca se acepta un precio del cliente.
 */
async function preparePaymentRecord(
  guestData: { email: string; name: string; lastName: string },
  environment: PayphoneEnvironment,
  offer: Offer = retoOffer(),
) {

  const { user, isNew, plainPassword } = await findOrCreateGuestUser(guestData);
  const userId = user._id.toString();

  const amountCents = Math.round(offer.amount * 100);
  // Payphone limita clientTransactionId a 50 caracteres.
  const clientTransactionId = `${environment}-${userId}-${Date.now()}`.slice(0, 50);

  await Payment.create({
    user: userId,
    plan: offer.plan,
    amount: offer.amount,
    currency: "USD",
    isPresale: offer.isPresale,
    accessMonths: offer.accessMonths,
    environment,
    clientTransactionId,
    isNewUser: isNew,
    plainPassword,
  });

  return {
    amount: offer.amount,
    amountCents,
    isPresale: offer.isPresale,
    clientTransactionId,
    isNewUser: isNew,
    plainPassword,
    userId,
  };
}

/** Payphone Button: redirección a la pasarela. */
export async function prepareRetoPayment(
  guestData: { email: string; name: string; lastName: string },
  origin?: string,
) {
  const environment = resolveEnvironment(origin);
  const credentials = getPayphoneCredentials(environment);
  const frontendUrl = resolveFrontendUrl(origin);
  const { amountCents, clientTransactionId, isNewUser, plainPassword, userId } =
    await preparePaymentRecord(guestData, environment);

  try {
    const response = await axios.post(
      `${PAYPHONE_BASE_URL}/Prepare`,
      {
        amount: amountCents,
        amountWithoutTax: amountCents,
        currency: "USD",
        clientTransactionId,
        storeId: credentials.storeId,
        reference: PAYMENT_REFERENCE,
        responseUrl: `${frontendUrl}/pay-response`,
        cancellationUrl: `${frontendUrl}/`,
      },
      { headers: getAuthHeaders(environment) },
    );

    const data = response.data as {
      paymentId?: string;
      payWithCard?: string;
      clientTransactionId?: string;
    };

    return {
      paymentId: data.paymentId,
      payWithCard: data.payWithCard,
      clientTransactionId: data.clientTransactionId ?? clientTransactionId,
      isNewUser,
      plainPassword,
      userId,
      environment,
    };
  } catch (error) {
    const axiosError = error as AxiosError<{ message?: string }>;
    throw new CustomError(
      axiosError.response?.data?.message || "Error preparing payment",
      axiosError.response?.status || 500,
    );
  }
}

/** Payphone Payment Box: configuración que consume el SDK en el frontend. */
export async function prepareRetoPaymentBox(
  guestData: { email: string; name: string; lastName: string },
  origin?: string,
  offer: Offer = retoOffer(),
) {
  const environment = resolveEnvironment(origin);
  const credentials = getPayphoneCredentials(environment);
  const frontendUrl = resolveFrontendUrl(origin);
  const { amount, amountCents, clientTransactionId, isPresale, userId } =
    await preparePaymentRecord(guestData, environment, offer);

  return {
    token: credentials.token,
    storeId: credentials.storeId,
    // Servicio exento de IVA: todo el monto va en amountWithoutTax.
    amount: amountCents,
    amountWithoutTax: amountCents,
    amountWithTax: 0,
    tax: 0,
    service: 0,
    tip: 0,
    currency: "USD",
    clientTransactionId,
    reference: offer.reference,
    responseUrl: `${frontendUrl}/pay-response`,
    lang: "es",
    timeZone: -5,
    // Correo de quien compra; Payphone pide teléfono y cédula en el formulario.
    email: guestData.email.toLowerCase().trim(),
    // Metadata para la UI: precio en dólares y si aplicó preventa.
    displayAmount: amount,
    isPresale,
    accessMonths: offer.accessMonths,
    environment,
    userId,
  };
}

export async function confirmPayment(id: string, clientTxId: string, cardToken?: string) {
  try {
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
      message?: string;
    };

    const payment = await Payment.findOne({ clientTransactionId: clientTxId });
    if (!payment) {
      throw new CustomError("Transaction not found", 404);
    }

    // Recargar /pay-response no debe volver a sumar meses de acceso.
    const alreadyApproved = payment.status === "approved";
    let status: "approved" | "canceled" | "failed";
    if (data.statusCode === 3) status = "approved";
    else if (data.statusCode === 2) status = "canceled";
    else status = "failed";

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
        await createFromConfirmation(payment, confirmation, token, granted.accessUntil ?? null).catch((err) =>
          console.error("[Subscription] No se pudo guardar la renovación:", err),
        );
      }
      return {
        status,
        transactionId: data.transactionId,
        data,
        ...granted,
      };
    }

    const user = await User.findById(payment.user);
    if (user && !alreadyApproved) {
      if (!payment.plainPassword) {
        payment.plainPassword = generatePassword();
        user.password = await hashPassword(payment.plainPassword);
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

    if (user?.email) {
      sendPurchaseEvent({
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
  if (payment.plainPassword) {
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
