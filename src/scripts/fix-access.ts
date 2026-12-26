import "dotenv/config";
import { dbConnect } from "../config/mongo";
import { COACHING_LAUNCH, COACHING_PLANS } from "../config/coaching";
import { Payment, type PaymentPlan } from "../models/Payment";
import { ManualPayment } from "../models/ManualPayment";
import { User } from "../models/User";
import { addMonths } from "../services/subscription/helpers";
import { ACCESS_MONTHS } from "../config/pricing";

function planMonths(plan: PaymentPlan): number {
  return plan === "reto" ? ACCESS_MONTHS : COACHING_PLANS[plan].months;
}

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error("Uso: pnpm ts-node src/scripts/fix-access.ts <email>");
    process.exit(1);
  }

  await dbConnect();

  const user = await User.findOne({ email: email.toLowerCase().trim() });
  if (!user) {
    console.error("Usuario no encontrado:", email);
    process.exit(1);
  }

  const [latestPayphone, latestManual] = await Promise.all([
    Payment.findOne({ user: user._id, status: "approved" })
      .sort({ updatedAt: -1 })
      .lean(),
    ManualPayment.findOne({ user: user._id, status: "approved" })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  type PaymentLike = { plan: PaymentPlan; date: Date; isPresale?: boolean; bonusDays?: number };

  const candidates: PaymentLike[] = [];
  if (latestPayphone) {
    candidates.push({
      plan: latestPayphone.plan,
      date: new Date(latestPayphone.updatedAt),
      isPresale: latestPayphone.isPresale,
      bonusDays: latestPayphone.bonusDays,
    });
  }
  if (latestManual) {
    candidates.push({
      plan: latestManual.plan,
      date: new Date(latestManual.createdAt),
    });
  }

  if (candidates.length === 0) {
    console.error("No hay pagos aprobados para este usuario.");
    process.exit(1);
  }

  candidates.sort((a, b) => b.date.getTime() - a.date.getTime());
  const latest = candidates[0];

  const base = latest.isPresale && latest.plan !== "reto" && latest.date < new Date(COACHING_LAUNCH)
    ? new Date(COACHING_LAUNCH) : latest.date;
  const newAccessUntil = addMonths(base, planMonths(latest.plan));
  newAccessUntil.setUTCDate(newAccessUntil.getUTCDate() + (latest.bonusDays ?? 0));

  console.log("Usuario:", user.email);
  console.log("Plan usado:", latest.plan);
  console.log("Fecha del último pago:", latest.date.toISOString());
  console.log("accessUntil anterior:", user.accessUntil?.toISOString() ?? "null");
  console.log("accessUntil nuevo:", newAccessUntil.toISOString());

  user.accessUntil = newAccessUntil;
  await user.save();

  console.log("✅ Acceso corregido.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
