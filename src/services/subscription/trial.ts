import axios, { AxiosError } from "axios";
import type { IPayment } from "../../models/Payment";
import { getAuthHeaders } from "../payment/payphone";

const PAYPHONE_REVERSE_URL = "https://pay.payphonetodoesposible.com/api/Reverse";

/**
 * Anula el $1 de verificación de la prueba gratis.
 *
 * Se llama justo después de confirmar y de guardar el token. Payphone solo
 * acepta reversos el mismo día de la transacción; si falla, queda en el log
 * para anularlo a mano desde Payphone Business (Ventas → Anular).
 */
export async function reverseVerification(payment: IPayment): Promise<boolean> {
  if (!payment.payphoneTransactionId || payment.reversedAt) return Boolean(payment.reversedAt);
  try {
    const { data } = await axios.post(
      PAYPHONE_REVERSE_URL,
      { id: payment.payphoneTransactionId },
      { headers: getAuthHeaders(payment.environment as "test" | "prod"), timeout: 20000 },
    );
    if (data !== true) throw new Error(`Payphone respondió ${JSON.stringify(data)}`);
    payment.reversedAt = new Date();
    await payment.save();
    return true;
  } catch (error) {
    const e = error as AxiosError<{ message?: string }>;
    console.error(
      `[Trial] No se pudo reversar el $1 de ${payment.clientTransactionId} (tx ${payment.payphoneTransactionId}): ${e.response?.data?.message ?? e.message}. Anúlalo hoy en Payphone Business.`,
    );
    return false;
  }
}
