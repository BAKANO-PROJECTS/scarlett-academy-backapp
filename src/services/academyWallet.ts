import { CustomError } from "../errors/customError.error";
import { AcademyCourse } from "../models/AcademyCourse";
import { AcademyWallet } from "../models/AcademyWallet";
import { User } from "../models/User";
import { creditsEnabled, objectId, parseCost } from "./academyValidation";

function requireCredits() {
  if (!creditsEnabled()) throw new CustomError("Los créditos no están disponibles.", 404);
}

export async function wallet(userId: string): Promise<{ balance: number; unlocked: string[] }> {
  const state = await AcademyWallet.findById(objectId(userId)).select("balance unlocked").lean();
  return { balance: state?.balance ?? 0, unlocked: state?.unlocked ?? [] };
}

// Solo para referencias confirmadas por el proveedor y ligadas a esta cuenta.
// La referencia se conserva aun cuando el saldo se haya consumido por completo.
export async function credit(userId: string, reference: string, credits: number): Promise<void> {
  requireCredits();
  const _id = objectId(userId);
  if (typeof reference !== "string" || !reference.trim() || reference.length > 256 ||
      !Number.isSafeInteger(credits) || credits < 1) {
    throw new CustomError("La referencia o la cantidad de créditos no es válida.", 400);
  }
  if (!await User.exists({ _id })) throw new CustomError("La cuenta no existe.", 404);
  const ref = `credit:${reference.trim()}`;
  const filter = {
    _id,
    "movements.reference": { $ne: ref },
    balance: { $not: { $gt: Number.MAX_SAFE_INTEGER - credits } },
  };
  const changes = {
    $inc: { balance: credits },
    $push: { movements: { reference: ref, amount: credits, createdAt: new Date() } },
  };
  // Si dos abonos distintos intentan crear la cuenta a la vez, el segundo
  // puede reintentar sobre la cuenta existente con el mismo filtro atómico.
  for (const upsert of [true, false]) {
    try {
      const result = await AcademyWallet.updateOne(filter, changes, { upsert });
      if (result.matchedCount || result.upsertedCount) return;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === 11000)) throw error;
    }
  }
  const same = { $elemMatch: { reference: ref, amount: credits } };
  if (await AcademyWallet.exists({ _id, movements: same })) return;
  throw new CustomError("No se pudo registrar la recarga. Revisa su referencia y monto.", 409);
}

export async function unlock(userId: string, courseId: string, expectedCost: number): Promise<void> {
  requireCredits();
  const _id = objectId(userId);
  const id = objectId(courseId);
  const cost = parseCost(expectedCost, 1);
  const user = await User.findById(_id).select("role isVerified").lean();
  if (!user?.isVerified) throw new CustomError("Verifica tu cuenta para canjear créditos.", 403);
  const course = await AcademyCourse.findOne({ _id: id, published: true }).select("cost").lean();
  if (!course) throw new CustomError("Este curso no está disponible.", 404);
  if (user.role === "admin" || await AcademyWallet.exists({ _id, unlocked: id })) return;
  if (cost !== course.cost) throw new CustomError("El costo cambió. Vuelve a abrir el curso.", 409);

  const result = await AcademyWallet.updateOne(
    { _id, balance: { $gte: cost }, unlocked: { $ne: id } },
    {
      $inc: { balance: -cost },
      $addToSet: { unlocked: id },
      $push: { movements: {
        reference: `unlock:${_id}:${id}`, amount: -cost, courseId: id, createdAt: new Date(),
      } },
    },
  );
  if (!result.matchedCount && !await AcademyWallet.exists({ _id, unlocked: id })) {
    throw new CustomError("No tienes suficientes créditos para este curso.", 402);
  }
}
