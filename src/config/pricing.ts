/**
 * Precio único del reto y ventana de preventa.
 *
 * El precio SIEMPRE se resuelve en el servidor: el cliente nunca envía el monto.
 * Acceso otorgado por compra: ACCESS_MONTHS meses desde la aprobación del pago.
 */

/** Duración del reto. Todos los retos son de 3 meses. */
export const ACCESS_MONTHS = 3;

const DEFAULT_REGULAR_PRICE = 87;
const DEFAULT_PRESALE_PRICE = 67;
const DEFAULT_PRESALE_DEADLINE = "2026-09-07T23:59:59-05:00";

export const PAYMENT_REFERENCE = "Reto 3 meses - Metodo SK";

function numberFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function regularPrice(): number {
  return numberFromEnv(process.env.REGULAR_PRICE, DEFAULT_REGULAR_PRICE);
}

export function presalePrice(): number {
  return numberFromEnv(process.env.PRESALE_PRICE, DEFAULT_PRESALE_PRICE);
}

export function presaleDeadline(): Date {
  const raw = process.env.PRESALE_DEADLINE || DEFAULT_PRESALE_DEADLINE;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date(DEFAULT_PRESALE_DEADLINE) : parsed;
}

export function isPresaleActive(now: Date = new Date()): boolean {
  return now < presaleDeadline();
}

/** Precio vigente en este instante, decidido por el servidor. */
export function currentPricing(now: Date = new Date()) {
  const presale = isPresaleActive(now);
  return {
    amount: presale ? presalePrice() : regularPrice(),
    isPresale: presale,
    regularPrice: regularPrice(),
    presalePrice: presalePrice(),
    accessMonths: ACCESS_MONTHS,
    presaleDeadline: presaleDeadline().toISOString(),
  };
}
