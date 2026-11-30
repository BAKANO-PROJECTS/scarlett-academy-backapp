import { Schema, model, Document, Types } from "mongoose";

/** Una sesión entrenada: pesos, repeticiones y RIR de cada serie. */
export interface IWorkoutLog extends Document {
  user: Types.ObjectId;
  plan: Types.ObjectId;
  week: number;
  session: number;
  dayKey: string;
  entries: { exerciseId: string; name: string; sets: { weight: number | null; reps: number | null; rir: number | null }[] }[];
  completedAt: Date;
}

const schema = new Schema<IWorkoutLog>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    plan: { type: Schema.Types.ObjectId, ref: "TrainingPlan", required: true },
    week: { type: Number, required: true, min: 1, max: 4 },
    session: { type: Number, required: true, min: 0 },
    dayKey: { type: String, required: true },
    entries: [{
      _id: false,
      exerciseId: String,
      name: String,
      sets: [{ _id: false, weight: { type: Number, default: null }, reps: { type: Number, default: null }, rir: { type: Number, default: null } }],
    }],
    completedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);
schema.index({ plan: 1, week: 1, session: 1 }, { unique: true });

export const WorkoutLog = model<IWorkoutLog>("WorkoutLog", schema);
