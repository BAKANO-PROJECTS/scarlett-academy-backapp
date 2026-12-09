import crypto from "crypto";
import { User } from "../../models/User";

export function sanitizeAdminUser(user: InstanceType<typeof User>) {
  return {
    id: user._id.toString(),
    name: user.name,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    subscriptionStatus: user.subscriptionStatus,
    accessUntil: user.accessUntil ?? null,
    foundingMember: user.foundingMember ?? false,
    accessSource: user.accessSource ?? null,
    vipNote: user.vipNote ?? null,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

export function generateRandomPassword(length = 12): string {
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
  return Array.from(crypto.randomBytes(length))
    .map((byte) => chars[byte % chars.length])
    .join("");
}

export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}
