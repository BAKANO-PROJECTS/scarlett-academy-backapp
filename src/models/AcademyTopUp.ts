import { Schema, model } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  userId: { type: String, required: true },
  credits: { type: Number, required: true },
  cents: { type: Number, required: true },
  url: { type: String, required: true },
  paid: { type: Boolean, default: false },
}, { timestamps: true, versionKey: false });

schema.index({ userId: 1, paid: 1, createdAt: -1 });
export const AcademyTopUp = model("AcademyTopUp", schema);
