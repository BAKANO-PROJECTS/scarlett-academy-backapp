import { User } from "../models/User";
import { hashPassword } from "../helpers/password.helper";

const ADMIN_EMAIL = "dreyes@bakano.ec";
const ADMIN_PASSWORD = "123456789";

export async function seedAdmin() {
  try {
    // Alta puntual de una cuenta existente, identificada por su ID y su correo verificado.
    // Nunca se crean cuentas ni se modifican las credenciales desde esta opción.
    const grant = process.env.SCARLETT_ADMIN_GRANT;
    if (process.env.VERCEL_ENV === "production" && grant) {
      const [id, email] = grant.split(":");
      if (id && /^[a-f0-9]{24}$/.test(id) && email) {
        await User.updateOne({ _id: id, email, isVerified: true, role: "user" }, { $set: { role: "admin" } });
      }
    }
    const existing = await User.findOne({ email: ADMIN_EMAIL.toLowerCase() });
    if (existing) {
      console.log(`Admin user already exists: ${ADMIN_EMAIL}`);
      return;
    }

    const hashedPassword = await hashPassword(ADMIN_PASSWORD);

    await User.create({
      name: "Diego",
      lastName: "Reyes",
      email: ADMIN_EMAIL.toLowerCase(),
      password: hashedPassword,
      role: "admin",
      isVerified: true,
      verificationToken: null,
      verificationTokenExpires: null,
      subscriptionStatus: "active",
      accessUntil: null,
    });

    console.log(`Admin user created: ${ADMIN_EMAIL}`);
  } catch (error) {
    console.error("Error seeding admin user:", error);
  }
}
