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
