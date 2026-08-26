import { currentPricing } from "../config/pricing";

export function getStatus() {
  const pricing = currentPricing();

  return {
    deadline: pricing.presaleDeadline,
    isActive: pricing.isPresale,
    /** Precio que se cobrará ahora mismo. */
    currentPrice: pricing.amount,
    presalePrice: pricing.presalePrice,
    regularPrice: pricing.regularPrice,
    accessMonths: pricing.accessMonths,
    whatsappNumber: process.env.WHATSAPP_NUMBER,
  };
}
