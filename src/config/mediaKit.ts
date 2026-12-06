/** API de Instagram con inicio de sesión de Facebook (Graph API). */
export const IG_API = "https://graph.facebook.com/v23.0";

/** Cuenta profesional de Instagram de @scarlettcordova9 (portafolio "scarlettcordova9"). */
export const IG_USER_ID = process.env.IG_USER_ID || "17841401182605244";

/** Cada cuánto se vuelven a pedir los datos a Instagram (el límite es ~200 llamadas por hora). */
export const MEDIA_KIT_CACHE_MS = 10 * 60 * 1000;

/** Reels destacados del media kit (código del enlace instagram.com/reel/<código>). Mismo orden que en el frontend. */
export const FEATURED_REELS = [
  "DW6fPWbjbtP", // Lycan Fitness
  "DVhCo4CAZuh", // Sedal
  "DSD2BZoDTZO", // HerbalMax
  "DNQhZGkNjRa", // Sottile
  "DM_huS0s4hj", // Guitig, Tropical, 220V, Quintuples
  "DLVB50NsfyE", // KitKat
  "DeZjMe-RbhY", // Ésika
  "DGecUDTPYCj", // Guitig mandarina
  "DGby0gFS9zV", // L'Bel
  "DDheVYcu8Re", // Dr. Dry
  "C-2wDIRuBq6", // ITB (becas)
  "C7uF_GDyCFo", // L'Oréal Professionnel
];
