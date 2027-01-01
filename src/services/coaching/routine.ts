import { createHmac, randomBytes } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { EMAIL_GUIDANCE, HOUR } from "../../config/presaleReminders";
import { routineOptions, routineRows, type RoutineProfile } from "../../config/routine";
import { CustomError } from "../../errors/customError.error";
import { reminderId } from "../../models/PresaleReminder";
import { getResend } from "../../helpers/email/client";
import { RoutineLead, routineKey } from "../../models/RoutineLead";
import { dispatchReminders, parseRequest, requestReminders, sendRequestedRoutine } from "../presaleReminders.service";

function option<T extends string>(options: readonly T[], raw: unknown): T {
  const value = options.find(item => item === raw);
  if (!value) throw new CustomError("Revisa las opciones de tu rutina.", 400);
  return value;
}

function publicProfile({ place, goal, experience, completedFirst }: RoutineProfile): RoutineProfile {
  return { place, goal, experience, completedFirst };
}

function key(reference: unknown) {
  if (typeof reference !== "string" || !/^[a-f0-9]{64}$/.test(reference)) {
    throw new CustomError("Abre de nuevo tu rutina.", 400);
  }
  return routineKey(reference);
}

export async function createRoutine(input: unknown, address: string) {
  const body = (input ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new CustomError("Revisa tu nombre.", 400);
  }
  const profile = {
    place: option(routineOptions.place, body.place),
    goal: option(routineOptions.goal, body.goal),
    experience: option(routineOptions.experience, body.experience),
    completedFirst: false,
  };
  const { email } = parseRequest({ email: body.email, source: "plans", consent: true });
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new CustomError("La rutina no está disponible en este momento.", 503);
  const now = new Date();
  const networkKey = createHmac("sha256", secret).update("rutina:" + Math.floor(+now / HOUR) + ":" + address).digest("hex");
  if (await RoutineLead.countDocuments({ networkKey }).limit(30) >= 30) {
    throw new CustomError("Intenta más tarde.", 429);
  }
  const reference = randomBytes(32).toString("hex");
  let marketing = body.marketing === true;
  let newReminder = false;
  const lead = await RoutineLead.create({
    _id: key(reference), ...profile, name, email, marketing, networkKey,
    mailState: marketing ? "queued" : "unavailable", expiresAt: new Date(+now + 30 * 24 * HOUR),
  });
  if (marketing) {
    try {
      const created = await requestReminders({
        email, consent: true, source: "plans", consentVersion: EMAIL_GUIDANCE,
        focus: profile.place === "home_equipment" ? "casa" : profile.goal === "glutes" ? "gluteos" : "gym",
      }, address, now, reference);
      if (created) {
        newReminder = !!created.withdrawalToken;
        waitUntil(dispatchReminders(() => new Date(), reminderId(email)).catch(() => {
          console.warn("[Rutina] Envío pendiente de reintento");
        }));
      } else {
        marketing = await sendRequestedRoutine(email, reference, profile, now);
      }
    } catch {
      // El acceso a la sesión es independiente del correo.
      marketing = false;
    }
  }
  if (!marketing && lead.mailState === "queued") {
    await RoutineLead.updateOne({ _id: lead._id }, { $set: { mailState: "unavailable" } });
  }
  return { email, newReminder, data: { ...profile, reference, marketing, rows: routineRows(profile),
    mailState: marketing ? "queued" : "unavailable" } };
}

// El estado se consulta con la referencia privada de la sesión. Nunca se
// devuelve la dirección ni el identificador interno de Resend al navegador.
export async function routineMail(reference: unknown) {
  const lead = await RoutineLead.findOne({ _id: key(reference), expiresAt: { $gt: new Date() } })
    .select("mailState mailId expiresAt").lean();
  if (!lead) throw new CustomError("Tu rutina ya no está disponible.", 404);
  const state = lead.mailState ?? "unavailable";
  if (state !== "sent" || !lead.mailId || +lead.expiresAt - Date.now() < 30 * 24 * HOUR - 10 * 60_000) return { state };
  try {
    const { data } = await getResend().emails.get(lead.mailId);
    const event = data?.last_event;
    const outcome = event && ["delivered", "opened", "clicked"].includes(event) ? "delivered"
      : event && ["failed", "suppressed", "bounced", "canceled"].includes(event) ? "failed" : "sent";
    if (outcome !== "sent") {
      await RoutineLead.updateOne({ _id: lead._id, mailState: "sent" }, { $set: { mailState: outcome } });
    }
    return { state: outcome };
  } catch {
    // Una clave de solo envío no permite consultar la entrega.
    return { state };
  }
}

export async function loadRoutine(reference: unknown, completedFirst = false, email?: string) {
  const match = { _id: key(reference), expiresAt: { $gt: new Date() }, ...(email ? { email } : {}) };
  const lead = completedFirst
    ? await RoutineLead.findOneAndUpdate(match, { $set: { completedFirst: true } }, { new: true }).lean()
    : await RoutineLead.findOne(match).lean();
  if (!lead) throw new CustomError("Vuelve a crear tu rutina con el correo que usarás para pagar.", 404);
  return publicProfile(lead);
}

export async function routineForCheckout(reference: unknown, email: string, completedFirst: unknown) {
  return loadRoutine(reference, completedFirst === true, email);
}
