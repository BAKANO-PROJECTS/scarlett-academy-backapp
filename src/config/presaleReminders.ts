import { COACHING_LAUNCH, COACHING_PLANS } from "./coaching";
import { routineRows, type RoutineProfile } from "./routine";
import type { Reminder } from "../models/PresaleReminder";
import type { listPlans } from "../services/coaching/pricing";

export const HOUR = 3_600_000;
type Catalog = Awaited<ReturnType<typeof listPlans>>;
export const SITE = "https://scarlettcordova.com";
export const API = "https://scarlett-academy-backapp.vercel.app/api";
export const GUIDANCE = "guia-pesas-v2";
export const DIRECT_GUIDANCE = "guia-pesas-v3";
export const REGISTRATION_GUIDANCE = "guia-pesas-v4";
export const EMAIL_GUIDANCE = "guia-pesas-v5";
export const REGISTRATION_VERSIONS = [REGISTRATION_GUIDANCE, EMAIL_GUIDANCE];
export const GUIDE_VERSIONS = [GUIDANCE, DIRECT_GUIDANCE, ...REGISTRATION_VERSIONS];
export const REPLY_TO = "scarlett@scarlettcordova.com";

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
  ["¿En casa o en el gimnasio?", "Una rutina para tu semana", "En casa necesitas mancuernas. En el gimnasio entrenas con pesas y máquinas. Después del pago, responde siete preguntas para recibir una rutina adaptada a tus días y tu experiencia."],
  ["¿Cuánto pagas y cuándo se renueva?", "Antes de inscribirte", "Pagas el período completo con PayPhone. Al terminar, se renueva por el importe y la frecuencia que autorizaste. Puedes cancelar la renovación cuando quieras en Mi cuenta → Pagos y conservar tu acceso hasta el final del período pagado."],
  ["La preventa de Scarlett Academy está por cerrar", "Revisa el precio de lanzamiento", "Si ya elegiste cuánto tiempo quieres entrenar, puedes volver al pago desde este correo. Comprueba el importe antes de confirmar."],
  ["Últimas horas de la preventa de Scarlett Academy", "Hoy cierra la preventa", "Este es el último aviso. Si quieres empezar con el precio de preventa, completa el pago antes del cierre."],
];

export function reminderMessage(lead: Reminder, catalog: Catalog, now: Date, end: number, pendingPlan?: string, profile?: RoutineProfile) {
  if (GUIDE_VERSIONS.includes(lead.consentVersion)) return guidanceMessage(lead, catalog, now, pendingPlan, profile);
  const offers = catalog.plans.filter(p => p.available && p.isPresale && (!lead.plan || p.id === lead.plan));
  if (!offers.length) return null;
  const [subject, title, intro] = messages[lead.step - 1];
  const date = (ms: number, time = false) => new Date(ms).toLocaleString("es-EC", {
    timeZone: "America/Guayaquil", day: "numeric", month: "long",
    ...(time ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  });
  const prices = offers.map(p => p.bonusDays
    ? COACHING_PLANS[p.id].brand + " · 1 mes por <strong>$" + p.price + "</strong> y una semana extra de regalo en el primer período."
    : COACHING_PLANS[p.id].brand + " · " + p.months + " meses por <strong>$" + p.price +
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
    replyTo: process.env.GUIDANCE_REPLY_SECRET ? REPLY_TO : undefined,
    unsubscribeUrl: API + "/coaching/reminders/baja?t=" + lead.token,
    idempotencyKey: "scarlett-presale/" + lead._id + "/" + lead.step,
    copy: { subject, title, cta: lead.plan ? "Volver al plan " + offers[0].name : "Comparar los planes",
      paragraphs: [intro, prices, starts, "Cierre de preventa el " + date(end, true) + " (hora de Ecuador continental)."] },
  };
}

// Cada versión conserva la frecuencia aceptada al solicitar la guía.
export function nextGuidance(lead: Reminder, sent: Date, end: number) {
  if (!lead.confirmedAt) return null;
  const registration = REGISTRATION_VERSIONS.includes(lead.consentVersion);
  const delays = registration ? [0, 24, 24, 48, 72] : [0, 24, 48, 96];
  const next = +sent + (delays[lead.step] ?? (registration ? 7 : 14) * 24) * HOUR;
  const closing = end - 24 * HOUR;
  if (!lead.closingAt && closing >= +sent + 24 * HOUR && closing < next) {
    return { at: closing, step: lead.step + 1, closingAt: new Date(closing) };
  }
  return { at: next, step: lead.step + 1 };
}

const topics = [
  ["Tu equipo", "Mancuernas en casa o pesas y máquinas en el gimnasio. Elige el lugar donde puedes entrenar con regularidad y cuéntame cuántos días tienes."],
  ["Tu primera semana", "Empieza con ejercicios que puedas controlar. La academia te muestra las series y los descansos, y te ayuda a elegir tu primera carga."],
  ["Qué anotar en cada serie", "Guarda el peso, las repeticiones y cuántas más podías hacer. Así puedes comparar dos sesiones del mismo ejercicio."],
  ["Cómo elegir un plan", "Con Corona tienes entrenamiento personalizado y guía nutricional. Reina incluye también mi comunidad privada en Telegram. Con Reina VIP nos vemos en una videollamada grupal cada mes y en una individual cada 2 meses."],
  ["Un día de glúteos", "Mira cómo cambia el hip thrust según tu equipo. En casa puedes usar una mancuerna y un sofá firme. En el gimnasio puedes usar una barra o una máquina."],
  ["Tu rutina de espalda", "En casa puedes hacer remo con mancuernas. En el gimnasio tienes la opción de entrenar con poleas. La rutina se adapta a tu lugar de entrenamiento."],
  ["Por qué registramos los descansos", "Entre series, la academia marca el tiempo de descanso. Puedes concentrarte en tu siguiente ejercicio y ver qué falta para terminar la sesión."],
  ["Cómo cambia tu carga", "En tu próxima sesión verás el peso que usaste. La academia te sugiere mantenerlo o aumentarlo según tus repeticiones y el esfuerzo que registraste."],
  ["Tu primera fase", "Al inscribirte, responde siete preguntas sobre tu experiencia, objetivos y horarios. Con esas respuestas se arma tu primera fase de cuatro semanas."],
  ["Al volver al gimnasio", "¿Cuándo fue la última vez que hiciste una sesión de fuerza? El cuestionario distingue entre quien empieza y quien vuelve a entrenar después de una pausa."],
  ["Cómo organizar tu semana", "Elige los días que puedes reservar para tus pesas. En Mi asesoría verás tu calendario, el ejercicio que sigue y las series que ya completaste."],
  ["Seguimiento con Scarlett", "Con Reina VIP nos reunimos por videollamada en grupo cada mes para hablar de tus avances. También tenemos una videollamada individual cada dos meses."],
];

// Tres horarios de Ecuador continental, con un máximo de 72 horas
// desde el inicio del pago. Un envío retrasado nunca recupera turnos pasados.
export function nextCheckout(start: Date, after: Date) {
  const day = Math.floor(+after / (24 * HOUR)) * 24 * HOUR;
  for (const hour of [14, 19, 24, 38]) {
    const slot = day + hour * HOUR;
    if (slot > +after && slot >= +start + HOUR && slot < +start + 72 * HOUR) return new Date(slot);
  }
  return null;
}

function guidanceMessage(lead: Reminder, catalog: Catalog, now: Date, pendingPlan?: string, profile?: RoutineProfile) {
  const available = catalog.plans.filter(p => p.available);
  const directGuide = lead.consentVersion === EMAIL_GUIDANCE;
  const registration = REGISTRATION_VERSIONS.includes(lead.consentVersion);
  const pending = registration && lead.confirmedAt && lead.step > 2 && (!lead.checkoutReminderAt || lead.checkoutStartedAt)
    ? available.find(p => p.id === pendingPlan) : undefined;
  const plan = pending ?? available.find(p => p.id === lead.plan) ?? available.find(p => p.id === "monthly") ?? available[0];
  if (!plan) return null;
  const deadline = Date.parse(catalog.presale.deadline);
  const closing = catalog.presale.active && !!lead.closingAt && +lead.closingAt === deadline - 24 * HOUR &&
    +now < deadline && +now >= +lead.closingAt && (lead.sentAt.at(-1)?.getTime() ?? 0) < +lead.closingAt;
  const [title, intro] = topics[(lead.step - 2 + topics.length) % topics.length];
  const first = lead.step === 2;
  const confirm = !lead.confirmedAt;
  const focus = lead.focus || "gym";
  const register = registration && !first && !confirm;
  const url = new URL(confirm ? API + "/coaching/reminders/confirm" : SITE + (register ? "/asesorias" : "/preventa"));
  if (confirm) {
    url.searchParams.set("t", lead.token);
  } else {
    url.searchParams.set("enfoque", focus);
    url.searchParams.set(register ? "comprar" : "plan", plan.id);
    url.searchParams.set("utm_source", "email");
    url.searchParams.set("utm_medium", "email");
    url.searchParams.set("utm_campaign", "guia_pesas");
    url.searchParams.set("utm_content", pending ? "registro_pendiente" : lead.step < 100 ? "E" + lead.step : "general");
    if (!register) url.hash = closing || (lead.plan && !registration) ? "oferta" : "plan";
  }
  const date = (ms: number) => new Date(ms).toLocaleString("es-EC", {
    timeZone: "America/Guayaquil", day: "numeric", month: "long",
  });
  const offer = COACHING_PLANS[plan.id].brand + " · $" + plan.price + " USD por " + (plan.months === 1 ? "1 mes" : plan.months + " meses") +
    (plan.bonusDays ? " y una semana extra en el primer período." : ".");
  const copy = confirm ? {
    title: "Confirma tu guía de pesas", subject: "Confirma los correos de Scarlett Academy",
    paragraphs: ["Pediste información sobre las asesorías de Scarlett Academy. Confirma si quieres recibir la guía, los precios y las novedades de los planes.",
      "Recibirás tres correos la primera semana, un aviso de cierre si hay preventa y después un correo cada dos semanas. Puedes darte de baja en cualquier momento."],
    cta: "Confirmar mi solicitud",
  } : {
    subject: closing ? "Cierre de preventa de Scarlett Academy" : first ? "Tu guía de pesas con Scarlett" : title + " · Scarlett Academy",
    title: closing ? "Último día de preventa" : first ? "Tu primera sesión con pesas" : title,
    paragraphs: [closing ? "El precio de preventa termina el " + date(deadline) + " a las 23:59 en Ecuador." : intro,
      first ? "Te muestro un ejemplo de rutina con tres ejercicios, series y repeticiones. En tu plan, la academia te guía en cada descanso y te sugiere la próxima carga." : "",
      offer, +now < Date.parse(COACHING_LAUNCH) ? "Tu plan empieza el " + date(Date.parse(COACHING_LAUNCH)) + "." : "Tu plan empieza al confirmar el pago.",
      "Pagas el período completo por PayPhone. Al finalizar, tu plan se renueva automáticamente por el mismo importe.",
      "<strong>Puedes cancelar la renovación cuando quieras.</strong> Entra en Mi cuenta → Pagos antes del próximo cobro. Conservas el acceso hasta el final del período que ya pagaste."],
    cta: registration ? "Ver mi rutina de ejemplo" : lead.plan || closing ? "Ver mi plan" : "Ver una rutina de ejemplo",
  };
  if (first && directGuide && lead.routineReference) {
    url.pathname = "/rutina";
    url.search = "";
    url.hash = "r=" + lead.routineReference;
    copy.subject = "Tu rutina de Lett’s by Scarlett Córdova";
    copy.title = "Tu rutina está lista";
    copy.paragraphs[0] = profile
      ? "Estos son tus tres ejercicios " + (profile.place === "gym" ? "para el gym" : "para entrenar en casa") + "."
      : "Preparé tu sesión según tu objetivo, tu experiencia y dónde entrenas.";
    copy.paragraphs[1] = profile ? routineRows(profile)
      .map(({ exercise, sets }) => "<strong>" + exercise + "</strong> · " + sets).join("<br>") : "";
    copy.paragraphs.splice(2, 0, "Abre tu rutina para ver los primeros 20 segundos de la clase. Tu enlace estará disponible durante 30 días.");
    copy.cta = "Ver mi rutina";
  } else if (first && directGuide) {
    const routine = focus === "gluteos"
      ? "Glúteos en el gimnasio · Hip thrust con barra (4 × 8–10), sentadilla búlgara con mancuernas (3 × 8–10 por lado) y peso muerto rumano con barra (3 × 8–10)."
      : focus === "casa"
        ? "En casa · Sentadilla con mancuerna (3 × 10–12), remo con mancuernas (3 × 10–12) y press de hombros con mancuernas (3 × 8–12)."
        : "En el gimnasio · Prensa de piernas (3 × 10–12), hip thrust en máquina o con barra (3 × 10–12) y jalón al pecho (3 × 10–12).";
    copy.subject = "Tu rutina de ejemplo y los precios de Scarlett Academy";
    copy.title = "Entrena conmigo";
    copy.paragraphs[0] = "Te comparto tres ejercicios para que veas cómo entrenamos. En Lett’S tu rutina se adapta a tu experiencia, horarios y equipo. Entrena a tu ritmo con videos pregrabados. No hay clases en vivo. También recibes una guía nutricional. Con Reina y Reina VIP tienes acceso a nuestra comunidad privada en Telegram.";
    copy.paragraphs[1] = routine;
    copy.paragraphs[2] = available.map(p => "<strong>" + COACHING_PLANS[p.id].brand + " · $" + p.price + " USD</strong> por " +
      (p.months === 1 ? "1 mes" : p.months + " meses") + (p.bonusDays ? " + 7 días de regalo" : "")).join("<br>");
    if (catalog.presale.active) copy.paragraphs.push("Precios de preventa hasta el " + date(deadline) + " a las 23:59 en Ecuador.");
  }
  if (register) {
    copy.cta = pending ? "Continuar mi registro" : "Registrarme";
    if (pending && lead.checkoutStartedAt) {
      const index = [9, 14, 19].indexOf((now.getUTCHours() + 19) % 24);
      const topics = [
        ["¿Retomamos tu inscripción?", "Tu plan está listo para pagar", "¿Te quedó alguna duda? Puedes responderme aquí y te ayudo a terminar tu inscripción."],
        ["Tu plan de Lett’s en PayPhone", "Revisa tu plan", "Revisa el importe y la duración de tu plan antes de continuar. Si ya pagaste, espera la confirmación de PayPhone."],
        ["¿Seguimos entrenando juntas?", "Continúa con Scarlett", "Entra a Lett’s para retomar tu inscripción. Si necesitas ayuda para pagar, escríbeme respondiendo a este correo."],
      ];
      const [subject, title, intro] = topics[Math.max(index, 0)]!;
      copy.subject = subject;
      copy.title = title;
      copy.paragraphs[0] = intro;
      copy.paragraphs[1] = "Si ya pagaste, revisa la confirmación antes de volver a intentarlo.";
      copy.cta = "Continuar mi pago";
      if (catalog.presale.active) copy.paragraphs.push("Preventa hasta el " + date(deadline) + " a las 23:59 en Ecuador.");
    } else if (pending) {
      copy.subject = "¿Pudiste completar tu registro en Scarlett Academy?";
      copy.title = "¿Te ayudo a terminar tu registro?";
      copy.paragraphs[0] = "Si te quedaste en el paso de PayPhone, revisa primero si recibiste la confirmación de pago. Si ya pagaste, responde a este correo y revisamos tu acceso.";
      copy.paragraphs[1] = "Si te quedó una duda sobre tu plan o cómo pagar, puedes responderme aquí. Para retomar tu registro, revisa el importe y confirma en PayPhone.";
      if (closing) copy.paragraphs.push("La preventa termina el " + date(deadline) + " a las 23:59 en Ecuador.");
    } else if (!closing && lead.step === 3) {
      copy.subject = plan.id === "monthly" ? "¿Y si solo quiero entrenar un mes?" : "¿Puedo cancelar la renovación de mi plan?";
      copy.title = "Tú decides si continúas";
      copy.paragraphs[0] = plan.id === "monthly"
        ? "Puedes empezar con un mes y decidir después si sigues. En tu primera sesión anota los kilos y las repeticiones. Cuatro semanas después, compara ese registro con tu última sesión."
        : "Elige el tiempo que quieres entrenar conmigo. Durante tu primer mes, registra las cargas de cada ejercicio para saber cuándo subir el peso y comparar tus avances.";
    } else if (!closing && lead.step === 4) {
      copy.subject = "¿Cómo eliges el peso de tu próxima serie?";
      copy.title = "Tu siguiente carga";
      copy.paragraphs[0] = "Si hiciste diez repeticiones y podías hacer tres más, anota ese esfuerzo junto con los kilos. La academia usa tu registro para sugerirte la próxima carga. Si tienes dudas sobre tu equipo, respóndeme aquí.";
    }
  }
  return {
    to: lead.email, day: lead.step, ctaUrl: url.href, replyTo: REPLY_TO,
    ...(pending ? { checkoutReminderAt: now, plan: pending.id } : {}),
    unsubscribeUrl: API + "/coaching/reminders/baja?t=" + lead.token,
    idempotencyKey: "scarlett-guidance/" + lead._id + "/" + lead.step, copy,
  };
}
