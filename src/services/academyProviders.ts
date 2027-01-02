import axios from "axios";
import { createHash, randomBytes } from "node:crypto";
import { Environment, SignedDataVerifier, Type, JWSTransactionDecodedPayload } from "@apple/app-store-server-library";
import { appleRoot } from "../config/academyAppleRoot";
import { CustomError } from "../errors/customError.error";
import { AcademyTopUp } from "../models/AcademyTopUp";
import { credit } from "./academyWallet";
import { paymentReference } from "./payment/reference";

const bundle = "com.scarlettcordova.academy";
const payphone = "https://pay.payphonetodoesposible.com/api";
interface Pack { id: string; credits: number; cents: number }

function unavailable(): never {
  throw new CustomError("Método de recarga no disponible.", 503);
}

export function packConfig(): Pack[] {
  const raw = process.env.ACADEMY_CREDIT_PACKS;
  if (!raw) return [];
  let data;
  try { data = JSON.parse(raw); } catch { return unavailable(); }
  if (!Array.isArray(data) || data.length > 30) unavailable();
  const ids = new Set<string>();
  return data.map(item => {
    if (!item || typeof item.id !== "string" || !/^[\w.-]{1,100}$/.test(item.id) || ids.has(item.id) ||
        !Number.isSafeInteger(item.credits) || item.credits < 1 || item.credits > 10000 ||
        !Number.isSafeInteger(item.cents) || item.cents < 1 || item.cents > 1000000) unavailable();
    ids.add(item.id);
    return { id: item.id, credits: item.credits, cents: item.cents };
  });
}

export function accountToken(userId: string) {
  const value = createHash("sha256").update(bundle + ":" + userId.toLowerCase()).digest();
  value[6] = (value[6] & 15) | 0x50;
  value[8] = (value[8] & 63) | 0x80;
  const id = value.toString("hex", 0, 16);
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join("-");
}

function appleEnvironment() {
  if (process.env.VERCEL_ENV === "production") return Environment.PRODUCTION;
  if (process.env.ACADEMY_APPLE_SANDBOX === "true") return Environment.SANDBOX;
}

export function appleAvailable() {
  return !!appleEnvironment() && /^[1-9]\d{5,12}$/.test(process.env.ACADEMY_APPLE_ID ?? "");
}

export function validateApple(userId: string, tx: JWSTransactionDecodedPayload, env: Environment) {
  const pack = packConfig().find(p => p.id === tx.productId);
  if (!pack || tx.bundleId !== bundle || tx.environment !== env ||
      !tx.transactionId || !/^\d+$/.test(tx.transactionId) || tx.type !== Type.CONSUMABLE ||
      tx.appAccountToken?.toLowerCase() !== accountToken(userId) ||
      tx.revocationDate != null || tx.quantity !== 1) {
    throw new CustomError("La compra no corresponde a esta cuenta o producto.", 400);
  }
  return { reference: "apple:" + env + ":" + tx.transactionId, credits: pack.credits };
}

export async function redeemApple(userId: string, jws: unknown) {
  const env = appleEnvironment();
  if (!appleAvailable() || !env) unavailable();
  if (typeof jws !== "string" || !jws || jws.length > 32000) {
    throw new CustomError("Falta la compra firmada.", 400);
  }
  const verifier = new SignedDataVerifier([appleRoot], true, env, bundle, Number(process.env.ACADEMY_APPLE_ID));
  const tx = await verifier.verifyAndDecodeTransaction(jws).catch(() => {
    throw new CustomError("Apple no pudo validar esta compra.", 400);
  });
  const grant = validateApple(userId, tx, env);
  await credit(userId, grant.reference, grant.credits);
}

export function payphoneAvailable() {
  return !!(process.env.ACADEMY_PAYPHONE_LINK_TOKEN && process.env.ACADEMY_PAYPHONE_LINK_STORE_ID);
}

function options() {
  if (!payphoneAvailable()) unavailable();
  return {
    timeout: 9000, maxRedirects: 0,
    headers: { Authorization: "Bearer " + process.env.ACADEMY_PAYPHONE_LINK_TOKEN },
  };
}

export function paymentURL(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) unavailable();
  let url: URL;
  try { url = new URL(value); } catch { return unavailable(); }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !(url.hostname === "payp.page.link" || /(^|\.)(payphonetodoesposible\.com|payphone\.app)$/.test(url.hostname))) {
    unavailable();
  }
  return url.href;
}

export async function pending(userId: string) {
  const rows = await AcademyTopUp.find({ userId, paid: false }).sort({ createdAt: -1 }).lean();
  return rows.map(({ _id, credits, cents, url }) => ({ id: _id, credits, cents, url }));
}

export async function createLink(userId: string, packId: unknown, payerName = "") {
  const pack = packConfig().find(p => p.id === packId);
  if (!pack) throw new CustomError("Elige una recarga disponible.", 400);
  const recent = await AcademyTopUp.countDocuments({ userId, createdAt: { $gte: new Date(Date.now() - 600000) } });
  if (recent >= 3) throw new CustomError("Revisa tus recargas recientes antes de generar otra.", 429);
  const { credits, cents } = pack;
  const id = "sa" + randomBytes(14).toString("hex");
  const response = await axios.post(payphone + "/Links", {
    amount: cents, amountWithoutTax: cents, currency: "USD", reference: paymentReference(payerName, "Scarlett Academy - " + credits),
    clientTransactionId: id, storeId: process.env.ACADEMY_PAYPHONE_LINK_STORE_ID,
    oneTime: true, isAmountEditable: false,
  }, options()).catch(unavailable);
  const url = paymentURL(response.data);
  await AcademyTopUp.create({ _id: id, userId, credits, cents, url });
  return { id, credits, cents, url };
}

export async function checkLink(userId: string, id: string) {
  if (!/^sa[a-f0-9]{28}$/.test(id)) throw new CustomError("Referencia inválida.", 400);
  const row = await AcademyTopUp.findOne({ _id: id, userId }).lean();
  if (!row) throw new CustomError("Recarga no encontrada.", 404);
  if (row.paid) return true;
  const { data } = await axios.get(payphone + "/Sale/client/" + id, options()).catch(unavailable);
  const tx = (Array.isArray(data) ? data : [data]).find(t => t?.statusCode === 3);
  if (!tx) return false;
  if (tx.clientTransactionId !== id || tx.amount !== row.cents || tx.currency !== "USD" ||
      !/^[1-9]\d*$/.test(String(tx.transactionId)) ||
      (tx.storeId && tx.storeId !== process.env.ACADEMY_PAYPHONE_LINK_STORE_ID)) {
    throw new CustomError("Los datos del pago no coinciden.", 409);
  }
  await credit(userId, "payphone:" + tx.transactionId, row.credits);
  await AcademyTopUp.updateOne({ _id: id, userId }, { $set: { paid: true } });
  return true;
}
