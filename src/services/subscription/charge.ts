import { sendPurchaseEvent } from "../metaPixel.service";
import axios, { AxiosError } from "axios";
import { ISubscription } from "../../models/Subscription";
import { Payment } from "../../models/Payment";
import { User } from "../../models/User";
import { COACHING_PLANS } from "../../config/coaching";
import { getPayphoneCredentials } from "../payment/payphone";
import { paymentName, paymentReference } from "../payment/reference";
import {
  sendRenewalFailedEmail,
  sendRenewalReceiptEmail,
} from "../../helpers/email.helper";
import { addMonths, appUrl, cardLabel } from "./helpers";

const PAYPHONE_TOKEN_CHARGE_URL = "https://pay.payphonetodoesposible.com/api/transaction/web";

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
    optionalParameter: paymentReference(s.holder.name, `Renovación · Lett’S · ${COACHING_PLANS[s.plan].brand}`),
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

export type ChargeResult = "approved" | "declined" | "unknown";

export async function chargeOne(sub: ISubscription, now: Date): Promise<ChargeResult> {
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
    payerName: paymentName(sub.holder.name),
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
    const firstCharge = sub.isTrial;
    sub.isTrial = false;
    sub.chargingAt = null;
    await sub.save();
    if (user && accessUntil) {
      if (firstCharge && sub.environment === "prod") {
        await sendPurchaseEvent({
          email: user.email, value: sub.amountCents / 100, eventId: clientTransactionId,
          contentName: "Asesoría " + plan, eventSourceUrl: "https://scarlettcordova.com/asesorias",
        });
      }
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
