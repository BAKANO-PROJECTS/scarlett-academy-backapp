import { Schema, model, Document } from "mongoose";

export interface IUser extends Document {
  name: string;
  lastName: string;
  email: string;
  password: string;
  sessionVersion: number;
  profilePicture?: string;
  isVerified: boolean;
  verificationToken: string | null;
  verificationTokenExpires: Date | null;
  resetToken: string | null;
  resetTokenExpires: Date | null;
  role: "user" | "admin";
  subscriptionStatus: "none" | "pending" | "active" | "canceled";
  accessUntil: Date | null;
  foundingMember: boolean;
  /** Origen del acceso: compra Payphone, VIP dado por admin, o alta manual. */
  accessSource: "payment" | "vip" | "admin" | null;
  /** Cuándo empezó su prueba gratis: una por persona. */
  trialUsedAt: Date | null;
  /** Nota interna del admin al otorgar acceso VIP. */
  vipNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: { type: String, required: true },
    sessionVersion: { type: Number, default: 0 },
    profilePicture: { type: String, default: null },
    isVerified: { type: Boolean, default: false },
    verificationToken: { type: String, default: null },
    verificationTokenExpires: { type: Date, default: null },
    resetToken: { type: String, default: null },
    resetTokenExpires: { type: Date, default: null },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    subscriptionStatus: {
      type: String,
      enum: ["none", "pending", "active", "canceled"],
      default: "none",
    },
    accessUntil: { type: Date, default: null },
    foundingMember: { type: Boolean, default: false },
    accessSource: {
      type: String,
      enum: ["payment", "vip", "admin", null],
      default: null,
    },
    vipNote: { type: String, default: null },
    trialUsedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const User = model<IUser>("User", userSchema);
