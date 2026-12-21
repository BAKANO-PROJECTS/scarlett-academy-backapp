import { Schema, model, Document, Types } from "mongoose";
import { COACHING_PLANS, type CoachingAlert, type CoachingAnswers, type CoachingArchetype, type CoachingPlanId } from "../config/coaching";

export interface ICoachingIntake extends Document {
  basics: {
    name: string;
    age: number;
    heightCm: number;
    weightKg: number;
    city: string;
    country: string;
    whatsapp: string;
    email: string;
  };
  answers: CoachingAnswers;
  alerts: CoachingAlert[];
  suggestedPlan: CoachingPlanId;
  archetype: CoachingArchetype | null;
  chosenPlan: CoachingPlanId | null;
  status: "submitted" | "checkout" | "paid";
  clientTransactionId: string | null;
  user: Types.ObjectId | null;
  /** Seguimiento por correo (ver config/coachingFollowUp.ts). */
  followUp: {
    token: string;
    lastDay: number;
    lastSentAt: Date | null;
    unsubscribedAt: Date | null;
    coupons: { code: string; percent: number; validUntil: Date }[];
  };
  couponUsed: string | null;
  termsAcceptedAt: Date | null;
  termsVersion: string | null;
  /** Aceptó la renovación automática con tarjeta guardada (casilla aparte, sin marcar por defecto). */
  recurringConsentAt: Date | null;
  recurringConsentIp: string | null;
  paidAt: Date | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const plans = Object.keys(COACHING_PLANS);

const coachingIntakeSchema = new Schema<ICoachingIntake>(
  {
    basics: {
      name: { type: String, required: true, trim: true },
      age: { type: Number, required: true },
      heightCm: { type: Number, required: true },
      weightKg: { type: Number, required: true },
      city: { type: String, required: true, trim: true },
      country: { type: String, required: true, trim: true },
      whatsapp: { type: String, required: true, trim: true },
      email: { type: String, required: true, lowercase: true, trim: true },
    },
    answers: { type: Schema.Types.Mixed, required: true },
    alerts: [{ type: String }],
    suggestedPlan: { type: String, enum: plans, required: true },
    archetype: { type: String, default: null },
    chosenPlan: { type: String, enum: [...plans, null], default: null },
    status: { type: String, enum: ["submitted", "checkout", "paid"], default: "submitted" },
    clientTransactionId: { type: String, default: null, index: true },
    user: { type: Schema.Types.ObjectId, ref: "User", default: null },
    followUp: {
      token: { type: String, index: true },
      lastDay: { type: Number, default: 0 },
      lastSentAt: { type: Date, default: null },
      unsubscribedAt: { type: Date, default: null },
      coupons: [{ code: String, percent: Number, validUntil: Date, _id: false }],
    },
    couponUsed: { type: String, default: null },
    termsAcceptedAt: { type: Date, default: null },
    termsVersion: { type: String, default: null },
    recurringConsentAt: { type: Date, default: null },
    recurringConsentIp: { type: String, default: null },
    paidAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const CoachingIntake = model<ICoachingIntake>("CoachingIntake", coachingIntakeSchema);
