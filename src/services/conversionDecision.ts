/**
 * Solo decide el texto del enlace al comparador. No genera precios ni decide
 * el acceso, la elegibilidad, el cobro, la suscripción o la selección de plan.
 */
export type Variant = "control" | "clarity" | "action";
export type Counts = { views: number; selections: number; checkouts: number; purchases: number };
export type Stats = Record<Variant, Counts>;
export type Decision = {
  stage: "baseline" | "testing" | "winner" | "hold";
  active: Variant;
  challenger: Variant | null;
  since: string;
  reason: string;
  round?: number;
};

const candidates: Variant[] = ["clarity", "action"];
const DAY = 86_400_000;
const between = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;
const minimum = 500;
const purchaseRate = (c: Counts) => c.purchases / c.views;

export function initial(today: string): Decision {
  return {
    stage: "baseline", active: "control", challenger: null, since: today, round: 0,
    reason: "Midiendo la oferta inicial antes de probar otro texto.",
  };
}

// Intervalos de Wilson conservadores. Se comprueba solo en cortes semanales
// y se exige separación completa de las dos bandas, no solo una tasa mayor.
function band(c: Counts) {
  const z = 2.58;
  const p = purchaseRate(c);
  const scale = 1 + z * z / c.views;
  const center = (p + z * z / (2 * c.views)) / scale;
  const delta = z * Math.sqrt((p * (1 - p) + z * z / (4 * c.views)) / c.views) / scale;
  return { low: center - delta, high: center + delta };
}

function valid(c: Counts) {
  return [c.views, c.selections, c.checkouts, c.purchases].every(n => Number.isSafeInteger(n) && n >= 0)
    && c.views >= c.selections && c.views >= c.checkouts && c.checkouts >= c.purchases;
}

/** Los recuentos son acumulados de cohortes de visitas en [since, today), hora de Ecuador. */
export function decide(prior: Decision, stats: Stats, today: string, cutoff: string | null): Decision {
  const age = between(prior.since, today);
  const remaining = cutoff ? between(today, cutoff) : Infinity;
  const a = stats[prior.active];
  const round = prior.round ?? 0;
  const other = prior.challenger;
  const hold = (reason: string): Decision => ({
    stage: "hold", active: prior.active, challenger: null, since: today, round, reason,
  });
  if (!Number.isInteger(age) || age < 1 || Number.isNaN(remaining)) return prior;
  if (prior.stage !== "testing") {
    // Ignorar como día completo el día parcial del lanzamiento.
    const wait = prior.stage === "baseline" ? 8 : 7;
    const candidate = candidates[round];
    if (!candidate || candidate === prior.active || age < wait || remaining <= 7 ||
        !valid(a) || a.views < minimum) return prior;
    return {
      stage: "testing", active: prior.active, challenger: candidate, since: today, round: round + 1,
      reason: "Prueba al 50 %. Se comparan compras aprobadas por visita en la misma oferta.",
    };
  }
  if (!other || other === prior.active) return hold("Prueba detenida por configuración incompleta.");
  const b = stats[other];
  if (!valid(a) || !valid(b)) return hold("Conteos inconsistentes. Se conserva el texto anterior.");
  const total = a.views + b.views;
  if (total >= 500 && Math.abs(a.views - b.views) > 4 * Math.sqrt(total)) {
    return hold("Distribución anómala de visitas. Se conserva el texto anterior.");
  }
  if (remaining <= 0) return hold("Fin de la oferta. No se mezclan precios distintos.");
  // La seguridad puede detener un cambio antes de una evaluación positiva.
  if (Math.min(a.views, b.views) >= minimum && a.purchases >= 10 && band(a).low > band(b).high) {
    return hold("La alternativa redujo la conversión. Se retiró el cambio.");
  }
  const final = remaining <= 1 || age >= 28;
  if (age % 7 === 0 && age <= 28 && Math.min(a.views, b.views) >= minimum &&
      b.purchases >= 10 && a.purchases + b.purchases >= 20 &&
      band(b).low > band(a).high && b.checkouts / b.views >= a.checkouts / a.views) {
    return {
      stage: "winner", active: other, challenger: null, since: today, round,
      reason: "Más compras aprobadas por visita sin caída en la tasa de inicio de pago.",
    };
  }
  return final ? hold("Sin evidencia suficiente. Se conserva el texto anterior.") : prior;
}
