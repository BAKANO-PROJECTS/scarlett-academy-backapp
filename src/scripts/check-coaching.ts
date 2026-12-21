// Self-check de las reglas del formulario: npx ts-node src/scripts/check-coaching.ts
import assert from "node:assert/strict";
import { computeAlerts, computeArchetype, suggestPlan, type CoachingAnswers } from "../config/coaching";

const base: CoachingAnswers = {
  goal: "fat_loss", bodyResponse: "unknown", experience: "under_6m", place: "gym", days: "4",
  conditions: ["none"], food: "ok_needs_order", blocker: "consistency",
};
const a = (over: Partial<CoachingAnswers>): CoachingAnswers => ({ ...base, ...over });

assert.deepEqual(computeAlerts(base), []);
assert.deepEqual(computeAlerts(a({ conditions: ["pregnancy_postpartum", "knee"], food: "guilt" })), ["medical_authorization", "injury", "food_relationship"]);
assert.deepEqual(computeAlerts(a({ conditions: ["menopause"] })), ["hormonal"]);

assert.equal(suggestPlan(base), "monthly");
assert.equal(suggestPlan(a({ goal: "muscle" })), "semester");
assert.equal(suggestPlan(a({ blocker: "plateau" })), "annual");
assert.equal(suggestPlan(a({ experience: "cardio_only", goal: "strength" })), "annual");
assert.equal(suggestPlan(a({ food: "diet_cycles" })), "semester");

assert.equal(computeArchetype(a({ place: "home_none", days: "2-3", blocker: "time" }), 32), "mama_sin_tiempo");
assert.equal(computeArchetype(a({ goal: "muscle", bodyResponse: "hard_gainer" }), 24), "flaca_pierna");
assert.equal(computeArchetype(a({ experience: "over_2y", blocker: "plateau" }), 30), "estancada");
assert.equal(computeArchetype(a({ goal: "strength" }), 45), "mas_40_salud");
assert.equal(computeArchetype(a({ goal: "both" }), 25), null);

console.log("coaching rules OK");

// Seguimiento: días, tramos de cupón y códigos.
import { couponCode, followUpCopy, followUpDay, tierForDay, tierValidUntil } from "../config/coachingFollowUp";
const t0 = new Date("2026-12-01T15:00:00Z");
assert.equal(followUpDay(t0, new Date("2026-12-02T14:00:00Z")), 0);
assert.equal(followUpDay(t0, new Date("2026-12-02T15:00:00Z")), 1);
assert.equal(tierForDay(7), null);
assert.equal(tierForDay(8)?.percent, 10);
assert.equal(tierForDay(11)?.percent, 10);
assert.equal(tierForDay(12)?.percent, 15);
assert.equal(tierForDay(16), null);
assert.equal(tierValidUntil(t0, 11).toISOString(), "2026-12-13T15:00:00.000Z");
assert.equal(couponCode("  Nicole Andrade", "7q3k"), "SC-NICOLE-7Q3K");
assert.equal(couponCode("Ñusta", "ab12"), "SC-NUSTA-AB12");
for (let d = 1; d <= 15; d++) {
  const c = followUpCopy(d, { firstName: "Nicole", answers: base, planName: "Mensual", coupon: d >= 8 ? { code: "SC-NICOLE-7Q3K", percent: 10, validUntil: "13 de diciembre" } : null, hasPresale: true });
  assert.ok(c.subject && c.title && c.paragraphs.length && c.cta, `copy día ${d}`);
  if (d >= 8) assert.ok(c.paragraphs.join(" ").includes("SC-NICOLE-7Q3K"), `cupón en día ${d}`);
}
console.log("follow-up rules OK");

// Modo solo preventa: sin cupón desde el día 7.
for (let d = 7; d <= 15; d++) {
  const c = followUpCopy(d, { firstName: "Nicole", answers: base, planName: "Mensual", coupon: null, hasPresale: true, presaleOnly: { offers: [
    { name: "Trimestral", price: 97, regularPrice: 111 },
    { name: "Semestral", price: 177, regularPrice: 246 },
    { name: "Anual VIP", price: 297, regularPrice: 397 },
  ], until: "11 de enero" } });
  const message = c.paragraphs.join(" ");
  for (const label of ["$97", "$111", "$177", "$246", "$297", "$397", "11 de enero"]) assert.ok(message.includes(label));
  assert.ok(!message.includes("SC-"), `preventa día ${d}`);
}
console.log("presale-only copy OK");
