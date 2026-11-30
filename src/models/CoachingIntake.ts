import { Schema, model, Document, Types } from "mongoose";
import type { CoachingAlert, CoachingAnswers, CoachingArchetype, CoachingPlanId } from "../config/coaching";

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
  termsAcceptedAt: Date | null;
  termsVersion: string | null;
  paidAt: Date | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const plans = ["monthly", "semester", "annual"];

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
    termsAcceptedAt: { type: Date, default: null },
    termsVersion: { type: String, default: null },
    paidAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const CoachingIntake = model<ICoachingIntake>("CoachingIntake", coachingIntakeSchema);
