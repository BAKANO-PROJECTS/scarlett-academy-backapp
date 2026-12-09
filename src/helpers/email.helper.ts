// Punto de entrada de los correos: cada familia vive en ./email/*.ts y aquí se
// re-exporta con los mismos nombres para que ningún import cambie.
export { sendEbookPurchaseConfirmationEmail } from "./email/ebook";
export {
  sendVerificationEmail,
  sendLoginEmail,
  sendAdminInviteEmail,
  sendAccessExtendedEmail,
  sendPasswordResetEmail,
  sendPasswordResetConfirmationEmail,
} from "./email/account";
export {
  sendPaymentWelcomeEmail,
  sendPaymentAccessEmail,
  sendManualPaymentReceiptEmail,
} from "./email/payment";
export {
  sendCoachingIntakePaidEmail,
  sendCoachingWelcomeEmail,
  sendCoachingFollowUpEmail,
} from "./email/coaching";
export {
  sendRenewalReminderEmail,
  sendRenewalReceiptEmail,
  sendRenewalFailedEmail,
} from "./email/renewal";
