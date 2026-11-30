import { Schema, model, Document, Types } from "mongoose";

/** "reto" es el plan vigente (pago único, 3 meses). monthly/annual quedan por histórico. */
export type PaymentPlan = "reto" | "monthly" | "semester" | "annual";

export interface IPayment extends Document {
  user: Types.ObjectId;
  plan: PaymentPlan;
  amount: number;
  currency: "USD";
  status: "pending" | "approved" | "failed" | "canceled";
  /** true si se cobró el precio de preventa. */
  isPresale: boolean;
  /** Meses de acceso otorgados por esta compra. */
  accessMonths: number;
  /** Entorno de Payphone usado ("test" | "prod"). */
  environment: string;
  payphoneTransactionId: number | null;
  clientTransactionId: string;
  payphoneResponse: unknown;
  isNewUser: boolean;
  plainPassword: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    plan: {
      type: String,
      enum: ["reto", "monthly", "semester", "annual"],
      required: true,
      default: "reto",
    },
    amount: { type: Number, required: true },
    currency: { type: String, enum: ["USD"], default: "USD" },
    status: {
      type: String,
      enum: ["pending", "approved", "failed", "canceled"],
      default: "pending",
    },
    isPresale: { type: Boolean, default: false },
    accessMonths: { type: Number, default: 3 },
    environment: { type: String, enum: ["test", "prod"], default: "prod" },
    payphoneTransactionId: { type: Number, default: null },
    clientTransactionId: { type: String, required: true, unique: true },
    payphoneResponse: { type: Schema.Types.Mixed, default: null },
    isNewUser: { type: Boolean, default: false },
    plainPassword: { type: String, default: null },
  },
  { timestamps: true },
);

export const Payment = model<IPayment>("Payment", paymentSchema);
