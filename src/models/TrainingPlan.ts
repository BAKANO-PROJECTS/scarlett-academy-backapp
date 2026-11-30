import { Schema, model, Document, Types } from "mongoose";
import type { PlanDay } from "../config/trainingAlgorithm";

/** Fase 1 de una clienta, armada por el algoritmo (config/trainingAlgorithm.ts). */
export interface ITrainingPlan extends Document {
  user: Types.ObjectId;
  intake: Types.ObjectId;
  templateKey: string;
  place: "gym" | "home";
  title: string;
  summary: string;
  why: string;
  extra: string | null;
  reason: string;
  days: PlanDay[];
  schedule: string[][];
  /** "review": tiene alertas y Scarlett lo revisa antes de que se pueda entrenar. */
  status: "review" | "active";
  /** Comentario general de Scarlett para la clienta. */
  coachNote: string | null;
  editedAt: Date | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<ITrainingPlan>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    intake: { type: Schema.Types.ObjectId, ref: "CoachingIntake", required: true, unique: true },
    templateKey: { type: String, required: true },
    place: { type: String, enum: ["gym", "home"], required: true },
    title: { type: String, required: true },
    summary: { type: String, required: true },
    why: { type: String, required: true },
    extra: { type: String, default: null },
    reason: { type: String, required: true },
    days: { type: Schema.Types.Mixed, required: true },
    schedule: { type: [[String]], required: true },
    status: { type: String, enum: ["review", "active"], default: "active" },
    approvedAt: { type: Date, default: null },
    coachNote: { type: String, default: null },
    editedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const TrainingPlan = model<ITrainingPlan>("TrainingPlan", schema);
