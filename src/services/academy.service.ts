import { CustomError } from "../errors/customError.error";
import { User } from "../models/User";
import { AcademyCourse, type AcademyLesson } from "../models/AcademyCourse";
import { AcademyProgress } from "../models/AcademyProgress";
import { PAGE_SIZE, creditsEnabled, objectId, parseCourse, parsePage, parseVersion } from "./academyValidation";
import { wallet } from "./academyWallet";

export async function authorize(userId: string, admin: boolean) {
  const user = await User.findById(objectId(userId)).select("role accessUntil isVerified").lean();
  if (!user) throw new CustomError("Inicia sesión de nuevo.", 401);
  if (user.role === "admin") return user;
  if (admin) throw new CustomError("Se requiere acceso de administración.", 403);
  if (creditsEnabled()) {
    if (!user.isVerified) throw new CustomError("Verifica tu cuenta para ver los cursos.", 403);
  } else if (!user.accessUntil || user.accessUntil.getTime() <= Date.now()) {
    throw new CustomError("Necesitas acceso vigente para ver los cursos.", 403);
  }
  return user;
}

// La autorización de rutas comprueba la cuenta. Con créditos activos cada
// curso requiere además vigencia (costo cero) o un canje registrado.
async function courseAccess(userId: string) {
  if (!creditsEnabled()) return () => true;
  const user = await authorize(userId, false);
  if (user.role === "admin") return () => true;
  const unlocked = new Set((await wallet(userId)).unlocked);
  const active = (user.accessUntil?.getTime() ?? 0) > Date.now();
  return (id: string, cost = 0) => unlocked.has(id) || (cost === 0 && active);
}

async function requireAccess(userId: string, id: string, cost: number) {
  if (!(await courseAccess(userId))(id, cost)) {
    throw new CustomError(cost ? "Canjea créditos para ver este curso." : "Necesitas acceso vigente para este curso.", 403);
  }
}

function notFound(): never {
  throw new CustomError("Este curso no está disponible.", 404);
}

function conflict(): never {
  throw new CustomError("El curso cambió. Vuelve a abrirlo antes de guardar.", 409);
}

function visible(admin: boolean) {
  if (admin) return {};
  // Las primeras publicaciones no tenían campo cost.
  return creditsEnabled() ? { published: true } : { published: true, cost: { $in: [0, null] } };
}

function progressKey(userId: string, courseId: string) {
  return `${userId}:${courseId}`;
}

// Los identificadores no dependen del orden y una clase retirada deja de contar.
function completed(lessons: Pick<AcademyLesson, "id">[], saved?: string[]) {
  const ids = new Set(saved);
  return lessons.map(lesson => lesson.id).filter(id => ids.has(id));
}

export async function listCourses(userId: string, admin: boolean, page: unknown, q: unknown) {
  const { offset, pattern } = parsePage(page, q);
  const filter = { ...visible(admin), ...(q ? { $or: [{ title: pattern }, { category: pattern }] } : {}) };
  const [courses, total, canRead] = await Promise.all([
    AcademyCourse.find(filter).select("title description category published cost lessons.id")
      .sort({ updatedAt: -1, _id: -1 }).skip(offset).limit(PAGE_SIZE).lean(),
    AcademyCourse.countDocuments(filter),
    courseAccess(userId),
  ]);
  const keys = courses.map(course => progressKey(userId, course._id.toString()));
  const progress = await AcademyProgress.find({ _id: { $in: keys } }).lean();
  const byKey = new Map(progress.map(item => [item._id, item.completedIds]));
  const items = courses.map(({ _id, lessons, ...info }, i) => ({
    ...info,
    id: _id.toString(),
    cost: info.cost ?? 0,
    locked: !canRead(_id.toString(), info.cost),
    total: lessons.length,
    completed: completed(lessons, byKey.get(keys[i])).length,
  }));
  return { items, total };
}

const courseFields = "title description category published cost lessons version";

export async function readCourse(userId: string, admin: boolean, courseId: string) {
  const id = objectId(courseId);
  const course = await AcademyCourse.findOne({ _id: id, ...visible(admin) }).select(courseFields).lean();
  if (!course) notFound();
  await requireAccess(userId, id, course.cost);
  const { _id, ...fields } = course;
  const progress = await AcademyProgress.findById(progressKey(userId, id)).lean();
  return { ...fields, id, cost: fields.cost ?? 0, completedIds: completed(fields.lessons, progress?.completedIds) };
}

export async function createCourse(input: unknown) {
  const data = parseCourse(input);
  const course = await AcademyCourse.create(data);
  return { ...data, id: course._id.toString(), version: course.version };
}

export async function updateCourse(courseId: string, input: unknown) {
  const id = objectId(courseId);
  const version = parseVersion(input);
  const current = await AcademyCourse.findById(id).select("version cost lessons.id").lean();
  if (!current) notFound();
  if (current.version !== version) conflict();
  const data = parseCourse(input, current.lessons, current.cost);
  const result = await AcademyCourse.updateOne(
    { _id: id, version },
    { $set: data, $inc: { version: 1 } },
    { runValidators: true },
  );
  if (!result.matchedCount) conflict();
  return { ...data, id, version: version + 1 };
}

export async function completeLesson(userId: string, courseId: string, lessonId: string) {
  const id = objectId(courseId);
  const lesson = objectId(lessonId);
  const course = await AcademyCourse.findOne({ _id: id, ...visible(false) }).select("cost lessons.id").lean();
  if (!course) notFound();
  await requireAccess(userId, id, course.cost);
  if (!course.lessons.some(item => item.id === lesson)) {
    throw new CustomError("Esta clase no está disponible.", 404);
  }
  const progress = await AcademyProgress.findOneAndUpdate(
    { _id: progressKey(userId, id) },
    { $addToSet: { completedIds: lesson } },
    { upsert: true, new: true },
  ).lean();
  return { completedIds: completed(course.lessons, progress?.completedIds) };
}
