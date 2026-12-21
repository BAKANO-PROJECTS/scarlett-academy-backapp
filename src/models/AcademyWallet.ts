import { Schema, model } from "mongoose";

const movementSchema = new Schema({
  reference: { type: String, required: true },
  amount: { type: Number, required: true, validate: Number.isSafeInteger },
  courseId: String,
  createdAt: { type: Date, required: true },
}, { _id: false });

// El saldo, sus movimientos y los permisos se modifican en una sola escritura
// de MongoDB. Los permisos y créditos no tienen vencimiento.
const walletSchema = new Schema({
  _id: { type: String, required: true },
  balance: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  unlocked: { type: [String], default: [] },
  movements: { type: [movementSchema], default: [] },
}, { versionKey: false });

// Protección adicional entre cuentas. La condición de la escritura evita repetir
// una referencia dentro de la misma cuenta (índice multiclave).
walletSchema.index({ "movements.reference": 1 }, { unique: true, sparse: true });

export const AcademyWallet = model("AcademyWallet", walletSchema);
