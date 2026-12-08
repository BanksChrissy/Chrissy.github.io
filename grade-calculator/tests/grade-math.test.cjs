'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate } = require('../grade-math.js');

const category = (id, weight) => ({ id, name: id, weight });
const assignment = (categoryId, earned, possible, id = 'a') => ({
  id, name: id, categoryId, earned, possible
});
const calc = (categories, assignments, overrides = {}) => calculate({
  target: 80, scenario: 80, categories, assignments, ...overrides
});
const near = (actual, expected) => assert.ok(
  Math.abs(actual - expected) < 1e-9, `${actual} should equal ${expected}`
);

test('category averages are weighted by points, then by category weights', () => {
  const result = calc([category('quiz', 25), category('test', 75)], [
    assignment('quiz', 10, 10, 'q1'), assignment('quiz', 0, 90, 'q2'),
    assignment('test', 90, 100, 't1')
  ]);
  near(result.current, 70); // 25% of 10% plus 75% of 90%.
  near(result.projected, 70);
  assert.equal(result.neededStatus, 'complete');
  assert.equal(result.required, null);
});

test('a recorded zero counts; a blank score is future work; empty rows are ignored', () => {
  const result = calc([category('all', 100)], [
    assignment('all', 0, 20, 'zero'),
    assignment('all', '', 20, 'future'),
    assignment('all', '', '', 'new')
  ]);
  near(result.current, 0);
  near(result.projected, 40);
  assert.equal(result.gradedCount, 1);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.totals.ignoredCount, 1);
  near(result.required, 160);
  assert.equal(result.neededStatus, 'impossible');
});

test('a missing category normalizes current grade but blocks final forecasts', () => {
  const result = calc([category('quiz', 25), category('exam', 75)], [
    assignment('quiz', 18, 20)
  ]);
  near(result.current, 90);
  near(result.currentWeight, 25);
  assert.deepEqual(result.missingCategories, [{ id: 'exam', name: 'exam', weight: 75 }]);
  assert.equal(result.projected, null);
  assert.equal(result.required, null);
  assert.equal(result.neededStatus, 'incomplete');
});

test('remaining final exam score is solved across the test category denominator', () => {
  const result = calc([category('assignments', 60), category('tests', 40)], [
    assignment('assignments', 90, 100, 'homework'),
    assignment('tests', 70, 100, 'midterm'),
    assignment('tests', '', 100, 'final')
  ]);
  near(result.current, 82);
  near(result.base, 68);
  near(result.remainingWeight, 20);
  near(result.required, 60);
  near(result.projected, 84);
  near(result.minPossible, 68);
  near(result.maxPossible, 88);
  assert.equal(result.neededStatus, 'feasible');
});

test('required future percentage accounts for different remaining category fractions', () => {
  const result = calc([category('a', 30), category('b', 70)], [
    assignment('a', 90, 100, 'a1'), assignment('a', '', 100, 'a2'),
    assignment('b', 160, 200, 'b1'), assignment('b', '', 50, 'b2')
  ]);
  near(result.base, 58.3);
  near(result.remainingWeight, 29);
  near(result.required, (80 - 58.3) / 29 * 100);
  const projected = calc([category('a', 30), category('b', 70)], [
    assignment('a', 90, 100, 'a1'), assignment('a', '', 100, 'a2'),
    assignment('b', 160, 200, 'b1'), assignment('b', '', 50, 'b2')
  ], { scenario: result.required });
  near(projected.projected, 80);
});

test('recorded extra credit is preserved without clamping the grade', () => {
  const result = calc([category('all', 100)], [assignment('all', 110, 100)]);
  near(result.current, 110);
  near(result.projected, 110);
  assert.equal(result.errors.length, 0);
});

test('a secured target needs zero on remaining entered work', () => {
  const result = calc([category('all', 100)], [
    assignment('all', 100, 100, 'done'), assignment('all', '', 20, 'pending')
  ]);
  near(result.required, 0);
  assert.ok(result.rawRequired < 0);
  assert.equal(result.neededStatus, 'secured');
});

test('zero-weight categories do not block forecasting or change the grade', () => {
  const result = calc([category('all', 100), category('unused', 0)], [
    assignment('all', 85, 100)
  ]);
  near(result.current, 85);
  near(result.projected, 85);
  assert.equal(result.missingCategories.length, 0);
  assert.equal(result.neededStatus, 'complete');
});

test('all future work gives no current grade but a calculable future target', () => {
  const result = calc([category('all', 100)], [assignment('all', '', 100)]);
  assert.equal(result.current, null);
  near(result.required, 80);
  near(result.projected, 80);
  assert.equal(result.neededStatus, 'feasible');
});

test('weights must total 100, allowing floating-point representation noise', () => {
  const invalid = calc([category('a', 40), category('b', 40)], [
    assignment('a', 80, 100), assignment('b', 80, 100)
  ]);
  assert.equal(invalid.validWeights, false);
  assert.equal(invalid.current, null);
  assert.equal(invalid.projected, null);
  assert.equal(invalid.neededStatus, 'invalid');
  const valid = calc([category('a', 33.33), category('b', 33.33), category('c', 33.34)], [
    assignment('a', 80, 100), assignment('b', 80, 100), assignment('c', 80, 100)
  ]);
  assert.equal(valid.validWeights, true);
  near(valid.current, 80);
});

test('invalid numeric entries never become zero or disappear from course results', () => {
  for (const [earned, possible] of [['abc', 100], [-1, 100], [50, 0],
    [50, ''], [50, -10], [50, Infinity], [true, 100], ['0x10', 100]]) {
    const result = calc([category('all', 100)], [assignment('all', earned, possible)]);
    assert.ok(result.errors.length > 0);
    assert.equal(result.current, null);
    assert.equal(result.projected, null);
    assert.equal(result.neededStatus, 'invalid');
  }
});

test('an orphan assignment category produces an explicit error', () => {
  const result = calc([category('all', 100)], [assignment('missing', 80, 100)]);
  assert.equal(result.errors[0].field, 'assignmentCategory');
  assert.equal(result.current, null);
});

test('invalid category, target, scenario and missing category list are validated', () => {
  const cases = [
    calc([category('all', '')], []),
    calc([category('all', -1)], []),
    calc([category('all', 100)], [], { target: '' }),
    calc([category('all', 100)], [], { scenario: 101 }),
    calc([], []),
    calc([category('same', 50), category('same', 50)], [])
  ];
  for (const result of cases) {
    assert.ok(result.errors.length > 0);
    assert.equal(result.neededStatus, 'invalid');
  }
});

test('decimal scores remain precise without per-assignment or category rounding', () => {
  const result = calc([category('a', 10), category('b', 25), category('c', 40), category('d', 25)], [
    assignment('a', 100, 100), assignment('b', 104, 110),
    assignment('c', 49, 50), assignment('d', 151.6, 200)
  ]);
  near(result.current, 10 + 25 * 104 / 110 + 40 * 49 / 50 + 25 * 151.6 / 200);
});

test('100% needed is feasible and a target exactly at the minimum is secured', () => {
  const full = calc([category('all', 100)], [assignment('all', '', 100)], { target: 100 });
  near(full.required, 100);
  assert.equal(full.neededStatus, 'feasible');
  const secured = calc([category('all', 100)], [
    assignment('all', 80, 80, 'done'), assignment('all', '', 20, 'pending')
  ]);
  near(secured.required, 0);
  assert.equal(secured.neededStatus, 'secured');
});
