// Self-check del algoritmo de entrenamiento. Compilar con tsc (commonjs) y correr con node.
import assert from "node:assert/strict";
import { buildDays, buildSchedule, chooseTemplate, parseDose, suggestNext } from "../config/trainingAlgorithm";
import { TEMPLATES } from "../config/trainingTemplates";
import type { CoachingAnswers } from "../config/coaching";

assert.deepEqual(parseDose("3 × 10–15"), { sets: 3, min: 10, max: 15, unit: "reps", perSide: false, each: false });
assert.deepEqual(parseDose("3 × 8 por lado"), { sets: 3, min: 8, max: 8, unit: "reps", perSide: true, each: false });
assert.equal(parseDose("3 × 30 s por lado").unit, "s");
assert.equal(parseDose("3 × 20–30 s por lado").max, 30);
assert.equal(parseDose("3 × 20 m").unit, "m");
assert.equal(parseDose("3 × 10 pasos").unit, "pasos");
assert.equal(parseDose("2 × 10–15 c/u").each, true);

// Todas las filas de todas las plantillas se pueden interpretar.
for (const [key, t] of Object.entries(TEMPLATES)) {
  for (const place of ["gym", "home"] as const) {
    const days = buildDays(t, place, []);
    assert.ok(days.length >= 2, `${key} ${place}`);
    assert.ok(days.every((d) => d.exercises.length > 0));
  }
}

const base: CoachingAnswers = { goal: "fat_loss", bodyResponse: "unknown", experience: "under_6m", place: "gym", days: "4", conditions: ["none"], food: "ok_needs_order", blocker: "consistency" };
const a = (o: Partial<CoachingAnswers>): CoachingAnswers => ({ ...base, ...o });
assert.equal(chooseTemplate(a({ place: "home_none" }), 30, "estancada").key, "mas_40_salud");
assert.equal(chooseTemplate(a({}), 30, "flaca_pierna").key, "flaca_pierna");
assert.equal(chooseTemplate(a({ days: "5+" }), 30, null).key, "estancada");
assert.equal(chooseTemplate(a({ days: "4" }), 30, null).key, "flaca_pierna");
assert.equal(chooseTemplate(a({ days: "4" }), 30, "estancada").key, "flaca_pierna");
assert.deepEqual(buildSchedule(["A", "B"], 2), [["A", "B"], ["A", "B"], ["A", "B"], ["A", "B"]]);
assert.equal(chooseTemplate(a({ days: "2-3" }), 45, null).key, "mas_40_salud");
assert.equal(chooseTemplate(a({ days: "2-3", experience: "6m_2y" }), 30, null).key, "mama_sin_tiempo");
assert.equal(chooseTemplate(a({ place: "home_equipment" }), 30, null).place, "home");

assert.deepEqual(buildSchedule(["A", "B"]), [["A", "B", "A"], ["B", "A", "B"], ["A", "B", "A"], ["B", "A", "B"]]);
assert.deepEqual(buildSchedule(["1", "2", "3", "4"])[2], ["1", "2", "3", "4"]);

const valentina = buildDays(TEMPLATES.flaca_pierna, "gym", ["knee"]);
assert.equal(valentina[0]!.label, "Inferior (glúteo)");
const bulgara = valentina[0]!.exercises.find((e) => /búlgara/i.test(e.name))!;
assert.ok(bulgara.note!.includes("Rodilla"));
assert.equal(valentina[0]!.exercises[0]!.restSeconds, 150);

const ht = { dose: parseDose("4 × 8–10") };
assert.equal(suggestNext(ht, null, 1).weight, null);
assert.equal(suggestNext(ht, Array(4).fill({ weight: 40, reps: 10, rir: 2 }), 2).weight, 41);
assert.equal(suggestNext(ht, Array(4).fill({ weight: 40, reps: 9, rir: 2 }), 2).weight, 40);
assert.equal(suggestNext(ht, Array(4).fill({ weight: 40, reps: 10, rir: 1 }), 2).weight, 40); // más cerca del fallo que lo indicado: no sube
assert.equal(suggestNext(ht, Array(4).fill({ weight: 0, reps: 10, rir: 2 }), 2).weight, null);
assert.equal(suggestNext(ht, [{ weight: 40, reps: 10, rir: 3 }], 2).weight, 40); // faltaron series
console.log("training algorithm OK");
