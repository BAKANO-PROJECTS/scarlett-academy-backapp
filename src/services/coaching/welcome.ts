import { cloudinary } from "../../config/cloudinary";
import { Payment, type IPayment } from "../../models/Payment";
import type { IUser } from "../../models/User";
import { PLAN_IDS } from "./pricing";

const folder = "scarlett/quema-grasa-construye-musculo/bienvenida/mi-asesoria/";
type Receipt = Pick<IPayment, "status" | "plan" | "environment" | "isTrial" | "reversedAt">;

/** Solo se llama desde la cuenta autenticada o tras validar el pago con PayPhone. */
export function paidWelcome(payment: Receipt | null, until?: Date | null) {
  if (!until || until <= new Date() || payment?.status !== "approved" ||
      payment.environment !== "prod" || payment.isTrial || payment.reversedAt ||
      (payment.plan !== "semester" && payment.plan !== "annual")) return null;
  try {
    const config = cloudinary.config();
    if (config.cloud_name !== "kyt3rjjz" || !config.api_key || !config.api_secret) return null;
    const expiresAt = Math.min(Date.now() + 10 * 60_000, until.getTime());
    const video = (file: string) => cloudinary.utils.private_download_url(folder + file, "mp4", {
      resource_type: "video", type: "authenticated", expires_at: Math.floor(expiresAt / 1000),
    });
    return { plan: payment.plan, expiresAt, home: video("casa-6504642d"), gym: video("gym-1e597511") };
  } catch {
    // La entrega del video no debe interrumpir la confirmación de un pago aprobado.
    console.error("[Coaching] No se pudo firmar la bienvenida");
    return null;
  }
}

export async function memberWelcome(userId: string, user: Pick<IUser, "accessSource" | "accessUntil">) {
  if (user.accessSource !== "payment" || !user.accessUntil || user.accessUntil <= new Date()) return null;
  // Primero determinar el último plan, para no reactivar un semestral anterior.
  const latest = await Payment.findOne({ user: userId, status: "approved", plan: { $in: PLAN_IDS } })
    .sort({ createdAt: -1, _id: -1 }).select("status plan isTrial environment reversedAt").lean();
  return paidWelcome(latest, user.accessUntil);
}
