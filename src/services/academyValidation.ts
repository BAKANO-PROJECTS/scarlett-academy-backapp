import { Types } from "mongoose";
import { CustomError } from "../errors/customError.error";
import type { AcademyLesson } from "../models/AcademyCourse";

export const PAGE_SIZE = 12;
export const creditsEnabled = () => process.env.ACADEMY_CREDITS_ENABLED === "true";

export function parseCost(cost: unknown, minimum = 0) {
  if (typeof cost !== "number" || !Number.isInteger(cost) || cost < minimum || cost > 10000) {
    invalid(`El costo debe ser un número entero entre ${minimum} y 10000 créditos.`);
  }
  return cost;
}

function invalid(message: string): never {
  throw new CustomError(message, 400);
}

export function objectId(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) {
    invalid("El identificador no es válido.");
  }
  return value.toLowerCase();
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    invalid("Revisa los datos del curso.");
  }
  return value as Record<string, unknown>;
}

function field(value: unknown, name: string, max: number, required = false) {
  const raw = value === undefined ? "" : value;
  if (typeof raw !== "string" || raw.includes("\0") || raw.length > max) {
    invalid(`Revisa el campo «${name}». Admite hasta ${max} caracteres.`);
  }
  if (required && !raw.trim()) invalid(`Completa el campo «${name}».`);
  return raw.trim();
}

export function parsePage(page: unknown = "1", query?: unknown) {
  if (typeof page !== "string" || !/^[1-9]\d{0,6}$/.test(page)) {
    invalid("El número de página no es válido.");
  }
  const q = field(query, "Buscar", 120);
  const literal = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { offset: (Number(page) - 1) * PAGE_SIZE, pattern: new RegExp(literal, "i") };
}

function validVideo(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const path = url.pathname;
  switch (url.hostname) {
    case "youtube.com":
    case "www.youtube.com":
    case "m.youtube.com":
      if (/^\/watch\/?$/.test(path)) {
        return /^[\w-]{11}$/.test(url.searchParams.get("v") ?? "");
      }
      return /^\/(shorts|embed|live)\/[\w-]{11}\/?$/.test(path);
    case "youtu.be":
      return /^\/[\w-]{11}\/?$/.test(path);
    case "vimeo.com":
    case "www.vimeo.com":
      return /^\/\d+(\/[\w-]+)?\/?$/.test(path);
    case "player.vimeo.com":
      return /^\/video\/\d+\/?$/.test(path);
    case "iframe.mediadelivery.net":
      return /^\/embed\/\d+\/[a-zA-Z0-9-]+\/?$/.test(path);
    default:
      return false;
  }
}

export function parseVersion(input: unknown): number {
  const { version } = record(input);
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
    invalid("Falta una versión válida del curso.");
  }
  return version;
}

export function parseCourse(input: unknown, previous: Pick<AcademyLesson, "id">[] = [], currentCost = 0) {
  const data = record(input);
  const title = field(data.title, "Título del curso", 120, true);
  const description = field(data.description, "Descripción", 600);
  const category = field(data.category, "Categoría", 60);
  const published = data.published;
  if (typeof published !== "boolean") invalid("Indica si el curso está publicado.");
  const cost = parseCost(data.cost === undefined ? currentCost : data.cost);
  if (published && cost > 0 && !creditsEnabled()) {
    invalid("Activa los créditos antes de publicar este curso.");
  }
  if (!Array.isArray(data.lessons) || data.lessons.length > 100) {
    invalid("Envía una lista de hasta 100 clases.");
  }
  if (published && !data.lessons.length) invalid("Añade una clase para publicar.");

  const remaining = new Set(previous.map(lesson => lesson.id));
  const lessons = data.lessons.map((item, index): AcademyLesson => {
    const lesson = record(item);
    const label = `Clase ${index + 1}`;
    const id = lesson.id === undefined ? new Types.ObjectId().toString() : objectId(lesson.id);
    if (lesson.id !== undefined && !remaining.delete(id)) {
      invalid(`${label} duplicada o ajena al curso.`);
    }
    const title = field(lesson.title, `${label} · Título`, 120, true);
    const body = field(lesson.body, `${label} · Texto`, 10000);
    const videoUrl = field(lesson.videoUrl, `${label} · Video`, 500);
    if (videoUrl && !validVideo(videoUrl)) {
      invalid(`${label}. Usa un enlace HTTPS de YouTube, Vimeo o Bunny Stream.`);
    }
    if (published && !body && !videoUrl) {
      invalid(`${label}. Añade texto o video antes de publicar.`);
    }
    return { id, title, body, videoUrl };
  });
  return { title, description, category, published, cost, lessons };
}
