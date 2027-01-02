import { createHash } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { COACHING_PLANS } from "../../config/coaching";
import { getResend, getSender } from "../../helpers/email/client";
import { Payment } from "../../models/Payment";
import { ConversionVisit } from "../../models/Conversion";
import { campaignOrigin } from "../conversion.service";
import { payerLabel } from "../payment/reference";

const time = new Intl.DateTimeFormat("es-EC", {
  dateStyle: "medium", timeStyle: "medium", hourCycle: "h23", timeZone: "America/Guayaquil",
});
const pending = { environment: "prod", checkoutNotice: "pending", isTrial: { $ne: true } };

export async function deliverCheckoutNotice(clientTransactionId: string) {
  if (process.env.VERCEL_ENV !== "production") return;
  const filter = { ...pending, clientTransactionId };
  const payment = await Payment.findOne(filter, "createdAt plan amount payerName coachingCheckout.basics.name coachingCheckout.origin").lean();
  if (!payment || payment.plan === "reto") return;
  const key = createHash("sha256").update(clientTransactionId).digest("hex");
  const visit = await ConversionVisit.findOne({ attempts: key }, "channel creative").maxTimeMS(2000).lean().catch(() => null);
  const origin = campaignOrigin(visit) ?? campaignOrigin(payment.coachingCheckout?.origin);
  const source = origin ? origin.channel + " · " + origin.creative : "Sin atribución";
  const plan = COACHING_PLANS[payment.plan].brand;
  const name = payerLabel(payment);
  const amount = "$" + payment.amount.toFixed(2) + " USD";
  const { error } = await getResend().emails.send({
    from: getSender(),
    to: "diego@bakano.ec",
    subject: "Scarlett Academy · Intento de pago · " + plan + " · " + amount,
    text: [
      "Se preparó un pago de asesoría. Este aviso no confirma una compra.",
      "Fecha y hora de Ecuador: " + time.format(payment.createdAt),
      ...(name ? ["Nombre: " + name] : []),
      "Plan: " + plan,
      "Monto: " + amount,
      "Origen: " + source,
      "Consulta el estado actual en https://scarlettcordova.com/admin/asesorias",
    ].join("\n"),
  }, { idempotencyKey: "checkout-notice/" + key });
  if (error) throw new Error("No se pudo enviar el aviso de pago");
  await Payment.updateOne(filter, { $set: { checkoutNotice: "sent" } }, { timestamps: false });
}

export function notifyCheckout(clientTransactionId: string, tracking?: Promise<void>) {
  if (process.env.VERCEL_ENV !== "production") return;
  const failed = () => console.warn("[Asesorías] Aviso pendiente de reintento");
  try { waitUntil(Promise.resolve(tracking).then(() => deliverCheckoutNotice(clientTransactionId)).catch(failed)); } catch { failed(); }
}

// El cron de preventa recupera fallos de red y ejecuciones interrumpidas.
export async function retryCheckoutNotices() {
  if (process.env.VERCEL_ENV !== "production") return;
  const payments = await Payment.find({
    ...pending, createdAt: { $lte: new Date(Date.now() - 60_000) },
  }, "clientTransactionId").sort({ createdAt: 1 }).limit(20).maxTimeMS(3000).lean();
  const results = await Promise.allSettled(payments.map(p => deliverCheckoutNotice(p.clientTransactionId)));
  if (results.some(r => r.status === "rejected")) console.warn("[Asesorías] Avisos pendientes de reintento");
}
