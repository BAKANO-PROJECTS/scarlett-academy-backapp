/**
 * Resolución de entorno a partir del Origin de la petición.
 *
 * test  -> localhost, túnel cloudflared (dev-project-*.bakano.ec), *.trycloudflare.com
 * prod  -> metodosk.ec y cualquier origin desconocido (producción por defecto)
 */

export type AppEnvironment = "test" | "prod";

/** Orígenes de desarrollo local (Vite). */
export const LOCAL_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
];

/** Orígenes del túnel cloudflared de desarrollo. */
export const TUNNEL_ORIGINS = [
  "https://dev-project-front.bakano.ec",
  "https://dev-project-back.bakano.ec",
];

/** Orígenes de producción. */
export const PROD_ORIGINS = [
  "https://scarlettcordova.com",
  "https://www.scarlettcordova.com",
  "https://metodosk.ec",
  "https://www.metodosk.ec",
];

/** Patrones adicionales permitidos (previews de Vercel, túneles efímeros). */
const ORIGIN_PATTERNS: RegExp[] = [
  /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i,
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/i,
  /^https:\/\/[a-z0-9-]+\.bakano\.ec$/i,
];

/** Patrones que fuerzan entorno de pruebas (credenciales Payphone de develop). */
const TEST_ORIGIN_PATTERNS: RegExp[] = [
  /localhost/i,
  /127\.0\.0\.1/,
  /^https:\/\/dev-project-(front|back)\.bakano\.ec$/i,
  /\.trycloudflare\.com$/i,
  // Previews de Vercel: nunca cobran de verdad.
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/i,
  /^https:\/\/testing-storybrand/i,
];

function extraOrigins(): string[] {
  return (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/** Whitelist completa de CORS. */
export function corsWhitelist(): string[] {
  return [
    ...LOCAL_ORIGINS,
    ...TUNNEL_ORIGINS,
    ...PROD_ORIGINS,
    "http://localhost:8100",
    "http://localhost:8101",
    "http://localhost:8080",
    process.env.FRONTEND_URL || "",
    ...extraOrigins(),
  ].filter(Boolean);
}

export function isOriginAllowed(origin: string): boolean {
  if (corsWhitelist().includes(origin)) return true;
  return ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
}

/**
 * Entorno efectivo del origin. Producción por defecto: si el origin no coincide
 * con ningún patrón de pruebas se usan las credenciales reales de Payphone.
 */
export function resolveEnvironment(origin?: string): AppEnvironment {
  if (!origin) return "prod";
  if (PROD_ORIGINS.includes(origin)) return "prod";
  return TEST_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin)) ? "test" : "prod";
}

/** URL del frontend a la que Payphone debe devolver a la usuaria. */
export function resolveFrontendUrl(origin?: string): string {
  if (origin) {
    try {
      const url = new URL(origin);
      return `${url.protocol}//${url.host}`;
    } catch {
      /* origin inválido: cae al fallback */
    }
  }
  return (process.env.FRONTEND_URL || PROD_ORIGINS[0]).replace(/\/$/, "");
}
