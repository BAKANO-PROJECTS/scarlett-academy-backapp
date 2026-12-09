import { User } from "../../models/User";
import { CustomError } from "../../errors/customError.error";
import { hashPassword } from "../../helpers/password.helper";
import {
  sendAccessExtendedEmail,
  sendPaymentWelcomeEmail,
} from "../../helpers/email.helper";
import { ACCESS_MONTHS } from "../../config/pricing";
import { addMonths, generateRandomPassword, sanitizeAdminUser } from "./shared";

/**
 * Alta de VIP: otorga acceso al reto SIN pago.
 * Si la usuaria no existe se crea verificada y se le envía su contraseña.
 * Si ya existe se le extiende el acceso y se le avisa por correo.
 */
export async function grantVipAccess(input: {
  name: string;
  lastName: string;
  email: string;
  months?: number;
  note?: string;
  frontendUrl: string;
}) {
  const normalizedEmail = input.email.toLowerCase().trim();
  const months =
    Number.isFinite(Number(input.months)) && Number(input.months) > 0
      ? Number(input.months)
      : ACCESS_MONTHS;

  const loginUrl = `${input.frontendUrl.replace(/\/$/, "")}/login`;
  let user = await User.findOne({ email: normalizedEmail });
  let plainPassword: string | null = null;
  let created = false;

  if (!user) {
    plainPassword = generateRandomPassword();
    user = await User.create({
      name: input.name.trim(),
      lastName: input.lastName.trim(),
      email: normalizedEmail,
      password: await hashPassword(plainPassword),
      role: "user",
      isVerified: true,
      verificationToken: null,
      verificationTokenExpires: null,
    });
    created = true;
  }

  // Extiende sobre el acceso vigente si aún no expira.
  const baseDate =
    user.accessUntil && user.accessUntil > new Date() ? user.accessUntil : new Date();
  user.accessUntil = addMonths(baseDate, months);
  user.subscriptionStatus = "active";
  user.accessSource = "vip";
  user.vipNote = input.note?.trim() || null;
  await user.save();

  try {
    if (created && plainPassword) {
      await sendPaymentWelcomeEmail(user.email, user.name, plainPassword, loginUrl);
    } else {
      await sendAccessExtendedEmail(user.email, user.name, user.accessUntil);
    }
  } catch (error) {
    console.error("Failed to send VIP access email:", error);
  }

  return { user: sanitizeAdminUser(user), created, months };
}

/** Quita el acceso VIP (no toca accesos originados en un pago aprobado). */
export async function revokeVipAccess(id: string) {
  const user = await User.findById(id);
  if (!user) {
    throw new CustomError("User not found", 404);
  }
  if (user.accessSource === "payment") {
    throw new CustomError("This access comes from a paid order, not from a VIP grant", 400);
  }

  user.accessUntil = null;
  user.subscriptionStatus = "none";
  user.accessSource = null;
  user.vipNote = null;
  await user.save();

  return sanitizeAdminUser(user);
}

/** Listado de usuarias con acceso VIP. */
export async function listVips() {
  const users = await User.find({ accessSource: "vip" })
    .sort({ createdAt: -1 })
    .lean();

  return {
    vips: users.map((user) => ({
      id: user._id.toString(),
      name: user.name,
      lastName: user.lastName,
      email: user.email,
      subscriptionStatus: user.subscriptionStatus,
      accessUntil: user.accessUntil ?? null,
      vipNote: user.vipNote ?? null,
      createdAt: user.createdAt,
    })),
    total: users.length,
  };
}
