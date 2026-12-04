// Self-check de la tokenización: npx tsx src/scripts/check-subscription.ts
import assert from "node:assert/strict";
import crypto from "crypto";
import { execFileSync } from "child_process";
import { chargeBody, encryptCardHolder } from "../services/subscription.service";
import type { ISubscription } from "../models/Subscription";

const key = "0123456789abcdef0123456789abcdef";
const enc = encryptCardHolder("Elisabeth Sobeck", key);

// Mismo resultado que openssl con IV de ceros (lo que hacen los ejemplos PHP/CryptoJS de Payphone).
const viaOpenssl = execFileSync("openssl", ["enc", "-aes-256-cbc", "-K", Buffer.from(key).toString("hex"), "-iv", "0".repeat(32), "-a", "-A"], { input: "Elisabeth Sobeck" }).toString().trim();
assert.equal(enc, viaOpenssl);
const d = crypto.createDecipheriv("aes-256-cbc", Buffer.from(key), Buffer.alloc(16, 0));
assert.equal(Buffer.concat([d.update(enc, "base64"), d.final()]).toString(), "Elisabeth Sobeck");
assert.throws(() => encryptCardHolder("x", "corta"));
console.log("cifrado OK");

const sub = {
  user: "u1", plan: "monthly", amountCents: 3700, intervalMonths: 1, cardToken: "ctok", cardHolder: enc,
  holder: { email: "a@b.com", phoneNumber: "593999999999", documentId: "0102030405", name: "Ana María Pérez" },
  billing: { city: "Cuenca", country: "EC", ipAddress: "1.2.3.4" },
} as unknown as ISubscription;
const body = chargeBody(sub, "ren-x-20270111", "store");
assert.equal(body.amount, body.amountWithoutTax + body.amountWithTax + body.tax);
assert.equal(body.order.lineItems[0].totalAmount, body.amount);
assert.equal(body.order.billTo.phoneNumber, "+593999999999");
assert.equal(body.order.billTo.firstName, "Ana");
assert.equal(body.order.billTo.lastName, "María Pérez");
assert.ok(body.clientTransactionId.length <= 50);
console.log("cuerpo del cobro OK");
