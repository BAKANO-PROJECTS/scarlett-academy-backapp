import { CustomError } from "../errors/customError.error";
import { User } from "../models/User";
import { AcademyCourse, type AcademyLesson } from "../models/AcademyCourse";
import { AcademyProgress } from "../models/AcademyProgress";
import { PAGE_SIZE, objectId, parseCourse, parsePage, parseVersion } from "./academyValidation";

export async function authorize(userId: string, admin: boolean) {
  const user = await User.findById(objectId(userId)).select("role accessUntil").lean();
  if (!user) throw new CustomError("Inicia sesión de nuevo.", 401);
  if (user.role === "admin") return;
  if (admin) throw new CustomError("Se requiere acceso de administración.", 403);
  if (!user.accessUntil || user.accessUntil.getTime() <= Date.now()) {
    throw new CustomError("Necesitas acceso vigente para ver los cursos.", 403);
  }
}

function notFound(): never {
  throw new CustomError("Este curso no está disponible.", 404);
}

function conflict(): never {
  throw new CustomError("El curso cambió. Vuelve a abrirlo antes de guardar.", 409);
}

function visible(admin: boolean) {
  return admin ? {} : { published: true };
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
  const [courses, total] = await Promise.all([
    AcademyCourse.find(filter).select("title description category published lessons.id")
      .sort({ updatedAt: -1, _id: -1 }).skip(offset).limit(PAGE_SIZE).lean(),
    AcademyCourse.countDocuments(filter),
  ]);
  const keys = courses.map(course => progressKey(userId, course._id.toString()));
  const progress = await AcademyProgress.find({ _id: { $in: keys } }).lean();
  const byKey = new Map(progress.map(item => [item._id, item.completedIds]));
  const items = courses.map(({ _id, lessons, ...info }, i) => ({
    ...info,
    id: _id.toString(),
    total: lessons.length,
    completed: completed(lessons, byKey.get(keys[i])).length,
  }));
  return { items, total };
}

const courseFields = "title description category published lessons version";

export async function readCourse(userId: string, admin: boolean, courseId: string) {
  const id = objectId(courseId);
  const course = await AcademyCourse.findOne({ _id: id, ...visible(admin) }).select(courseFields).lean();
  if (!course) notFound();
  const { _id, ...fields } = course;
  const progress = await AcademyProgress.findById(progressKey(userId, id)).lean();
  return { ...fields, id, completedIds: completed(fields.lessons, progress?.completedIds) };
}

export async function createCourse(input: unknown) {
  const data = parseCourse(input);
  const course = await AcademyCourse.create(data);
  return { ...data, id: course._id.toString(), version: course.version };
}

export async function updateCourse(courseId: string, input: unknown) {
  const id = objectId(courseId);
  const version = parseVersion(input);
  const current = await AcademyCourse.findById(id).select("version lessons.id").lean();
  if (!current) notFound();
  if (current.version !== version) conflict();
  const data = parseCourse(input, current.lessons);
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
  const course = await AcademyCourse.findOne({ _id: id, published: true }).select("lessons.id").lean();
  if (!course) notFound();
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
