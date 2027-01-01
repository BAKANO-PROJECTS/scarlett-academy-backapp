import { Types } from "mongoose";
import { CustomError } from "../errors/customError.error";
import { CoachingIntake, type ICoachingIntake } from "../models/CoachingIntake";
import { TrainingPlan, type ITrainingPlan } from "../models/TrainingPlan";
import { WorkoutLog } from "../models/WorkoutLog";
import { Payment } from "../models/Payment";
import { routineRows } from "../config/routine";
import { User } from "../models/User";
import { mobilityVideos, signedEmbed, trainingVideos } from "./coaching/stream";
import { TEMPLATES } from "../config/trainingTemplates";
import { WEEKS, buildDays, buildSchedule, chooseTemplate, isBig, parseDose, suggestNext, type LoggedSet, type PlanDay } from "../config/trainingAlgorithm";

/**
 * Título que ve la clienta. Los títulos de las plantillas ("la flaca que quiere
 * pierna") son el arquetipo interno: solo los ve Scarlett.
 */
function clientTitle(key: string, place: "gym" | "home", dayCount: number): string {
  const base: Record<string, string> = {
    mama_sin_tiempo: "Cuerpo completo",
    flaca_pierna: "Superior e inferior",
    estancada: "Bloques por zonas",
    mas_40_salud: "Fuerza de cuerpo completo",
  };
  return `${base[key] ?? "Tu plan"} · ${dayCount} días por semana${place === "home" ? " en casa" : ""}`;
}

/** Arma la Fase 1 de un formulario pagado (una sola vez por formulario). */
export async function ensurePlanForIntake(intake: ICoachingIntake) {
  if (!intake.user) return null;
  const existing = await TrainingPlan.findOne({ intake: intake._id });
  if (existing) return existing;
  const choice = chooseTemplate(intake.answers, intake.basics.age, intake.archetype);
  const template = TEMPLATES[choice.key];
  const days = buildDays(template, choice.place, intake.answers.conditions);
  const schedule = buildSchedule(days.map((d) => d.key), intake.answers.daysPerWeek);
  return TrainingPlan.create({
    user: intake.user,
    intake: intake._id,
    templateKey: choice.key,
    place: choice.place,
    title: clientTitle(choice.key, choice.place, schedule[0]!.length),
    summary: template.summary,
    why: template.why,
    extra: template.extra ?? null,
    reason: choice.reason,
    days,
    schedule,
    status: intake.alerts?.some(a => a === "injury" || a === "medical_authorization") ? "review" : "active",
  });
}

async function planForUser(userId: string): Promise<ITrainingPlan | null> {
  const plan = await TrainingPlan.findOne({ user: userId }).sort({ createdAt: -1 });
  if (plan) return plan;
  const user = await User.findById(userId).lean();
  if (!user) return null;
  const intake = await CoachingIntake.findOne({
    status: "paid",
    $or: [{ user: user._id }, { "basics.email": user.email }],
  }).sort({ paidAt: -1 });
  if (!intake) return null;
  if (!intake.user) { intake.user = user._id as Types.ObjectId; await intake.save(); }
  return ensurePlanForIntake(intake);
}

/** Último registro de cada ejercicio (por nombre: el mismo ejercicio puede repetirse en días distintos). */
function lastByName(logs: { entries: { name: string; sets: LoggedSet[] }[] }[]) {
  const last = new Map<string, LoggedSet[]>();
  for (const log of logs) for (const e of log.entries) if (!last.has(e.name) && e.sets.length) last.set(e.name, e.sets);
  return last;
}

// La primera clase pertenece al pago que originó el plan, incluso si
// el cuestionario posterior cambia los ejercicios del calendario.
async function purchasedLesson(userId: string, intake: Types.ObjectId) {
  const payment = await Payment.findOne({ _id: intake, user: userId, status: "approved", reversedAt: null,
    "coachingCheckout.routine": { $exists: true } }).select("coachingCheckout.routine").lean();
  const profile = payment?.coachingCheckout?.routine;
  const first = profile && routineRows(profile)[0];
  return first?.clip ? { key: first.clip, exercise: first.exercise } : null;
}

export async function trainingVideo(userId: string, key: string) {
  const user = await User.findById(userId).select("accessUntil").lean();
  if (!user?.accessUntil || user.accessUntil <= new Date()) throw new CustomError("Tu acceso no está activo", 403);
  const plan = await TrainingPlan.findOne({ user: userId }).sort({ createdAt: -1 }).select("status days intake").lean();
  if (plan?.status !== "active") throw new CustomError("Tu plan aún no está disponible", 403);
  const videos = trainingVideos();
  const assigned = plan.days.some(day => day.exercises.some(ex => videos[ex.name] === key));
  if (!assigned && !mobilityVideos().includes(key)) {
    const lesson = plan.intake && await purchasedLesson(userId, plan.intake);
    if (lesson?.key !== key) throw new CustomError("Video no disponible", 404);
  }
  const video = signedEmbed(key, user.accessUntil);
  if (!video) throw new CustomError("Video no disponible", 404);
  return video;
}

export async function getPlan(userId: string) {
  const plan = await planForUser(userId);
  if (!plan) return { plan: null };
  const logs = await WorkoutLog.find({ plan: plan._id }).sort({ completedAt: -1 }).lean();
  const done = new Set(logs.map((l) => `${l.week}-${l.session}`));
  let next: { week: number; session: number; dayKey: string } | null = null;
  for (let w = 0; w < plan.schedule.length && !next; w++) {
    for (let s = 0; s < plan.schedule[w]!.length; s++) {
      if (!done.has(`${w + 1}-${s}`)) { next = { week: w + 1, session: s, dayKey: plan.schedule[w]![s]! }; break; }
    }
  }
  const last = lastByName(logs);
  // Sugerencia para cada ejercicio de la próxima sesión, con el RIR de esa semana.
  const suggestions: Record<string, { weight: number | null; text: string; last: LoggedSet[] | null }> = {};
  const nextDay = next ? plan.days.find((d) => d.key === next!.dayKey) : null;
  for (const ex of nextDay?.exercises ?? []) {
    const prev = last.get(ex.name) ?? null;
    suggestions[ex.id] = { ...suggestNext(ex, prev, next!.week), last: prev };
  }
  return {
    plan: {
      id: String(plan._id),
      status: plan.status,
      // summary/why/extra son notas de coach para Scarlett (p. ej. "no hablarle de calorías"): no van a la clienta.
      title: plan.title,
      reason: plan.reason,
      coachNote: plan.coachNote,
      place: plan.place,
      days: plan.days,
      schedule: plan.schedule,
    },
    weeks: WEEKS,
    videos: plan.status === "active" ? trainingVideos() : {},
    mobility: plan.status === "active" ? mobilityVideos() : [],
    firstLesson: plan.status === "active" ? await purchasedLesson(userId, plan.intake) : null,
    completed: logs.map((l) => ({ week: l.week, session: l.session, dayKey: l.dayKey, completedAt: l.completedAt })),
    next,
    suggestions,
  };
}

const num = (v: unknown, min: number, max: number) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : null;
};

export async function saveSession(userId: string, body: unknown) {
  const plan = await planForUser(userId);
  if (!plan) throw new CustomError("Todavía no tienes un plan", 404);
  if (plan.status !== "active") throw new CustomError("Scarlett está revisando tu plan. Te avisamos cuando esté listo.", 409);
  const b = (body ?? {}) as { week?: unknown; session?: unknown; entries?: unknown };
  const week = Number(b.week);
  const session = Number(b.session);
  const dayKey = plan.schedule[week - 1]?.[session];
  if (!dayKey) throw new CustomError("Sesión inválida", 400);
  const day = plan.days.find((d) => d.key === dayKey)!;
  if (!Array.isArray(b.entries)) throw new CustomError("Faltan los ejercicios", 400);
  const entries = day.exercises.map((ex) => {
    const raw = (b.entries as { exerciseId?: string; sets?: unknown[] }[]).find((e) => e.exerciseId === ex.id);
    const sets = (Array.isArray(raw?.sets) ? raw!.sets : []).slice(0, 10).map((s) => {
      const x = (s ?? {}) as Record<string, unknown>;
      return { weight: num(x.weight, 0, 500), reps: num(x.reps, 0, 300), rir: num(x.rir, 0, 5) };
    });
    return { exerciseId: ex.id, name: ex.name, sets };
  });
  await WorkoutLog.findOneAndUpdate(
    { plan: plan._id, week, session },
    { user: plan.user, plan: plan._id, week, session, dayKey, entries, completedAt: new Date() },
    { upsert: true, new: true },
  );
  return getPlan(userId);
}

/** Historial por ejercicio: la mejor serie de cada sesión. */
export async function progress(userId: string) {
  const plan = await planForUser(userId);
  if (!plan) return { exercises: [] };
  const logs = await WorkoutLog.find({ plan: plan._id }).sort({ completedAt: 1 }).lean();
  const byName = new Map<string, { date: Date; week: number; weight: number | null; reps: number | null }[]>();
  for (const log of logs) {
    for (const e of log.entries) {
      const best = [...e.sets].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (b.reps ?? 0) - (a.reps ?? 0))[0];
      if (!best) continue;
      if (!byName.has(e.name)) byName.set(e.name, []);
      byName.get(e.name)!.push({ date: log.completedAt, week: log.week, weight: best.weight, reps: best.reps });
    }
  }
  return { sessions: logs.length, exercises: [...byName.entries()].map(([name, history]) => ({ name, history })) };
}

// ---------- Admin ----------

export async function plansForIntakes(intakeIds: Types.ObjectId[]) {
  const plans = await TrainingPlan.find({ intake: { $in: intakeIds } }, { intake: 1, status: 1, title: 1, place: 1 }).lean();
  return new Map(plans.map((p) => [String(p.intake), { status: p.status, title: p.title, place: p.place }]));
}

export async function approvePlan(intakeId: string) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Formulario no encontrado", 404);
  const intake = await CoachingIntake.findById(intakeId);
  if (!intake) throw new CustomError("Formulario no encontrado", 404);
  if (intake.status !== "paid") throw new CustomError("El formulario aún no está pagado", 400);
  const plan = await ensurePlanForIntake(intake);
  if (!plan) throw new CustomError("La clienta todavía no tiene cuenta", 400);
  plan.status = "active";
  plan.approvedAt = new Date();
  await plan.save();
  return { status: plan.status };
}

/** Plan completo para que Scarlett lo vea y lo edite. */
export async function adminGetPlan(intakeId: string) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Formulario no encontrado", 404);
  const intake = await CoachingIntake.findById(intakeId);
  if (!intake) throw new CustomError("Formulario no encontrado", 404);
  const plan = intake.status === "paid" ? await ensurePlanForIntake(intake) : null;
  if (!plan) return { plan: null };
  const sessions = await WorkoutLog.countDocuments({ plan: plan._id });
  return { plan: { status: plan.status, title: plan.title, place: plan.place, coachNote: plan.coachNote, days: plan.days, schedule: plan.schedule, editedAt: plan.editedAt }, sessions };
}

const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * Scarlett edita ejercicios (nombre, series × repeticiones, nota) y deja
 * comentarios. No cambia días ni calendario: eso lo decide el algoritmo.
 */
export async function adminUpdatePlan(intakeId: string, body: unknown) {
  if (!Types.ObjectId.isValid(intakeId)) throw new CustomError("Formulario no encontrado", 404);
  const plan = await TrainingPlan.findOne({ intake: intakeId });
  if (!plan) throw new CustomError("Esta clienta todavía no tiene plan", 404);
  const b = (body ?? {}) as { coachNote?: unknown; days?: { key?: string; exercises?: Record<string, unknown>[] }[] };
  const days: PlanDay[] = plan.days.map((day) => {
    const incoming = b.days?.find((d) => d.key === day.key);
    return {
      ...day,
      exercises: day.exercises.map((ex) => {
        const e = incoming?.exercises?.find((x) => x.id === ex.id);
        if (!e) return ex;
        const name = clean(e.name, 120) ?? ex.name;
        const doseLabel = clean(e.doseLabel, 40) ?? ex.doseLabel;
        let dose = ex.dose;
        try { dose = parseDose(doseLabel); } catch {
          throw new CustomError(`Revisa las series de "${name}": usa el formato 3 × 10–12`, 400);
        }
        const big = isBig(name);
        return { ...ex, name, doseLabel, dose, note: clean(e.note, 300), coachNote: clean(e.coachNote, 500), big, restSeconds: big ? 150 : 90 };
      }),
    };
  });
  plan.days = days;
  plan.markModified("days");
  plan.coachNote = clean(b.coachNote, 1000);
  plan.editedAt = new Date();
  await plan.save();
  return adminGetPlan(intakeId);
}
