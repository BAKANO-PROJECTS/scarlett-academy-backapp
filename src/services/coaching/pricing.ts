import { Setting } from "../../models/Setting";
import { CustomError } from "../../errors/customError.error";
import { COACHING_PLANS, DEFAULT_PRESALE, type CoachingPlanId } from "../../config/coaching";
import { TRIAL_DAYS } from "../../config/trial";

const PRICES_KEY = "coachingPrices";
export const PLAN_IDS = Object.keys(COACHING_PLANS) as CoachingPlanId[];

type Prices = Record<CoachingPlanId, number>;
interface PriceSettings {
  regular: Prices;
  presale: { deadline: string; prices: Partial<Prices>; onlyPresale?: boolean };
}

async function getPriceSettings(): Promise<PriceSettings> {
  const stored = (await Setting.findOne({ key: PRICES_KEY }).lean())?.value as Partial<PriceSettings> | undefined;
  return {
    regular: Object.fromEntries(
      PLAN_IDS.map((id) => [id, stored?.regular?.[id] ?? COACHING_PLANS[id].defaultPrice]),
    ) as Prices,
    presale: stored?.presale ?? DEFAULT_PRESALE,
  };
}

function presaleActive(settings: PriceSettings, now = new Date()): boolean {
  const deadline = new Date(settings.presale.deadline);
  return !Number.isNaN(deadline.getTime()) && now < deadline;
}

/** Precio que se cobra hoy: el de preventa si sigue vigente y el plan lo tiene. */
export async function getPrices(): Promise<Prices> {
  const settings = await getPriceSettings();
  const active = presaleActive(settings);
  return Object.fromEntries(
    PLAN_IDS.map((id) => [id, (active && settings.presale.prices[id]) || settings.regular[id]]),
  ) as Prices;
}

export async function listPlans() {
  const settings = await getPriceSettings();
  const active = presaleActive(settings);
  return {
    /** Días de la prueba gratis (verificación de $1 que se anula el mismo día). */
    trialDays: TRIAL_DAYS,
    presale: {
      active,
      deadline: settings.presale.deadline,
      prices: settings.presale.prices,
      onlyPresale: active && (settings.presale.onlyPresale ?? DEFAULT_PRESALE.onlyPresale),
    },
    plans: PLAN_IDS.map((id) => {
      const presalePrice = active ? settings.presale.prices[id] : undefined;
      return {
        id,
        name: COACHING_PLANS[id].name,
        months: COACHING_PLANS[id].months,
        price: presalePrice || settings.regular[id],
        regularPrice: settings.regular[id],
        isPresale: Boolean(presalePrice),
        // En modo "solo preventa" los demás planes se muestran con su precio normal pero no se venden.
        available: !(active && (settings.presale.onlyPresale ?? DEFAULT_PRESALE.onlyPresale)) || Boolean(presalePrice),
      };
    }),
  };
}

function price(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 10000) throw new CustomError(`Precio inválido: ${label}`, 400);
  return Math.round(n * 100) / 100;
}

/** body: { regular: {monthly, semester, annual}, presale: { deadline, prices: {plan?: number} } } */
export async function updatePrices(input: unknown) {
  const body = (input ?? {}) as { regular?: Record<string, unknown>; presale?: { deadline?: unknown; prices?: Record<string, unknown>; onlyPresale?: unknown } };
  const regular = Object.fromEntries(
    PLAN_IDS.map((id) => [id, price(body.regular?.[id], COACHING_PLANS[id].name)]),
  ) as Prices;
  const deadline = new Date(String(body.presale?.deadline ?? ""));
  if (Number.isNaN(deadline.getTime())) throw new CustomError("Fecha de fin de preventa inválida", 400);
  const presalePrices: Partial<Prices> = {};
  for (const id of PLAN_IDS) {
    const raw = body.presale?.prices?.[id];
    if (raw === undefined || raw === null || raw === "") continue;
    presalePrices[id] = price(raw, `preventa ${COACHING_PLANS[id].name}`);
  }
  await Setting.findOneAndUpdate(
    { key: PRICES_KEY },
    { value: { regular, presale: { deadline: deadline.toISOString(), prices: presalePrices, onlyPresale: body.presale?.onlyPresale !== false } } },
    { upsert: true },
  );
  return listPlans();
}
