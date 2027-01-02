import type { IPayment } from "../../models/Payment"

/** El nombre puede venir del formulario o de la confirmación de PayPhone. */
export function paymentName(value: unknown) {
  if (typeof value !== "string") return ""
  return value.normalize("NFC").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim()
}

/** PayPhone admite 100 caracteres en reference. El identificador de la transacción es independiente. */
export function paymentReference(name: string, concept: string) {
  const payer = paymentName(name)
  if (!payer) return concept
  const suffix = " · " + concept
  return payer.slice(0, 100 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + suffix
}

export function payerLabel(payment: Pick<IPayment, "payerName" | "coachingCheckout">) {
  return paymentName(payment.payerName) || paymentName(payment.coachingCheckout?.basics?.name) || undefined
}
