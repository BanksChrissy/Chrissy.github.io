(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GradeMath = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPSILON = 1e-9;
  const WEIGHT_TOLERANCE = 1e-6;
  const isBlank = value => value === null || value === undefined ||
    (typeof value === 'string' && value.trim() === '');

  function number(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || isBlank(value)) return null;
    const text = value.trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function calculate(input) {
    const state = input && typeof input === 'object' ? input : {};
    const errors = [];
    const error = (field, id, message) => errors.push({ field, id, message });
    const categoryRows = Array.isArray(state.categories) ? state.categories : [];
    const assignmentRows = Array.isArray(state.assignments) ? state.assignments : [];
    const categories = [];
    const categoryMap = new Map();
    let weightsAreNumbers = true;
    let weightTotal = 0;

    if (!categoryRows.length) error('categories', null, 'Add at least one category.');

    categoryRows.forEach((row, index) => {
      const category = row && typeof row === 'object' ? row : {};
      const id = typeof category.id === 'string' ? category.id : '';
      const name = typeof category.name === 'string' && category.name.trim()
        ? category.name.trim() : `Category ${index + 1}`;
      const weight = number(category.weight);
      if (!id.trim() || categoryMap.has(id)) {
        error('categoryId', id || null, `${name} needs a unique category ID.`);
      }
      if (weight === null || weight < 0) {
        weightsAreNumbers = false;
        error('categoryWeight', id || null, `Enter a weight of zero or more for ${name}.`);
      } else {
        weightTotal += weight;
      }
      const stats = {
        id, name, weight, earned: 0, gradedPossible: 0, pendingPossible: 0,
        totalPossible: 0, gradedCount: 0, pendingCount: 0,
        current: null, currentContribution: null, finalBase: null, remainingWeight: null
      };
      categories.push(stats);
      if (id.trim() && !categoryMap.has(id)) categoryMap.set(id, stats);
    });

    const validWeights = categoryRows.length > 0 && weightsAreNumbers &&
      Number.isFinite(weightTotal) && Math.abs(weightTotal - 100) <= WEIGHT_TOLERANCE;
    if (categoryRows.length && weightsAreNumbers && !validWeights) {
      error('weights', null, 'Category weights must add up to 100%.');
    }

    const totals = {
      earned: 0, gradedPossible: 0, pendingPossible: 0, totalPossible: 0,
      gradedCount: 0, pendingCount: 0, ignoredCount: 0
    };

    assignmentRows.forEach((row, index) => {
      const assignment = row && typeof row === 'object' ? row : {};
      const id = typeof assignment.id === 'string' ? assignment.id : null;
      const name = typeof assignment.name === 'string' && assignment.name.trim()
        ? assignment.name.trim() : `Assignment ${index + 1}`;
      const category = categoryMap.get(assignment.categoryId);
      if (!category) {
        error('assignmentCategory', id, `Choose a category for ${name}.`);
        return;
      }
      if (isBlank(assignment.earned) && isBlank(assignment.possible)) {
        totals.ignoredCount += 1;
        return;
      }
      const possible = number(assignment.possible);
      const pending = isBlank(assignment.earned);
      const earned = pending ? 0 : number(assignment.earned);
      let invalid = false;
      if (possible === null || possible <= 0) {
        error('possible', id, `Enter possible points greater than zero for ${name}.`);
        invalid = true;
      }
      if (!pending && (earned === null || earned < 0)) {
        error('earned', id, `Enter earned points of zero or more for ${name}.`);
        invalid = true;
      }
      if (invalid) return;

      category.totalPossible += possible;
      totals.totalPossible += possible;
      if (pending) {
        category.pendingPossible += possible;
        category.pendingCount += 1;
        totals.pendingPossible += possible;
        totals.pendingCount += 1;
      } else {
        category.earned += earned;
        category.gradedPossible += possible;
        category.gradedCount += 1;
        totals.earned += earned;
        totals.gradedPossible += possible;
        totals.gradedCount += 1;
      }
    });

    // Guard against overflow even when every individual input is finite.
    if (Object.values(totals).some(value => !Number.isFinite(value))) {
      error('points', null, 'The entered point totals are too large to calculate.');
    }

    let currentWeight = 0;
    let currentNumerator = 0;
    let base = 0;
    let remainingWeight = 0;
    const missingCategories = [];
    categories.forEach(category => {
      const { weight, earned, gradedPossible, pendingPossible, totalPossible } = category;
      if (gradedPossible > 0) category.current = earned / gradedPossible * 100;
      if (weight !== null && weight >= 0) {
        if (gradedPossible > 0) {
          category.currentContribution = weight * earned / gradedPossible;
          currentNumerator += category.currentContribution;
          currentWeight += weight;
        }
        if (totalPossible > 0) {
          category.finalBase = weight * earned / totalPossible;
          category.remainingWeight = weight * pendingPossible / totalPossible;
          base += category.finalBase;
          remainingWeight += category.remainingWeight;
        } else if (weight > 0) {
          missingCategories.push({ id: category.id, name: category.name, weight });
        }
      }
    });

    const target = number(state.target);
    const scenario = number(state.scenario);
    if (target === null || target < 0 || target > 100) {
      error('target', null, 'Enter a passing target between 0% and 100%.');
    }
    if (scenario === null || scenario < 0 || scenario > 100) {
      error('scenario', null, 'Enter a future-score estimate between 0% and 100%.');
    }

    if (![currentWeight, currentNumerator, base, remainingWeight].every(Number.isFinite)) {
      error('points', null, 'The entered scores are too large to calculate.');
    }

    const valid = validWeights && errors.length === 0;
    const forecastReady = valid && missingCategories.length === 0;
    const result = {
      weightTotal, validWeights, errors, categories, totals,
      gradedCount: totals.gradedCount,
      pendingCount: totals.pendingCount,
      current: valid && currentWeight > 0 ? currentNumerator / currentWeight * 100 : null,
      currentWeight,
      missingCategories,
      base: forecastReady ? base : null,
      remainingWeight: forecastReady ? remainingWeight : null,
      projected: forecastReady ? base + remainingWeight * scenario / 100 : null,
      minPossible: forecastReady ? base : null,
      maxPossible: forecastReady ? base + remainingWeight : null,
      required: null,
      rawRequired: null,
      neededStatus: valid ? 'incomplete' : 'invalid',
      target,
      scenario
    };

    if (forecastReady) {
      if (remainingWeight <= EPSILON) {
        result.neededStatus = 'complete';
      } else {
        result.rawRequired = (target - base) / remainingWeight * 100;
        result.required = Math.max(0, result.rawRequired);
        result.neededStatus = result.rawRequired <= EPSILON ? 'secured'
          : result.rawRequired > 100 + EPSILON ? 'impossible' : 'feasible';
      }
    }
    return result;
  }

  return Object.freeze({ calculate });
});
