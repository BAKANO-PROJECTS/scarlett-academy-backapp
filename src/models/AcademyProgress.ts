import { Schema, model } from "mongoose";

// Una sola fila por alumna y curso. La clave única permite usar $addToSet
// incluso si dos dispositivos marcan la misma clase al mismo tiempo.
const progressSchema = new Schema({
  _id: { type: String, required: true },
  completedIds: { type: [String], default: [] },
}, { versionKey: false });

export const AcademyProgress = model("AcademyProgress", progressSchema);
