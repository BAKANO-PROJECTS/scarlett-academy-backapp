import { Schema, model } from "mongoose";
import { routineOptions, type RoutineProfile } from "../config/routine";

export const routineFields = {
  place: { type: String, enum: routineOptions.place, required: true },
  goal: { type: String, enum: routineOptions.goal, required: true },
  experience: { type: String, enum: routineOptions.experience, required: true },
  completedFirst: { type: Boolean, required: true },
};

interface RoutineLead extends RoutineProfile {
  _id: string;
  name: string;
  email: string;
  marketing: boolean;
  networkKey: string;
  expiresAt: Date;
  measuredAt?: Date;
}

const schema = new Schema<RoutineLead>({
  ...routineFields,
  _id: String,
  name: { type: String, required: true },
  email: { type: String, required: true, index: true },
  marketing: { type: Boolean, required: true },
  networkKey: { type: String, required: true, index: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  measuredAt: Date,
}, { versionKey: false });

export const RoutineLead = model<RoutineLead>("RoutineLead", schema);
