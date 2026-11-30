import { Schema, model } from "mongoose";

/** Ajustes editables desde el admin (p. ej. precios de las asesorías). */
const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

export const Setting = model("Setting", settingSchema);
