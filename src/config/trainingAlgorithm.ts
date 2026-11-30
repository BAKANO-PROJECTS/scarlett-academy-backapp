/**
 * Algoritmo del plan de entrenamiento (Fase 1, 4 semanas). Todo sale del
 * documento "Planes de entrenamiento por arquetipo": plantillas, RIR por
 * semana, doble progresión, descansos y la regla del dolor de rodilla.
 * Funciones puras: se prueban en scripts/check-training.ts.
 */
import type { CoachingAnswers, CoachingArchetype } from "./coaching";
import { TEMPLATES, type ArchetypeTemplate } from "./trainingTemplates";

export type Unit = "reps" | "s" | "m" | "pasos";

export interface Dose {
  sets: number;
  min: number;
  max: number;
  unit: Unit;
  perSide: boolean;
  /** "c/u": dos ejercicios en el mismo bloque (superserie). */
  each: boolean;
}

export interface PlanExercise {
  id: string;
  name: string;
  dose: Dose;
  doseLabel: string;
  note: string | null;
  /** Ejercicio grande: descanso 2–3 min. */
  big: boolean;
  restSeconds: number;
  /** Comentario de Scarlett para esta clienta. */
  coachNote?: string | null;
}

export interface PlanDay {
  key: string;
  label: string;
  exercises: PlanExercise[];
}

/** RIR objetivo por semana (tabla del documento). */
export const WEEKS = [
  { week: 1, rir: "3", target: 3, focus: "Aprender técnica y encontrar cargas" },
  { week: 2, rir: "2", target: 2, focus: "Subir carga o repeticiones" },
  { week: 3, rir: "2", target: 2, focus: "Subir carga o repeticiones" },
  { week: 4, rir: "1–2", target: 1, focus: "Semana más exigente del bloque" },
] as const;

/** "3 × 10–15", "3 × 8 por lado", "3 × 30 s por lado", "3 × 20 m", "3 × 10 pasos", "2 × 10–15 c/u". */
export function parseDose(raw: string): Dose {
  const m = raw.match(/^(\d+)\s*[×x]\s*(\d+)(?:\s*[–-]\s*(\d+))?\s*(s|m|pasos)?\b/i);
  if (!m) throw new Error(`Dosis no reconocida: ${raw}`);
  const min = Number(m[2]);
  return {
    sets: Number(m[1]),
    min,
    max: m[3] ? Number(m[3]) : min,
    unit: ((m[4] || "reps").toLowerCase() as Unit),
    perSide: /por lado/i.test(raw),
    each: /c\/u/i.test(raw),
  };
}

const BIG = /sentadilla|hip thrust|peso muerto rumano|bisagra de cadera/i;
export const isBig = (name: string) => BIG.test(name);

/** Avisos por lesión, en el ejercicio que la compromete. */
const INJURY_NOTES: { key: string; match: RegExp; note: string }[] = [
  { key: "knee", match: /sentadilla|zancada|step-up|prensa|búlgara|extensión de cuádriceps|sentarse y levantarse/i, note: "Rodilla: rango sin dolor. Hasta 3/10 mientras entrenas, siempre que no aumente al día siguiente." },
  { key: "back", match: /peso muerto|bisagra|sentadilla|hip thrust|remo con mancuerna/i, note: "Espalda: espalda neutra y técnica antes que carga." },
  { key: "shoulder", match: /press|elevaciones|flexiones|jalón|dominadas|face pull/i, note: "Hombro: trabaja en un rango cómodo, sin dolor." },
];

export interface TemplateChoice {
  key: keyof typeof TEMPLATES;
  place: "gym" | "home";
  reason: string;
}

/** Qué plantilla y qué versión (gym o casa) le toca a la clienta. */
export function chooseTemplate(a: CoachingAnswers, age: number, archetype: CoachingArchetype | null): TemplateChoice {
  // Casa sin equipo: la única plantilla pensada para eso es la de +40 (luego se suman bandas o mancuernas).
  if (a.place === "home_none") {
    return { key: "mas_40_salud", place: "home", reason: "Entrenas en casa sin equipo: plan con tu peso corporal y objetos de casa." };
  }
  const place = a.place === "gym" ? "gym" : "home";
  if (archetype) return { key: archetype, place, reason: "Armado según tu objetivo, cómo responde tu cuerpo y los días que puedes entrenar." };
  if (a.days === "5+") return { key: "estancada", place, reason: "Entrenas 5 días o más: bloques por zonas." };
  if (a.days === "4") return { key: "flaca_pierna", place, reason: "Entrenas 4 días: superior e inferior." };
  const beginner = a.experience === "never" || a.experience === "cardio_only";
  if (age >= 40 || a.goal === "strength" || beginner) {
    return { key: "mas_40_salud", place, reason: "Entrenas 2–3 días: cuerpo completo, con técnica y cargas que suben poco a poco." };
  }
  return { key: "mama_sin_tiempo", place, reason: "Entrenas 2–3 días: cuerpo completo de 30–40 minutos." };
}

/** Agrupa las filas de la plantilla en días ("A", "B" o "1".."5"). */
export function buildDays(template: ArchetypeTemplate, place: "gym" | "home", conditions: string[]): PlanDay[] {
  const variant = template.variants.find((v) => v.place === place) ?? template.variants[0]!;
  const days: PlanDay[] = [];
  for (const [dayRaw, name, doseRaw, note] of variant.rows) {
    const key = dayRaw.trim().split(/\s+/)[0]!;
    let day = days.find((d) => d.key === key);
    if (!day) {
      const rest = dayRaw.trim().slice(key.length).trim();
      day = { key, label: rest || `Día ${key}`, exercises: [] };
      days.push(day);
    }
    const notes = [note, ...INJURY_NOTES.filter((n) => conditions.includes(n.key) && n.match.test(name)).map((n) => n.note)].filter(Boolean);
    const big = BIG.test(name);
    day.exercises.push({
      id: `${key}-${day.exercises.length + 1}`,
      name,
      dose: parseDose(doseRaw),
      doseLabel: doseRaw,
      note: notes.length ? notes.join(" ") : null,
      big,
      restSeconds: big ? 150 : 90,
    });
  }
  return days;
}

/** Sesiones de cada semana. A/B alterna (A-B-A, B-A-B); los demás siguen el orden de días. */
export function buildSchedule(dayKeys: string[]): string[][] {
  if (dayKeys.length === 2) {
    const [a, b] = dayKeys as [string, string];
    return [[a, b, a], [b, a, b], [a, b, a], [b, a, b]];
  }
  return WEEKS.map(() => [...dayKeys]);
}

export interface LoggedSet { weight?: number | null; reps?: number | null; rir?: number | null }

export interface Suggestion { weight: number | null; text: string }

/**
 * Doble progresión: si todas las series llegaron al tope del rango con el RIR
 * de la semana (o más reserva), se sube la carga 2–5 %. Si no, se repite la
 * carga buscando más repeticiones. En casa sin más peso: banda más fuerte,
 * más repeticiones, bajada lenta de 3 s o una pausa abajo.
 */
export function suggestNext(ex: Pick<PlanExercise, "dose">, last: LoggedSet[] | null, week: number): Suggestion {
  const target = WEEKS[Math.min(Math.max(week, 1), 4) - 1]!.target;
  if (!last || last.length === 0) {
    return { weight: null, text: week === 1 ? "Primera vez: elige una carga con la que termines cada serie sintiendo que podías hacer 3 más." : `Elige una carga con la que termines cada serie sintiendo que podías hacer ${target} más.` };
  }
  if (ex.dose.unit !== "reps") {
    return { weight: null, text: "Mantén la técnica. Si fue fácil, suma unos segundos o metros." };
  }
  const weights = last.map((s) => Number(s.weight) || 0);
  const w = Math.max(...weights);
  const top = last.length >= ex.dose.sets && last.every((s) => (s.reps ?? 0) >= ex.dose.max && (s.rir == null || s.rir >= target));
  if (top) {
    if (w > 0) {
      const next = Math.max(w + 0.5, Math.round(w * 1.025 * 2) / 2);
      return { weight: next, text: `Llegaste al tope del rango: sube a ${next} kg (2–5 % más).` };
    }
    return { weight: null, text: "Llegaste al tope: banda más fuerte, más repeticiones, bajada lenta de 3 segundos o una pausa abajo." };
  }
  return w > 0
    ? { weight: w, text: `Repite ${w} kg y busca llegar a ${ex.dose.max} repeticiones en todas las series.` }
    : { weight: null, text: `Busca llegar a ${ex.dose.max} repeticiones en todas las series.` };
}
