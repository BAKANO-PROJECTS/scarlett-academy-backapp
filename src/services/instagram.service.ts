import axios from "axios";
import { Setting } from "../models/Setting";
import { FEATURED_REELS, IG_API, IG_USER_ID, MEDIA_KIT_CACHE_MS } from "../config/mediaKit";

/**
 * Datos en vivo de Instagram para el media kit. Usa la API de Instagram con
 * inicio de sesión de Facebook (graph.facebook.com) y un token de usuario del
 * sistema de Bakano ("Bakano Metrics", app "Scarlett Cordova") que no vence:
 * IG_ACCESS_TOKEN. Bakano es socio de @scarlettcordova9 solo con Estadísticas.
 */

const CACHE_KEY = "instagram-media-kit";
const IDS_KEY = "instagram-featured-ids";
const INTENT_KEY = "instagram-purchase-intent-v2";
const INTENT_CACHE_MS = 6 * 60 * 60 * 1000;

type Breakdown = { key: string; value: number }[];

export interface MediaKitData {
  live: true;
  updatedAt: string;
  profile: { username: string; name: string; picture: string; followers: number; following: number; posts: number };
  engagementRate: number | null;
  avg: { likes: number; comments: number } | null;
  account28d: { reach: number | null; views: number | null; accountsEngaged: number | null; interactions: number | null };
  audience: { gender: Breakdown; age: Breakdown; country: Breakdown; city: Breakdown } | null;
  recent: { id: string; type: string; permalink: string; image: string; likes: number; comments: number; timestamp: string }[];
  featured: Record<string, { likes: number | null; comments: number | null; views: number | null; reach: number | null; saves: number | null; shares: number | null }>;
  purchaseIntent?: PurchaseIntent | null;
}

/** Comentarios de sus reels con marcas que muestran intención de compra: preguntan dónde comprar, el precio, o cuentan que ya compraron. */
export interface PurchaseIntent {
  analyzed: number;
  intent: number;
  pct: number;
  byReel: Record<string, number>;
  examples: { text: string; code: string }[];
}

// Sin tildes y en minúsculas. Preguntas de compra, precio, código o "ya lo compré".
const INTENT_RE = new RegExp([
  "donde (lo |la |los |las )?(compro|consigo|venden|encuentro|puedo comprar|lo puedo conseguir|se compra|se consigue)",
  "en que (tienda|farmacia|supermercado|local)", "\\bprecios?\\b", "cuanto (cuesta|vale|sale|esta)", "\\blink\\b", "enlace",
  "(lo|la|los|las) quiero", "me (lo|la|los|las) (compro|llevo|pido)", "(ya )?(lo|la|los|las) (compre|pedi|tengo)", "ya (lo |la )?compre",
  "(lo|la|los|las) voy a (comprar|probar|pedir)", "voy a (comprar|probar)", "quiero (probar|comprar|uno|una|el|la)", "necesito (eso|uno|una|esto)",
  "codigo", "cupon", "descuento", "hacen envios", "envian a", "delivery", "a domicilio",
  "(corro|corriendo|yendo|voy|vamos) a (comprar|buscar|la tienda)", "\\ba comprar\\b", "lo necesito", "los necesito", "la necesito",
].join("|"));
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const isPurchaseIntent = (text: string) => INTENT_RE.test(norm(text));

interface IgMedia {
  id: string;
  media_type: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
}

async function getSetting<T>(key: string): Promise<{ value: T; updatedAt: Date } | null> {
  try {
    const doc = await Setting.findOne({ key }).lean();
    return doc ? { value: doc.value as T, updatedAt: doc.updatedAt as Date } : null;
  } catch {
    return null;
  }
}

async function saveSetting(key: string, value: unknown) {
  try {
    await Setting.updateOne({ key }, { $set: { value } }, { upsert: true });
  } catch (error) {
    console.error(`[instagram] no se pudo guardar ${key}:`, (error as Error).message);
  }
}

const ig = (path: string, token: string, params: Record<string, string | number> = {}) =>
  axios.get(`${IG_API}${path}`, { params: { ...params, access_token: token }, timeout: 12000 }).then((r) => r.data);

/** Lee la respuesta de /insights con metric_type=total_value. */
export function totals(data: { data?: { name: string; total_value?: { value?: number } }[] }): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of data?.data ?? []) if (typeof m.total_value?.value === "number") out[m.name] = m.total_value.value;
  return out;
}

/** Lee follower_demographics con un breakdown: [{ key, value }] ordenado de mayor a menor. */
export function breakdown(data: { data?: { total_value?: { breakdowns?: { results?: { dimension_values: string[]; value: number }[] }[] } }[] }): Breakdown {
  const results = data?.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [];
  return results.map((r) => ({ key: r.dimension_values.join(" "), value: r.value })).sort((a, b) => b.value - a.value);
}

export const shortcodeOf = (permalink: string) => permalink.match(/\/(?:reel|p|tv)\/([^/?#]+)/)?.[1] ?? "";

const settle = async <T>(p: Promise<T>): Promise<T | null> => {
  try { return await p; } catch (error) {
    console.error("[instagram]", axios.isAxiosError(error) ? JSON.stringify(error.response?.data?.error ?? error.message) : error);
    return null;
  }
};

const MEDIA_FIELDS = "id,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count";

/** Busca los ids de los reels destacados recorriendo el feed (una sola vez; luego quedan guardados). */
async function featuredIds( firstPage: IgMedia[], next: string | undefined): Promise<Record<string, string>> {
  const known = (await getSetting<Record<string, string>>(IDS_KEY))?.value ?? {};
  const found: Record<string, string> = { ...known };
  const want = () => FEATURED_REELS.filter((c) => !found[c]);
  const take = (items: IgMedia[]) => { for (const m of items) { const c = shortcodeOf(m.permalink); if (FEATURED_REELS.includes(c)) found[c] = m.id; } };
  take(firstPage);
  for (let page = 0; next && want().length && page < 8; page++) {
    const data = await settle(axios.get(next, { timeout: 12000 }).then((r) => r.data));
    if (!data) break;
    take(data.data ?? []);
    next = data.paging?.next;
  }
  if (Object.keys(found).length > Object.keys(known).length) await saveSetting(IDS_KEY, found);
  return found;
}

async function fetchLive(token: string): Promise<MediaKitData | null> {
  const userId = IG_USER_ID;
  const profile = await settle(ig(`/${userId}`, token, { fields: "username,name,profile_picture_url,followers_count,follows_count,media_count" }));
  if (!profile) return null;
  const until = Math.floor(Date.now() / 1000);
  const since = until - 28 * 86400;
  const demo = (b: string) => settle(ig(`/${userId}/insights`, token, { metric: "follower_demographics", period: "lifetime", timeframe: "this_month", breakdown: b, metric_type: "total_value" }));

  const [media, account, gender, age, country, city] = await Promise.all([
    settle(ig(`/${userId}/media`, token, { fields: MEDIA_FIELDS, limit: 50 })),
    settle(ig(`/${userId}/insights`, token, { metric: "reach,views,accounts_engaged,total_interactions", period: "day", metric_type: "total_value", since, until })),
    demo("gender"), demo("age"), demo("country"), demo("city"),
  ]);

  const items: IgMedia[] = media?.data ?? [];
  const sample = items.slice(0, 12);
  const followers = profile.followers_count ?? 0;
  const avgLikes = sample.length ? sample.reduce((s, m) => s + (m.like_count ?? 0), 0) / sample.length : 0;
  const avgComments = sample.length ? sample.reduce((s, m) => s + (m.comments_count ?? 0), 0) / sample.length : 0;

  const ids = await featuredIds(items, media?.paging?.next);
  const featuredEntries = await Promise.all(FEATURED_REELS.filter((c) => ids[c]).map(async (code) => {
    const id = ids[code]!;
    const [basic, ins] = await Promise.all([
      settle(ig(`/${id}`, token, { fields: "like_count,comments_count" })),
      settle(ig(`/${id}/insights`, token, { metric: "views,reach,saved,shares" })),
    ]);
    const v = (name: string) => ins?.data?.find((m: { name: string }) => m.name === name)?.values?.[0]?.value ?? null;
    return [code, { likes: basic?.like_count ?? null, comments: basic?.comments_count ?? null, views: v("views"), reach: v("reach"), saves: v("saved"), shares: v("shares") }] as const;
  }));

  const intentData = await purchaseIntent(token, ids, profile.username);
  const acc = account ? totals(account) : {};
  const audience = gender || age || country || city
    ? { gender: gender ? breakdown(gender) : [], age: age ? breakdown(age) : [], country: country ? breakdown(country) : [], city: city ? breakdown(city).slice(0, 8) : [] }
    : null;

  return {
    live: true,
    updatedAt: new Date().toISOString(),
    profile: { username: profile.username, name: profile.name ?? "", picture: profile.profile_picture_url ?? "", followers, following: profile.follows_count ?? 0, posts: profile.media_count ?? 0 },
    engagementRate: followers && sample.length ? Math.round(((avgLikes + avgComments) / followers) * 10000) / 100 : null,
    avg: sample.length ? { likes: Math.round(avgLikes), comments: Math.round(avgComments) } : null,
    account28d: { reach: acc.reach ?? null, views: acc.views ?? null, accountsEngaged: acc.accounts_engaged ?? null, interactions: acc.total_interactions ?? null },
    audience,
    recent: items.slice(0, 18).map((m) => ({
      id: m.id, type: m.media_product_type ?? m.media_type, permalink: m.permalink,
      image: m.media_type === "VIDEO" ? m.thumbnail_url ?? "" : m.media_url ?? "",
      likes: m.like_count ?? 0, comments: m.comments_count ?? 0, timestamp: m.timestamp,
    })).filter((m) => m.image),
    featured: Object.fromEntries(featuredEntries),
    purchaseIntent: intentData,
  };
}

/** Lee hasta 300 comentarios por reel destacado (sin usuarios) y cuenta los de intención de compra. Caché de 6 h. */
async function purchaseIntent(token: string, ids: Record<string, string>, own: string): Promise<PurchaseIntent | null> {
  const cached = await getSetting<PurchaseIntent>(INTENT_KEY);
  if (cached && Date.now() - cached.updatedAt.getTime() < INTENT_CACHE_MS) return cached.value;
  const codes = FEATURED_REELS.filter((c) => ids[c]);
  const perReel = await Promise.all(codes.map(async (code) => {
    const texts: string[] = [];
    let page = await settle(ig(`/${ids[code]}/comments`, token, { fields: "text,username", limit: 100 }));
    if (!page) return null;
    for (let n = 0; page && n < 3; n++) {
      for (const c of (page.data ?? []) as { text?: string; username?: string }[]) if (c.text && c.username !== own) texts.push(c.text);
      page = page.paging?.next ? await settle(axios.get(page.paging.next, { timeout: 12000 }).then((r) => r.data)) : null;
    }
    return [code, texts] as const;
  }));
  let analyzed = 0, intent = 0;
  const failed = perReel.filter((x) => !x).length;
  const byReel: Record<string, number> = {};
  const examples: { text: string; code: string }[] = [];
  const pool: { text: string; code: string }[][] = [];
  for (const r of perReel) {
    if (!r) continue;
    const [code, texts] = r;
    analyzed += texts.length;
    const hits = texts.filter(isPurchaseIntent);
    intent += hits.length;
    byReel[code] = hits.length;
    pool.push(hits.map((h) => ({ text: h.replace(/@\S+/g, "").replace(/\s+/g, " ").trim(), code })).filter((x) => x.text.length >= 8 && x.text.length <= 80));
  }
  // Uno por reel en cada vuelta, para que se vean varias marcas
  for (let i = 0; examples.length < 8 && pool.some((p) => p[i]); i++) for (const p of pool) if (p[i] && examples.length < 8) examples.push(p[i]!);
  // Sin permiso para leer comentarios fallan todos: no se inventa el dato
  if (!analyzed || failed === codes.length) return cached?.value ?? null;
  const out = { analyzed, intent, pct: Math.round((intent / analyzed) * 1000) / 10, byReel, examples };
  await saveSetting(INTENT_KEY, out);
  return out;
}

/** Datos del media kit con caché de MEDIA_KIT_CACHE_MS. Si Instagram falla, devuelve lo último que funcionó; sin token, null. */
export async function getMediaKit(): Promise<MediaKitData | null> {
  const cached = await getSetting<MediaKitData>(CACHE_KEY);
  if (cached && Date.now() - cached.updatedAt.getTime() < MEDIA_KIT_CACHE_MS) return cached.value;
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return cached?.value ?? null;
  const fresh = await fetchLive(token);
  if (!fresh) return cached?.value ?? null;
  await saveSetting(CACHE_KEY, fresh);
  return fresh;
}
