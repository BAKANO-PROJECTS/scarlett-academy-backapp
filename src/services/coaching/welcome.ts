import { signedEmbed } from "./stream";
import { Payment, type IPayment } from "../../models/Payment";
import type { IUser } from "../../models/User";
import { PLAN_IDS } from "./pricing";

type Receipt = Pick<IPayment, "status" | "plan" | "environment" | "isTrial" | "reversedAt">;

/** Solo se llama desde la cuenta autenticada o tras validar el pago con PayPhone. */
export function paidWelcome(payment: Receipt | null, until?: Date | null) {
  if (!until || until <= new Date() || payment?.status !== "approved" ||
      payment.environment !== "prod" || payment.isTrial || payment.reversedAt ||
      (payment.plan !== "semester" && payment.plan !== "annual")) return null;
  const home = signedEmbed("bienvenida-casa", until);
  const gym = signedEmbed("bienvenida-gym", until);
  if (!home || !gym) return null;
  return { plan: payment.plan, expiresAt: Math.min(home.expiresAt, gym.expiresAt), home: home.url, gym: gym.url };
}

export async function memberWelcome(userId: string, user: Pick<IUser, "accessSource" | "accessUntil">) {
  if (user.accessSource !== "payment" || !user.accessUntil || user.accessUntil <= new Date()) return null;
  // Primero determinar el último plan, para no reactivar un semestral anterior.
  const latest = await Payment.findOne({ user: userId, status: "approved", plan: { $in: PLAN_IDS } })
    .sort({ createdAt: -1, _id: -1 }).select("status plan isTrial environment reversedAt").lean();
  return paidWelcome(latest, user.accessUntil);
}
