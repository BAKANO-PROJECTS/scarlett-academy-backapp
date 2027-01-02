import axios, { AxiosError } from "axios";
import crypto from "crypto";
import { paymentName, paymentReference } from "./reference";
import { Payment } from "../../models/Payment";
import { User } from "../../models/User";
import { CustomError } from "../../errors/customError.error";
import { hashPassword } from "../../helpers/password.helper";
import { resolveEnvironment, resolveFrontendUrl } from "../../config/environments";
import { PAYMENT_REFERENCE, currentPricing } from "../../config/pricing";
import type { PaymentPlan, CoachingCheckout } from "../../models/Payment";
import {
  PAYPHONE_BASE_URL,
  PayphoneEnvironment,
  getAuthHeaders,
  getPayphoneCredentials,
} from "./payphone";

/** Lo que se cobra. Por defecto, el reto con el precio vigente. */
interface Offer {
  plan: PaymentPlan;
  amount: number;
  accessMonths: number;
  bonusDays?: number;
  isPresale: boolean;
  reference: string;
  /** Prueba gratis: se cobra la verificación y esto queda para el día 8. */
  trialPriceCents?: number;
  coachingCheckout?: CoachingCheckout;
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

export function generatePassword() {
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
  const clientTransactionId = offer.coachingCheckout
    ? `${environment}-vip-${crypto.randomBytes(16).toString("hex")}`
    : `${environment}-${userId}-${Date.now()}`.slice(0, 50);

  const payerName = paymentName(offer.coachingCheckout?.basics.name ??
    [guestData.name, guestData.lastName].filter(part => part !== "-").join(" "));
  const reference = paymentReference(payerName, offer.reference);
  await Payment.create({
    user: userId,
    payerName,
    plan: offer.plan,
    amount: offer.amount,
    currency: "USD",
    isPresale: offer.isPresale,
    checkoutNotice: process.env.VERCEL_ENV === "production" && environment === "prod" &&
      offer.plan !== "reto" && !offer.trialPriceCents ? "pending" : undefined,
    accessMonths: offer.accessMonths,
    bonusDays: offer.bonusDays ?? 0,
    environment,
    clientTransactionId,
    isNewUser: isNew,
    plainPassword: offer.coachingCheckout ? null : plainPassword,
    coachingCheckout: offer.coachingCheckout,
    isTrial: Boolean(offer.trialPriceCents),
    trialPriceCents: offer.trialPriceCents ?? null,
  });

  return {
    amount: offer.amount,
    amountCents,
    isPresale: offer.isPresale,
    clientTransactionId,
    reference,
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
  const { amountCents, clientTransactionId, reference, isNewUser, plainPassword, userId } =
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
        reference,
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
  const { amount, amountCents, clientTransactionId, reference, isPresale, userId, isNewUser } =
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
    reference,
    responseUrl: `${frontendUrl}/pay-response`,
    lang: "es",
    timeZone: -5,
    // Correo de quien compra; Payphone pide teléfono y cédula en el formulario.
    email: guestData.email.toLowerCase().trim(),
    // Metadata para la UI: precio en dólares y si aplicó preventa.
    displayAmount: amount,
    ...(offer.coachingCheckout ? { isNewUser } : {}),
    isPresale,
    accessMonths: offer.accessMonths,
    bonusDays: offer.bonusDays ?? 0,
    environment,
    userId,
  };
}
