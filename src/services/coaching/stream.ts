import { createHash } from "node:crypto";

const lessons: Record<string, string> = {
  "Hip thrust con barra": "hip-thrust-barra",
  "Hip thrust con mancuerna, en banco": "hip-thrust-mancuerna",
  "Hip thrust con mancuerna, espalda en el sofá": "hip-thrust-mancuerna",
  "Hip thrust unilateral": "hip-thrust-unilateral",
  "Hip thrust a una pierna": "hip-thrust-unilateral",
  "Hiperextensión a 45° enfocada en glúteo": "hiperextension",
  "Patada de glúteo en polea": "patada-polea",
  "Peso muerto rumano con barra": "peso-muerto-barra",
  "Peso muerto rumano con mancuernas": "peso-muerto-mancuernas",
  "Peso muerto rumano a una pierna": "peso-muerto-unilateral",
  "Puente de glúteo": "puente-gluteos",
  "Sentadilla sumo": "sentadilla-sumo",
};

function library() {
  const { BUNNY_STREAM_LIBRARY_ID: id, BUNNY_TOKEN_AUTH_KEY: key, BUNNY_VIDEO_MAP: raw } = process.env;
  if (!id || !/^\d+$/.test(id) || !key || !raw) return null;
  try {
    const videos = JSON.parse(raw);
    if (videos && typeof videos === "object" && !Array.isArray(videos)) return { id, key, videos };
  } catch { /* Configuración incompleta: el plan sigue disponible. */ }
  return null;
}

function guidFor(videos: Record<string, unknown>, name: string) {
  const guid = videos[name];
  return typeof guid === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(guid) ? guid : null;
}

export function trainingVideos() {
  const config = library();
  if (!config) return {};
  return Object.fromEntries(Object.entries(lessons).filter(([, key]) => guidFor(config.videos, key)));
}

export function mobilityVideos() {
  const config = library();
  return config ? ["movilidad-superior", "movilidad-inferior"].filter(key => guidFor(config.videos, key)) : [];
}

export function signedEmbed(name: string, until: Date) {
  const config = library();
  if (!config) return null;
  const guid = guidFor(config.videos, name);
  const expires = Math.floor(Math.min(Date.now() + 600_000, until.getTime()) / 1000);
  if (!guid || !(expires > Date.now() / 1000)) return null;
  const token = createHash("sha256").update(config.key + guid + expires).digest("hex");
  return {
    url: `https://iframe.mediadelivery.net/embed/${config.id}/${guid}?token=${token}&expires=${expires}&autoplay=true`,
    expiresAt: expires * 1000,
  };
}
