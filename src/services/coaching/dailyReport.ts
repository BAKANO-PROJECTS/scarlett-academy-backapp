import { COACHING_PLANS } from "../../config/coaching";
import { HOUR } from "../../config/presaleReminders";
import { getResend, getSender } from "../../helpers/email/client";
import { ConversionVisit } from "../../models/Conversion";
import { Payment } from "../../models/Payment";
import { PresaleReminder } from "../../models/PresaleReminder";
import { Setting } from "../../models/Setting";
import { campaignOrigin } from "../conversion.service";
import { payerLabel } from "../payment/reference";

const format = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Guayaquil" });
const status = { approved: "Aprobado", pending: "Pendiente", failed: "Fallido", canceled: "Cancelado" };

// El cron ya corre cada cinco minutos. La marca persistente y la clave de
// Resend evitan duplicados incluso cuando dos ejecuciones coinciden.
export async function dailyReport(now = new Date()) {
  if (process.env.VERCEL_ENV !== "production") return;
  const day = format.format(now);
  const start = new Date(day + "T00:00:00-05:00");
  if (+now < +start + 8 * HOUR) return;
  const key = "scarlett-resumen-" + day;
  if (await Setting.exists({ key })) return;
  const from = new Date(+start - 24 * HOUR);
  const range = { $gte: from, $lte: now };
  const [visits, leads, payments] = await Promise.all([
    ConversionVisit.aggregate([
      { $match: { day: { $gte: format.format(from), $lte: day } } },
      { $group: { _id: "$day", views: { $sum: 1 }, selections: { $sum: { $cond: ["$selectedPlan", 1, 0] } },
        opened: { $sum: { $cond: ["$guideOpened", 1, 0] } },
        started: { $sum: { $cond: ["$guideStarted", 1, 0] } },
        submitted: { $sum: { $cond: ["$guideSubmitted", 1, 0] } } } },
    ]),
    PresaleReminder.aggregate([
      { $match: { $or: ["consentAt", "sentAt", "checkoutReminderAt", "repliedAt", "unsubscribedAt", "purchasedAt"]
        .map(field => ({ [field]: range })) } },
      { $project: { _id: 0, consentAt: 1, sentAt: 1, checkoutReminderAt: 1, repliedAt: 1, unsubscribedAt: 1, purchasedAt: 1 } },
    ]),
    Payment.find({
      environment: "prod", isTrial: { $ne: true }, plan: { $ne: "reto" },
      "coachingCheckout.termsAcceptedAt": { $exists: true }, createdAt: range,
    }, "createdAt status amount plan payerName coachingCheckout.basics.name coachingCheckout.origin").sort({ createdAt: -1 }).lean(),
  ]);
  const lines = ["Scarlett Academy · Resumen al " + day + " a las " +
    now.toLocaleTimeString("es-EC", { timeZone: "America/Guayaquil", hourCycle: "h23" }) + " en Ecuador."];
  for (const date of [from, start]) {
    const label = format.format(date);
    const onDay = (value?: Date) => !!value && format.format(value) === label;
    const count = (field: string) => leads.filter(lead => onDay(lead[field])).length;
    const visit = visits.find(row => row._id === label);
    const attempts = payments.filter(p => onDay(p.createdAt));
    const approved = attempts.filter(p => p.status === "approved");
    const total = approved.reduce((sum, p) => sum + p.amount, 0);
    lines.push("", label, "Visitas medidas " + (visit?.views ?? 0) + " · Selecciones de plan " + (visit?.selections ?? 0),
      "Formulario de guía · Aperturas " + (visit?.opened ?? 0) + " · Escritura iniciada " + (visit?.started ?? 0) +
      " · Envíos aceptados " + (visit?.submitted ?? 0),
      "Solicitudes " + count("consentAt") + " · Correos aceptados " + leads.flatMap(l => l.sentAt).filter(onDay).length +
      " · Avisos de pago pendiente " + count("checkoutReminderAt"),
      "Respuestas " + count("repliedAt") + " · Bajas " + count("unsubscribedAt") + " · Compras con seguimiento " + count("purchasedAt"),
      "Intentos " + attempts.length + " · Aprobados " + approved.length + " · Total aprobado $" + total.toFixed(2));
    for (const payment of attempts.slice(0, 20)) {
      const origin = campaignOrigin(payment.coachingCheckout?.origin);
      const plan = payment.plan === "reto" ? "Reto" : COACHING_PLANS[payment.plan].brand;
      const name = payerLabel(payment);
      lines.push(payment.createdAt.toLocaleTimeString("es-EC", { timeZone: "America/Guayaquil", hourCycle: "h23" }) +
        (name ? " · " + name : "") + " · " + plan + " · $" + payment.amount.toFixed(2) + " · " + status[payment.status] +
        (origin ? " · " + origin.channel + " / " + origin.creative : ""));
    }
    if (attempts.length > 20) lines.push("Los demás intentos están en el panel.");
  }
  lines.push("", "Estado de los intentos creados en cada fecha según la academia al momento del envío.",
    "Panel https://scarlettcordova.com/admin/asesorias");
  const { error } = await getResend().emails.send({
    from: getSender(), to: "diego@bakano.ec", subject: "Scarlett Academy · Resumen de ventas · " + day,
    text: lines.join("\n"),
  }, { idempotencyKey: key });
  if (error) throw new Error("No se pudo enviar el resumen");
  await Setting.updateOne({ key }, { $setOnInsert: { value: now } }, { upsert: true });
}
