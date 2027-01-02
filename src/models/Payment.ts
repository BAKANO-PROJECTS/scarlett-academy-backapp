import { Schema, model, Document, Types } from "mongoose";
import { COACHING_PLANS, type CoachingPlanId } from "../config/coaching";
import type { RoutineProfile } from "../config/routine";
import { routineFields } from "./RoutineLead";

/** El reto es un producto independiente de las asesorías renovables. */
export type PaymentPlan = "reto" | CoachingPlanId;

/** La compra directa recoge los datos de facturación antes del cuestionario privado. */
export interface CoachingCheckout {
  routine?: RoutineProfile;
  basics: { name: string; city: string; country: string };
  termsAcceptedAt: Date;
  termsVersion: string;
  measureMeta?: boolean;
  checkoutFollowUp?: boolean;
  origin?: { channel: string; creative: string };
  welcomeSentAt?: Date;
  recurringConsentAt: Date;
  recurringConsentIp: string | null;
}

export interface IPayment extends Document {
  user: Types.ObjectId;
  coachingCheckout?: CoachingCheckout;
  plan: PaymentPlan;
  amount: number;
  currency: "USD";
  status: "pending" | "approved" | "failed" | "canceled";
  /** true si se cobró el precio de preventa. */
  isPresale: boolean;
  checkoutNotice?: "pending" | "sent";
  /** Meses de acceso otorgados por esta compra. */
  accessMonths: number;
  /** Días adicionales del primer período, fijados al preparar la compra. */
  bonusDays?: number;
  /** Entorno de Payphone usado ("test" | "prod"). */
  environment: string;
  payphoneTransactionId: number | null;
  payerName?: string;
  clientTransactionId: string;
  payphoneResponse: unknown;
  isNewUser: boolean;
  plainPassword: string | null;
  /** Verificación de $1 de la prueba gratis: no es una compra y se reversa. */
  isTrial: boolean;
  /** Lo que se cobrará al terminar la prueba (precio aceptado en el checkout). */
  trialPriceCents: number | null;
  reversedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    coachingCheckout: {
      type: new Schema<CoachingCheckout>({
        routine: { type: new Schema<RoutineProfile>(routineFields, { _id: false }), default: undefined },
        basics: {
          name: { type: String, required: true },
          city: { type: String, required: true },
          country: { type: String, required: true },
        },
        termsAcceptedAt: { type: Date, required: true },
        termsVersion: { type: String, required: true },
        measureMeta: Boolean,
        checkoutFollowUp: Boolean,
        origin: { channel: String, creative: String },
        welcomeSentAt: Date,
        recurringConsentAt: { type: Date, required: true },
        recurringConsentIp: { type: String, default: null },
      }, { _id: false }),
      default: undefined,
    },
    plan: {
      type: String,
      enum: ["reto", ...Object.keys(COACHING_PLANS)],
      required: true,
      default: "reto",
    },
    amount: { type: Number, required: true },
    currency: { type: String, enum: ["USD"], default: "USD" },
    status: {
      type: String,
      enum: ["pending", "approved", "failed", "canceled"],
      default: "pending",
    },
    isPresale: { type: Boolean, default: false },
    checkoutNotice: { type: String, enum: ["pending", "sent"] },
    accessMonths: { type: Number, default: 3 },
    bonusDays: { type: Number, default: 0, min: 0, max: 7 },
    environment: { type: String, enum: ["test", "prod"], default: "prod" },
    payphoneTransactionId: { type: Number, default: null },
    payerName: { type: String, trim: true },
    clientTransactionId: { type: String, required: true, unique: true },
    payphoneResponse: { type: Schema.Types.Mixed, default: null },
    isNewUser: { type: Boolean, default: false },
    plainPassword: { type: String, default: null },
    isTrial: { type: Boolean, default: false },
    trialPriceCents: { type: Number, default: null },
    reversedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Payment = model<IPayment>("Payment", paymentSchema);
