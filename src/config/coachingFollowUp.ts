/**
 * Seguimiento por correo a quien llenó el formulario y no pagó: un correo por
 * día durante 15 días. Días 1–7 sin descuento, 8–11 cupón de 10 %, 12–15 de 15 %.
 * El cupón es único, va a nombre de la clienta y solo vale con su formulario.
 * Durante la preventa no aplica a los planes que ya están rebajados.
 */
import type { CoachingAnswers } from "./coaching";

export const FOLLOW_UP_DAYS = 15;
const DAY_MS = 86_400_000;

export const COUPON_TIERS = [
  { fromDay: 8, toDay: 11, percent: 10 },
  { fromDay: 12, toDay: 15, percent: 15 },
] as const;

/** Día del seguimiento (1..15) según cuándo llenó el formulario; 0 si aún no toca. */
export function followUpDay(createdAt: Date, now: Date): number {
  return Math.floor((now.getTime() - createdAt.getTime()) / DAY_MS);
}

export function tierForDay(day: number) {
  return COUPON_TIERS.find((t) => day >= t.fromDay && day <= t.toDay) ?? null;
}

/** El cupón vence al terminar el último día de su tramo (contado desde el formulario). */
export function tierValidUntil(createdAt: Date, toDay: number): Date {
  return new Date(createdAt.getTime() + (toDay + 1) * DAY_MS);
}

/** Código legible y único: SC-NICOLE-7Q3K. */
export function couponCode(name: string, random: string): string {
  const first = (name.trim().split(/\s+/)[0] || "CLIENTA")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 10) || "CLIENTA";
  return `SC-${first}-${random.toUpperCase()}`;
}

// ---------- Textos, armados con sus respuestas ----------

const GOAL: Record<CoachingAnswers["goal"], string> = {
  fat_loss: "bajar grasa y verte más definida",
  muscle: "ganar músculo, sobre todo pierna y glúteo",
  both: "bajar grasa y ganar músculo",
  strength: "ganar fuerza y sentirte mejor",
};
const PLACE: Record<CoachingAnswers["place"], string> = {
  gym: "en el gimnasio",
  home_equipment: "en casa con mancuernas o bandas",
  home_none: "en casa sin equipo",
};
const DAYS: Record<CoachingAnswers["days"], string> = { "2-3": "2 o 3 días", "4": "4 días", "5+": "5 o más días" };
const BLOCKER: Record<CoachingAnswers["blocker"], { name: string; answer: string }> = {
  gym_lost: { name: "no saber qué hacer en el gym", answer: "Tu plan te dice qué ejercicio hacer, cuántas series, cuántas repeticiones y cuánto descansar. Llegas y sabes qué toca." },
  fear_weights: { name: "el miedo a las pesas", answer: "El miedo a las pesas se va con ejercicios guiados y éxitos tempranos. La primera semana es para aprender la técnica y encontrar tus cargas." },
  consistency: { name: "la constancia", answer: "Un plan con días fijos y una progresión clara es más fácil de sostener que la motivación del lunes." },
  food: { name: "la comida", answer: "El cardio es salud y gasto diario, nunca un castigo por lo que comiste. Tu plan parte de cómo es hoy tu relación con la comida." },
  time: { name: "la falta de tiempo", answer: "Con pocos días bien usados, entrenar cuerpo completo te da más frecuencia por músculo que dividir por zonas." },
  plateau: { name: "el estancamiento", answer: "Lo que saca del estancamiento es registrar tus cargas y progresar con un plan, no cambiar de ejercicios cada semana." },
};

export interface FollowUpContext {
  firstName: string;
  answers: CoachingAnswers;
  planName: string;
  coupon: { code: string; percent: number; validUntil: string } | null;
  annualPresale: boolean;
  /** Modo "solo preventa": sin cupones, los correos 7–15 empujan la preventa. */
  presaleOnly?: { price: number; regular: number; until: string } | null;
}

export interface FollowUpCopy {
  subject: string;
  title: string;
  paragraphs: string[];
  cta: string;
}

function presaleCopy(day: number, n: string, goal: string, p: NonNullable<FollowUpContext["presaleOnly"]>): FollowUpCopy {
  const save = p.regular - p.price;
  const line = `El Anual VIP está a <strong>$${p.price}</strong> hasta el ${p.until}. Después vuelve a $${p.regular}: si esperas, pagas $${save} más.`;
  const copies: Record<number, FollowUpCopy> = {
    7: { subject: `${n}, la preventa termina el ${p.until}`, title: "La preventa tiene fecha", paragraphs: [line, "Es la única forma de entrar ahora: los demás planes se abren después de la preventa."], cta: "Asegurar mi preventa" },
    8: { subject: `Ahorras $${save} si entras ahora`, title: `$${save} menos, solo en preventa`, paragraphs: [line], cta: "Asegurar mi preventa" },
    9: { subject: "Todo un año con Scarlett", title: "Lo que incluye tu año", paragraphs: ["Reunión personal con Scarlett cada 2 meses, acceso directo a ella, reunión grupal todos los meses y entrada gratis a sus eventos.", line], cta: "Quiero el Anual VIP" },
    10: { subject: `Tu plan para ${goal} sigue guardado`, title: "Tu formulario sigue aquí", paragraphs: [`Seguimos guardando tus respuestas para ${goal}.`, line], cta: "Asegurar mi preventa" },
    11: { subject: "Cupos limitados en el Anual VIP", title: "El anual tiene cupos", paragraphs: ["Cada alumna anual tiene reuniones personales con Scarlett, por eso el anual se vende con cupo limitado.", line], cta: "Asegurar mi cupo" },
    12: { subject: "Mensual vs. anual: la cuenta", title: "Haz la cuenta", paragraphs: [`Pagando mes a mes, un año cuesta $444. En preventa, el Anual VIP cuesta $${p.price}: ahorras $${444 - p.price}.`, line], cta: "Asegurar mi preventa" },
    13: { subject: "Scarlett, en vivo, todo el año", title: "Scarlett cerca", paragraphs: ["Reuniones grupales cada mes y, en el anual, reuniones personales y un canal directo con ella.", line], cta: "Quiero el Anual VIP" },
    14: { subject: `${n}, quedan pocos días de preventa`, title: "Quedan pocos días", paragraphs: [line], cta: "Asegurar mi preventa" },
    15: { subject: "Nuestro último correo", title: "Te esperamos", paragraphs: [line, "Este es nuestro último correo. Tu formulario sigue en scarlettcordova.com/asesorias."], cta: "Asegurar mi preventa" },
  };
  return copies[day];
}

/** Copy del día `day` (1..15). */
export function followUpCopy(day: number, c: FollowUpContext): FollowUpCopy {
  if (c.presaleOnly && day >= 7) return presaleCopy(day, c.firstName, GOAL[c.answers.goal], c.presaleOnly);
  const n = c.firstName;
  const goal = GOAL[c.answers.goal];
  const place = PLACE[c.answers.place];
  const days = DAYS[c.answers.days];
  const blocker = BLOCKER[c.answers.blocker];
  const couponLine = c.coupon
    ? `Tu cupón <strong>${c.coupon.code}</strong> te da <strong>${c.coupon.percent}% de descuento</strong> y vence el ${c.coupon.validUntil}. Es único e intransferible: solo funciona con tu formulario.${c.annualPresale ? " El Anual VIP ya está en preventa, así que el cupón aplica al Mensual y al Semestral." : ""}`
    : "";
  const days1to15: Record<number, FollowUpCopy> = {
    1: { subject: `${n}, tu plan ${c.planName} te está esperando`, title: "Tu plan está casi listo", paragraphs: [`Nos contaste que quieres ${goal}, entrenando ${place}, ${days} por semana.`, "Con eso Scarlett arma tu Fase 1. Solo falta que elijas tu plan."], cta: "Ver mi plan" },
    2: { subject: "Así se ven tus primeras 4 semanas", title: "Tu Fase 1, semana a semana", paragraphs: ["Semana 1: aprendes la técnica y encuentras tus cargas.", "Semanas 2 y 3: subes carga o repeticiones.", "Semana 4: la más exigente del bloque. Después se ajusta tu Fase 2 con lo que reportes."], cta: "Empezar mi Fase 1" },
    3: { subject: `${n}, sobre ${blocker.name}`, title: "Lo que te ha frenado", paragraphs: [`Marcaste que lo que te frenó fue ${blocker.name}.`, blocker.answer], cta: "Ver mi plan" },
    4: { subject: "Nada es igual para todas", title: "Tu plan sale de tus respuestas", paragraphs: ["Tu objetivo, cómo responde tu cuerpo, tu experiencia con pesas, dónde y cuántos días entrenas, tus lesiones y tu relación con la comida.", "Todo eso decide tus ejercicios, tus días y cómo avanzas. Por eso no es una rutina copiada."], cta: "Elegir mi plan" },
    5: { subject: "Scarlett ya tiene tus 7 respuestas", title: "Ella revisa cada formulario", paragraphs: ["Antes de armar un plan, Scarlett lee el formulario completo.", "Si marcaste una lesión o una condición de salud, la revisa antes de enviarte nada."], cta: "Ver mi plan" },
    6: { subject: `Entrenar ${place} también funciona`, title: "Donde puedas, como puedas", paragraphs: [`Tu plan está pensado para entrenar ${place}.`, "En casa, si no hay más peso, se progresa con bandas más fuertes, más repeticiones, bajadas lentas de 3 segundos o pausas abajo."], cta: "Ver mi plan" },
    7: { subject: "Mañana tenemos algo para ti", title: "Atenta a tu correo mañana", paragraphs: ["Mañana te llega un cupón con descuento, solo para ti.", `Mientras tanto, tu plan ${c.planName} sigue guardado con tus respuestas.`], cta: "Ver mi plan" },
    8: { subject: `${n}, tu cupón de ${c.coupon?.percent ?? 10}%: ${c.coupon?.code ?? ""}`, title: "Un descuento solo para ti", paragraphs: [couponLine, "Lo aplicamos solo al abrir tu plan desde este correo."], cta: "Usar mi cupón" },
    9: { subject: "Tu descuento sigue activo", title: "Tu cupón sigue activo", paragraphs: [`Seguimos guardando tu plan para ${goal}.`, couponLine], cta: "Usar mi cupón" },
    10: { subject: "Qué incluye tu asesoría", title: "Lo que recibes", paragraphs: ["Tu plan por fases, armado con tus respuestas, en casa o en el gimnasio.", "Eventos exclusivos de Scarlett, descuentos en marcas aliadas y comunidad de alumnas.", couponLine], cta: "Usar mi cupón" },
    11: { subject: "Hoy vence tu descuento", title: "Último día de tu cupón", paragraphs: [couponLine, "Mañana te llega uno nuevo, pero este vence hoy."], cta: "Usar mi cupón hoy" },
    12: { subject: `${n}, subimos tu descuento a ${c.coupon?.percent ?? 15}%`, title: "Más descuento para ti", paragraphs: [couponLine, "Es el descuento más alto que vamos a darte."], cta: "Usar mi cupón" },
    13: { subject: "Scarlett, en vivo", title: "Lo que viene con tu plan", paragraphs: ["Reuniones grupales con Scarlett, y en el anual reuniones personales y un canal directo con ella.", couponLine], cta: "Usar mi cupón" },
    14: { subject: "Quedan 2 días de tu descuento", title: "Quedan 2 días", paragraphs: [`Tu plan para ${goal}, entrenando ${place}, sigue guardado.`, couponLine], cta: "Usar mi cupón" },
    15: { subject: "Último día: tu descuento vence hoy", title: "Hoy es el último día", paragraphs: [couponLine, "Este es nuestro último correo. Si más adelante quieres empezar, tu formulario sigue en scarlettcordova.com/asesorias."], cta: "Usar mi cupón hoy" },
  };
  return days1to15[day];
}
