import { COACHING_LAUNCH } from "./coaching";
import type { Reminder } from "../models/PresaleReminder";
import type { listPlans } from "../services/coaching/pricing";

export const HOUR = 3_600_000;
type Catalog = Awaited<ReturnType<typeof listPlans>>;
export const SITE = "https://scarlettcordova.com";
export const API = "https://scarlett-academy-backapp.vercel.app/api";

// Saltar los hitos que se solapan. Jamás recuperar de golpe los envíos vencidos.
export function nextReminder(lead: Pick<Reminder, "step" | "consentAt">, sent: Date, end: number) {
  const candidates = [
    { step: 2, at: +lead.consentAt + 24 * HOUR },
    { step: 3, at: +lead.consentAt + 72 * HOUR },
    { step: 4, at: end + 1 - 36 * HOUR },
    { step: 5, at: end + 1 - 6 * HOUR },
  ].filter(c => c.step > lead.step && c.at < end && c.at >= +sent + 12 * HOUR);
  // Si una explicación coincide con un aviso de cierre, tiene prioridad el cierre.
  return candidates.filter(c => c.step >= 4 || !candidates.some(last => last.step >= 4 &&
    Math.abs(c.at - last.at) < 12 * HOUR)).sort((a, b) => a.at - b.at)[0] ?? null;
}

const messages = [
  ["Los planes de Scarlett Academy que pediste", "Elige tu plan", "Aquí tienes los precios y el enlace para continuar cuando quieras. Pedir estos avisos no genera ningún cobro."],
  ["¿En casa o en el gimnasio?", "Una rutina para tu semana", "Después del pago completas un cuestionario. Cuéntame cuántos días puedes entrenar, dónde lo harás y qué equipo tienes. Con esas respuestas preparo tu rutina."],
  ["¿Cuánto pagas y cuándo se renueva?", "Antes de inscribirte", "Pagas el período completo con PayPhone. Al terminar, se renueva por el importe y la frecuencia que autorizaste. Puedes cancelar la renovación en Mi cuenta → Pagos."],
  ["La preventa de Scarlett Academy está por cerrar", "Revisa el precio de lanzamiento", "Si ya elegiste cuánto tiempo quieres entrenar, puedes volver al pago desde este correo. Comprueba el importe antes de confirmar."],
  ["Últimas horas de la preventa de Scarlett Academy", "Hoy cierra la preventa", "Este es el último aviso. Si quieres empezar con el precio de preventa, completa el pago antes del cierre."],
];

export function reminderMessage(lead: Reminder, catalog: Catalog, now: Date, end: number) {
  const offers = catalog.plans.filter(p => p.available && p.isPresale && (!lead.plan || p.id === lead.plan));
  if (!offers.length) return null;
  const [subject, title, intro] = messages[lead.step - 1];
  const date = (ms: number, time = false) => new Date(ms).toLocaleString("es-EC", {
    timeZone: "America/Guayaquil", day: "numeric", month: "long",
    ...(time ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  });
  const prices = offers.map(p => p.bonusDays
    ? p.name + " · 1 mes por <strong>$" + p.price + "</strong> y una semana extra de regalo en el primer período."
    : p.name + " · " + p.months + " meses por <strong>$" + p.price +
    "</strong> (precio normal $" + p.regularPrice + ")").join("<br>");
  const starts = +now < Date.parse(COACHING_LAUNCH)
    ? "Si compras ahora, los meses de tu nuevo plan cuentan desde el " + date(Date.parse(COACHING_LAUNCH)) + "."
    : "Tu nuevo plan empieza cuando se aprueba el pago.";
  const url = new URL(lead.plan ? "/asesorias" : "/#precios", SITE);
  if (lead.plan) url.searchParams.set("comprar", lead.plan);
  url.searchParams.set("utm_source", "email");
  url.searchParams.set("utm_medium", "email");
  url.searchParams.set("utm_campaign", "preventa_enero_2027");
  url.searchParams.set("utm_content", "aviso_" + lead.step);
  return {
    to: lead.email, day: lead.step, ctaUrl: url.href,
    unsubscribeUrl: API + "/coaching/reminders/baja?t=" + lead.token,
    idempotencyKey: "scarlett-presale/" + lead._id + "/" + lead.step,
    copy: { subject, title, cta: lead.plan ? "Volver al plan " + offers[0].name : "Comparar los planes",
      paragraphs: [intro, prices, starts, "Cierre de preventa el " + date(end, true) + " (hora de Ecuador continental)."] },
  };
}
