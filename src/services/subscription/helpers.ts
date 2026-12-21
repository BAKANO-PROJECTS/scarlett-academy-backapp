import crypto from "crypto";
import { ISubscription } from "../../models/Subscription";
import { resolveFrontendUrl } from "../../config/environments";
import { PayphoneEnvironment } from "../payment/payphone";

/** Lo que el formulario guarda (nombre) → ISO 3166-1 alfa-2 que pide Payphone en billTo. */
export const COUNTRY_CODES: Record<string, string> = {
  Ecuador: "EC", Colombia: "CO", Perú: "PE", México: "MX", "Estados Unidos": "US", España: "ES",
  Chile: "CL", Argentina: "AR", Venezuela: "VE", Bolivia: "BO", Panamá: "PA", "Costa Rica": "CR",
  Guatemala: "GT", "República Dominicana": "DO", Uruguay: "UY", Paraguay: "PY", Canadá: "CA", Italia: "IT",
};

export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  // El servidor puede estar en otra zona horaria. Evitar cambios por horario de verano.
  result.setUTCMonth(result.getUTCMonth() + months);
  return result;
}

export const DAY = 24 * 60 * 60 * 1000;
/** Aviso previo: 3 días para mensual y trimestral, 7 para semestral y anual. */
export const reminderLeadMs = (intervalMonths: number) => (intervalMonths >= 6 ? 7 : 3) * DAY;

export function codingPassword(environment: PayphoneEnvironment): string | null {
  const key = environment === "test"
    ? process.env.PAYPHONE_TEST_CODING_PASSWORD || process.env.PAYPHONE_CODING_PASSWORD
    : process.env.PAYPHONE_CODING_PASSWORD;
  return key || null;
}

/**
 * Cifra el nombre del titular como lo pide Payphone: AES-256-CBC "sin vector de
 * inicialización" (IV de ceros), PKCS7 y base64. La clave es la "clave de
 * codificación" de la app en Payphone Developer y tiene que medir 32 bytes.
 */
export function encryptCardHolder(name: string, key: string): string {
  const keyBytes = Buffer.from(key, "utf8");
  if (keyBytes.length !== 32) throw new Error("La clave de codificación de Payphone debe tener 32 caracteres");
  const cipher = crypto.createCipheriv("aes-256-cbc", keyBytes, Buffer.alloc(16, 0));
  return Buffer.concat([cipher.update(name, "utf8"), cipher.final()]).toString("base64");
}

export const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
export const cardLabel = (s: ISubscription) =>
  `${s.card.brand || "tarjeta"}${s.card.lastDigits ? ` terminada en ${s.card.lastDigits}` : ""}`;
export const appUrl = (path: string) => `${resolveFrontendUrl(process.env.FRONTEND_URL)}${path}`;
