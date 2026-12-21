import { Schema, model, Document, Types } from "mongoose";
import { COACHING_PLANS, type CoachingPlanId } from "../config/coaching";

/**
 * Cobro recurrente de una asesoría con la tarjeta tokenizada por Payphone.
 *
 * Solo existe si la clienta aceptó la renovación automática en el checkout y
 * Payphone devolvió el cardToken del primer pago. El token y el titular cifrado
 * nunca salen del backend; al cancelar se borran.
 */
export interface ISubscription extends Document {
  user: Types.ObjectId;
  plan: CoachingPlanId;
  /** Monto que aceptó en el checkout; cada renovación cobra exactamente esto. */
  amountCents: number;
  intervalMonths: number;
  status: "active" | "past_due" | "canceled";
  environment: "test" | "prod";
  cardToken: string | null;
  /** Nombre del titular cifrado (AES-256-CBC), como lo pide Payphone. */
  cardHolder: string | null;
  holder: { email: string; phoneNumber: string; documentId: string; name: string };
  card: { brand: string | null; lastDigits: string | null };
  billing: { city: string; country: string; ipAddress: string };
  consent: { acceptedAt: Date; ip: string; termsVersion: string };
  nextChargeAt: Date;
  /** nextChargeAt para el que ya salió el aviso previo (no repetirlo). */
  reminderSentFor: Date | null;
  /** Marca de que una corrida está cobrando: evita dos cobros del mismo período. */
  chargingAt: Date | null;
  lastFailure: string | null;
  /** En prueba gratis hasta el primer cobro aprobado. */
  isTrial: boolean;
  canceledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const subscriptionSchema = new Schema<ISubscription>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    plan: { type: String, enum: Object.keys(COACHING_PLANS), required: true },
    amountCents: { type: Number, required: true },
    intervalMonths: { type: Number, required: true },
    status: { type: String, enum: ["active", "past_due", "canceled"], default: "active", index: true },
    environment: { type: String, enum: ["test", "prod"], default: "prod" },
    cardToken: { type: String, default: null },
    cardHolder: { type: String, default: null },
    holder: {
      email: { type: String, required: true },
      phoneNumber: { type: String, required: true },
      documentId: { type: String, required: true },
      name: { type: String, required: true },
    },
    card: { brand: { type: String, default: null }, lastDigits: { type: String, default: null } },
    billing: { city: String, country: String, ipAddress: String },
    consent: { acceptedAt: Date, ip: String, termsVersion: String },
    nextChargeAt: { type: Date, required: true, index: true },
    reminderSentFor: { type: Date, default: null },
    chargingAt: { type: Date, default: null },
    lastFailure: { type: String, default: null },
    isTrial: { type: Boolean, default: false },
    canceledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Subscription = model<ISubscription>("Subscription", subscriptionSchema);
