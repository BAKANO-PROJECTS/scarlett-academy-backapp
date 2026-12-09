/**
 * Prueba gratis de las asesorías.
 *
 * Payphone solo entrega el token de la tarjeta con un pago aprobado: no hay
 * cobro de $0 ni preautorización. Por eso se cobra $1 de verificación y se
 * reversa el mismo día (API Reverse, hasta las 23:59 EC). El primer cobro real
 * va con el token al terminar la prueba. Una prueba por persona.
 */
export const TRIAL_DAYS = 7;
/** Verificación de la tarjeta, en dólares. Se reversa apenas se confirma. */
export const TRIAL_VERIFY_AMOUNT = 1;
