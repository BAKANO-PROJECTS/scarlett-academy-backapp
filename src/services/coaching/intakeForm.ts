import { CustomError } from "../../errors/customError.error";
import { OPTIONS, needsInjuryDescription, type CoachingAnswers } from "../../config/coaching";

// ---------- Validación del formulario (frontera de confianza) ----------

function text(value: unknown, field: string, max = 120): string {
  if (typeof value !== "string" || !value.trim()) throw new CustomError(`Falta ${field}`, 400);
  return value.trim().slice(0, max);
}

function num(value: unknown, field: string, min: number, max: number): number {
  const n = Number(typeof value === "string" ? value.replace(",", ".") : value);
  if (!Number.isFinite(n) || n < min || n > max) throw new CustomError(`${field} inválido`, 400);
  return n;
}

function pick<K extends keyof typeof OPTIONS>(key: K, value: unknown): (typeof OPTIONS)[K][number] {
  if (!(OPTIONS[key] as readonly unknown[]).includes(value)) throw new CustomError(`Respuesta inválida: ${key}`, 400);
  return value as (typeof OPTIONS)[K][number];
}

export function parseBasics(raw: unknown) {
  const b = (raw ?? {}) as Record<string, unknown>;
  const email = text(b.email, "correo", 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CustomError("Correo inválido", 400);
  return {
    name: text(b.name, "nombre"),
    age: num(b.age, "Edad", 14, 99),
    heightCm: num(b.heightCm, "Estatura", 120, 230),
    weightKg: num(b.weightKg, "Peso", 30, 250),
    city: text(b.city, "ciudad"),
    country: text(b.country, "país"),
    whatsapp: text(b.whatsapp, "WhatsApp", 30),
    email,
  };
}

export function parseAnswers(raw: unknown): CoachingAnswers {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(a.conditions) || a.conditions.length === 0) throw new CustomError("Selecciona una condición o «Ninguna»", 400);
  const conditions = [...new Set(a.conditions.map((c) => pick("conditions", c)))];
  if (conditions.includes("none") && conditions.length > 1) throw new CustomError("«Ninguna» no se combina con otras", 400);
  const answers: CoachingAnswers = {
    goal: pick("goal", a.goal),
    bodyResponse: pick("bodyResponse", a.bodyResponse),
    experience: pick("experience", a.experience),
    place: pick("place", a.place),
    days: pick("days", a.days),
    conditions,
    food: pick("food", a.food),
    blocker: pick("blocker", a.blocker),
    hasMedicalAuthorization: conditions.includes("pregnancy_postpartum") ? a.hasMedicalAuthorization === true : undefined,
  };
  if (a.daysPerWeek !== undefined) {
    if (answers.days !== "2-3" || (a.daysPerWeek !== 2 && a.daysPerWeek !== 3)) {
      throw new CustomError("Revisa tus días de entrenamiento", 400);
    }
    answers.daysPerWeek = a.daysPerWeek;
  }
  if (conditions.includes("other")) answers.otherCondition = text(a.otherCondition, "cuál es la otra condición", 300);
  if (needsInjuryDescription(conditions)) answers.injuryDescription = text(a.injuryDescription, "la descripción de la lesión", 500);
  return answers;
}
