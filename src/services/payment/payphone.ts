import { CustomError } from "../../errors/customError.error";
import { AppEnvironment } from "../../config/environments";

export const PAYPHONE_BASE_URL = "https://pay.payphonetodoesposible.com/api/button";
export const PAYPHONE_BOX_CONFIRM_URL =
  "https://paymentbox.payphonetodoesposible.com/api/confirm";

export type PayphoneEnvironment = AppEnvironment;

/**
 * Credenciales de Payphone según entorno.
 * prod -> PAYPHONE_TOKEN / PAYPHONE_STORE_ID
 * test -> PAYPHONE_TEST_TOKEN / PAYPHONE_TEST_STORE_ID (fallback a las de prod)
 */
export function getPayphoneCredentials(environment: PayphoneEnvironment) {
  const token =
    environment === "test"
      ? process.env.PAYPHONE_TEST_TOKEN || process.env.PAYPHONE_TOKEN
      : process.env.PAYPHONE_TOKEN;
  const storeId =
    environment === "test"
      ? process.env.PAYPHONE_TEST_STORE_ID || process.env.PAYPHONE_STORE_ID
      : process.env.PAYPHONE_STORE_ID;

  if (!token || !storeId) {
    throw new CustomError(
      `Missing Payphone credentials for environment "${environment}"`,
      500,
    );
  }
  return { token, storeId };
}

export function getAuthHeaders(environment: PayphoneEnvironment) {
  const { token } = getPayphoneCredentials(environment);
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}
