const test = require('node:test')
const assert = require('node:assert/strict')
const { initial, decide } = require('../dist/services/conversionDecision')
const sample = (purchases, views = 1200, checkouts = 90) => ({ views, selections: 150, checkouts, purchases })
const start = initial('2026-12-21')
const end = '2027-01-12'
const stats = { control: sample(1), clarity: sample(42), action: sample(0) }
const experiment = decide(start, stats, '2026-12-29', end)
test('no prueba con poco tiempo, pocos datos ni cerca de la tarifa regular', () => {
  assert.equal(decide(start, stats, '2026-12-28', end), start)
  assert.equal(decide(start, { ...stats, control: sample(2,499) }, '2026-12-29', end), start)
  assert.equal(decide(start, stats, '2027-01-05', end), start)
  assert.equal(experiment.challenger, 'clarity')
  assert.equal(experiment.active, 'control')
  assert.equal(experiment.round, 1)
})
test('eleva una variante solo tras un corte semanal y con compras suficientes', () => {
  const weak = { ...stats, clarity: sample(7) }
  assert.equal(decide(experiment, weak, '2027-01-05', end), experiment)
  assert.equal(decide(experiment, stats, '2027-01-04', end), experiment)
  const win = decide(experiment, stats, '2027-01-05', end)
  assert.equal(win.active, 'clarity')
  assert.equal(win.stage, 'winner')
  assert.equal(decide(win, stats, '2027-01-12', end), win)
  assert.equal(decide(win, stats, '2027-01-12', null).challenger, 'action')
  assert.equal(initial('2027-01-12').active, 'control')
})
test('no promueve por clics, caída de inicios o tráfico irregular y retira regresiones', () => {
  const cases = [
    { ...stats, clarity: sample(42,1200,60) },
    { ...stats, clarity: sample(42,700) },
    { ...stats, clarity: sample(3) },
    { ...stats, clarity: sample(200) },
  ]
  for (const c of cases) assert.equal(decide(experiment,c,'2027-01-05',end).active, 'control')
  const regression = decide(experiment, { ...stats, control: sample(42), clarity: sample(1) }, '2027-01-01', end)
  assert.equal(regression.stage,'hold')
  assert.equal(regression.challenger,null)
  assert.equal(decide(experiment, cases[2], '2027-01-11', end).stage, 'hold')
})
test('no reabre pruebas agotadas y no compara datos de la siguiente tarifa', () => {
  const done = { ...start, stage: 'hold', round: 2 }
  assert.equal(decide(done,stats,'2027-02-20',null),done)
  assert.equal(decide(experiment, stats,'2027-01-12',end).active,'control')
})
