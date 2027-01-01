/**
 * Asesorías online: opciones del formulario de ingreso, planes y reglas
 * (alertas para Scarlett, plan sugerido y arquetipo interno).
 * Fuente: "Formulario de ingreso — Asesorías online" y "Planes de suscripción" (nov 2026).
 */

export type CoachingPlanId = "monthly" | "quarterly" | "semester" | "annual";

export const COACHING_PLANS: Record<CoachingPlanId, { name: string; brand: string; months: number; defaultPrice: number }> = {
  monthly: { name: "Mensual", brand: "Corona", months: 1, defaultPrice: 37 },
  quarterly: { name: "Trimestral", brand: "Reina", months: 3, defaultPrice: 111 },
  semester: { name: "Semestral", brand: "Regia", months: 6, defaultPrice: 246 },
  annual: { name: "Anual VIP", brand: "Reina VIP", months: 12, defaultPrice: 397 },
};

/** El acceso se activa tras el pago. Los meses de preventa se cuentan desde el lanzamiento. */
export const COACHING_LAUNCH = "2027-01-11T00:00:00-05:00";
export const MONTHLY_LAUNCH_BONUS_DAYS = 7;

/** Último instante incluido, en hora de Ecuador continental. */
export const DEFAULT_PRESALE = {
  deadline: "2027-01-11T23:59:59.999-05:00",
  prices: { monthly: 37, quarterly: 97, semester: 177, annual: 297 } as Partial<Record<CoachingPlanId, number>>,
  /** Mientras dure la preventa, solo se venden los planes que están en preventa. */
  onlyPresale: true,
};

/** Versión de los términos de /terminos que acepta la clienta al pagar. */
export const TERMS_VERSION = "2027-01-01";

export const OPTIONS = {
  goal: ["fat_loss", "muscle", "both", "strength"],
  bodyResponse: ["hard_gainer", "gains_belly", "gains_hips", "gains_muscle", "unknown"],
  experience: ["never", "cardio_only", "under_6m", "6m_2y", "over_2y"],
  place: ["gym", "home_equipment", "home_none"],
  days: ["2-3", "4", "5+"],
  conditions: ["knee", "back", "shoulder", "pregnancy_postpartum", "hormonal", "menopause", "none", "other"],
  food: ["ok_needs_order", "diet_cycles", "guilt", "no_idea", "skip"],
  blocker: ["gym_lost", "fear_weights", "consistency", "food", "time", "plateau"],
} as const;

type Opt<K extends keyof typeof OPTIONS> = (typeof OPTIONS)[K][number];

export interface CoachingAnswers {
  goal: Opt<"goal">;
  bodyResponse: Opt<"bodyResponse">;
  experience: Opt<"experience">;
  place: Opt<"place">;
  days: Opt<"days">;
  daysPerWeek?: 2 | 3;
  conditions: Opt<"conditions">[];
  otherCondition?: string;
  injuryDescription?: string;
  hasMedicalAuthorization?: boolean;
  food: Opt<"food">;
  blocker: Opt<"blocker">;
}

export type CoachingAlert = "medical_authorization" | "hormonal" | "injury" | "food_relationship";
export type CoachingArchetype = "mama_sin_tiempo" | "flaca_pierna" | "estancada" | "mas_40_salud";

const INJURIES = ["knee", "back", "shoulder", "other"] as const;

export function needsInjuryDescription(conditions: string[]): boolean {
  return conditions.some((c) => (INJURIES as readonly string[]).includes(c));
}

export function computeAlerts(a: CoachingAnswers): CoachingAlert[] {
  const alerts: CoachingAlert[] = [];
  if (a.conditions.includes("pregnancy_postpartum")) alerts.push("medical_authorization");
  if (a.conditions.includes("hormonal") || a.conditions.includes("menopause")) alerts.push("hormonal");
  if (needsInjuryDescription(a.conditions)) alerts.push("injury");
  if (a.food === "diet_cycles" || a.food === "guilt") alerts.push("food_relationship");
  return alerts;
}

/** Primera regla que aplica, en el orden de la tabla del documento. */
export function suggestPlan(a: CoachingAnswers): CoachingPlanId {
  if (a.goal === "muscle") return "annual";
  if (a.blocker === "plateau") return "annual";
  if ((a.experience === "never" || a.experience === "cardio_only") && a.goal === "strength") return "annual";
  if (a.food === "diet_cycles") return "quarterly";
  return "monthly";
}

/** Arquetipo con más señales cumplidas (mínimo 2). Solo lo ve Scarlett. */
export function computeArchetype(a: CoachingAnswers, age: number): CoachingArchetype | null {
  const signals: Record<CoachingArchetype, boolean[]> = {
    mama_sin_tiempo: [a.goal === "fat_loss", a.place !== "gym" && a.days === "2-3", a.blocker === "time"],
    flaca_pierna: [a.goal === "muscle", a.bodyResponse === "hard_gainer"],
    estancada: [a.experience === "over_2y", a.blocker === "plateau"],
    mas_40_salud: [age >= 40, a.goal === "strength" || a.conditions.includes("menopause")],
  };
  let best: CoachingArchetype | null = null;
  let bestScore = 1;
  for (const [key, checks] of Object.entries(signals) as [CoachingArchetype, boolean[]][]) {
    const score = checks.filter(Boolean).length;
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}
