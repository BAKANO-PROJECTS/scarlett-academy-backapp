import { createReadStream, statSync } from "node:fs";
import { resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { request } from "node:https";
import { setTimeout as wait } from "node:timers/promises";
import { config } from "dotenv";

const assets = [
  ["movilidad-superior","MOVILIDAD/MOVILIDAD SUPERIOR(1).mp4",205160915],
  ["movilidad-inferior","MOVILIDAD/MOVILIDAD TREN INFERIOR.mp4",542181525],
  ["patada-polea","EJERCICIOS/PATADA EN POLEA.mp4",186103078],
  ["hiperextension","EJERCICIOS/HIPEREXTENSION(1).mp4",159482050],
  ["sentadilla-sumo","EJERCICIOS/SENTADILLA SUMO.mp4",151689521],
  ["peso-muerto-unilateral","EJERCICIOS/PESO MUERTO RUMANO UNILATERAL.mp4",164019869],
  ["peso-muerto-barra","EJERCICIOS/PESO MUERTO BARRA.mp4",84336529],
  ["peso-muerto-mancuernas","EJERCICIOS/PESO MUERTO MANCUERNAS.mp4",141548244],
  ["hip-thrust-unilateral","EJERCICIOS/HIP THRUST UNILATERAL.mp4",125589730],
  ["puente-gluteos","EJERCICIOS/PUENTE DE GLUTEOS.mp4",81384453],
  ["hip-thrust-barra","EJERCICIOS/HIP THRUST BARRA.mp4",116103761],
  ["hip-thrust-mancuerna","EJERCICIOS/HIP THRUST MANCUERNA.mp4",62367092],
  ["bienvenida-gym","VSL/SCARLETT GYM.mp4",77063337],
  ["bienvenida-casa","VSL/SCARLETT CASA.mp4",69731722],
] as const;

async function main() {
  const dir = resolve(process.argv[2] || "../LettS - Material de entrenamiento");
  for (const [, file, bytes] of assets) {
    if (statSync(resolve(dir, file)).size !== bytes) throw new Error(`Tamaño inesperado de ${file}`);
  }
  console.log(`Verificados ${assets.length} archivos.`);
  if (!process.argv.includes("--upload")) return;

  config();
  const { BUNNY_STREAM_LIBRARY_ID: id, BUNNY_STREAM_API_KEY: apiKey, BUNNY_TOKEN_AUTH_KEY: tokenKey } = process.env;
  if (!id || !/^\d+$/.test(id) || !apiKey || !tokenKey) throw new Error("Falta la configuración de Bunny Stream.");
  const base = `https://video.bunnycdn.com/library/${id}/videos`;
  const headers = { AccessKey: apiKey };
  async function api(path: string, title?: string) {
    const response = await fetch(base + path, {
      headers: { ...headers, "Content-Type": "application/json" },
      method: title ? "POST" : "GET",
      body: title ? JSON.stringify({ title }) : undefined,
    });
    if (!response.ok) throw new Error(`Bunny Stream respondió ${response.status}`);
    return response.json();
  }
  const map: Record<string, string> = {};
  for (const [key, file, bytes] of assets) {
    const title = `Lett’s · ${key}`;
    const result = await api(`?search=${encodeURIComponent(title)}`);
    const matches = result.items.filter((v: { title: string }) => v.title === title);
    if (matches.length > 1) throw new Error(`Hay duplicados de ${title}`);
    const video = matches[0] ?? await api("", title);
    if (video.videoLibraryId !== Number(id) || !video.guid) throw new Error("Biblioteca incorrecta.");
    if (video.status === 0) {
      const upload = request(`${base}/${video.guid}`, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/octet-stream", "Content-Length": bytes },
      });
      const response = new Promise<number>((done, reject) => {
        upload.on("error", reject);
        upload.on("response", res => { res.resume(); done(res.statusCode ?? 0); });
      });
      const [, status] = await Promise.all([pipeline(createReadStream(resolve(dir, file)), upload), response]);
      if (status < 200 || status >= 300) throw new Error(`Falló la carga de ${title} (${status})`);
    }
    map[key] = video.guid;
    console.log(`Registrado ${title}`);
  }
  for (const [key, guid] of Object.entries(map)) {
    for (let attempt = 1; ; attempt++) {
      const video = await api("/" + guid);
      if (video.status === 4) break;
      if (video.status === 5 || attempt > 120) throw new Error(`Revisar el procesamiento de ${key}`);
      await wait(15000);
    }
  }
  console.log("BUNNY_VIDEO_MAP=" + JSON.stringify(map));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
