import { createHash } from "node:crypto";
import { model, Schema } from "mongoose";
import type { CoachingPlanId } from "../config/coaching";

// Una solicitud por dirección en la campaña de enero. Ni reintentos ni cambios
// de pantalla reactivan una baja o reinician el calendario.
export function reminderId(email: string) {
  return createHash("sha256").update("enero-2027:" + email.trim().toLowerCase()).digest("hex");
}

export interface Reminder {
  _id: string;
  email: string;
  plan?: CoachingPlanId;
  source: "plans" | "checkout";
  consentAt: Date;
  consentVersion: string;
  confirmedAt?: Date;
  repliedAt?: Date;
  closingAt?: Date;
  checkoutReminderAt?: Date;
  checkoutStartedAt?: Date;
  focus?: string;
  networkKey: string;
  token: string;
  routineReference?: string;
  lastRoutineAt?: Date;
  expiresAt: Date;
  nextAt: Date | null;
  step: number;
  attempts: number;
  sentAt: Date[];
  purchasedAt?: Date;
  unsubscribedAt?: Date;
  stopped?: "purchase" | "unsubscribe" | "failed" | "complete" | "suppressed" | "reply";
}

const schema = new Schema<Reminder>({
  _id: String,
  email: { type: String, required: true, trim: true, lowercase: true, index: true },
  plan: { type: String, enum: ["monthly", "quarterly", "semester", "annual"] },
  source: { type: String, required: true, enum: ["plans", "checkout"] },
  consentAt: { type: Date, required: true },
  consentVersion: { type: String, required: true },
  confirmedAt: Date,
  repliedAt: Date,
  closingAt: Date,
  checkoutReminderAt: Date,
  checkoutStartedAt: Date,
  focus: { type: String, enum: ["casa", "gym", "gluteos", "progreso", "seguimiento"] },
  networkKey: { type: String, required: true },
  token: { type: String, required: true, unique: true },
  routineReference: String,
  lastRoutineAt: Date,
  expiresAt: { type: Date, required: true },
  nextAt: { type: Date, index: true },
  step: { type: Number, default: 1 },
  attempts: { type: Number, default: 0 },
  sentAt: [Date],
  purchasedAt: Date,
  unsubscribedAt: Date,
  stopped: String,
}, { versionKey: false });
schema.index({ networkKey: 1, consentAt: 1 });
export const PresaleReminder = model<Reminder>("PresaleReminder", schema);
