import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateFalloff,
  calculateTopologyForce,
  normalizedDistance,
  topologyForceSamples,
  validateForceConfig,
} from './forceFalloff.js';

const base = {
  model: 'inverse',
  distanceMin: 1,
  distanceMax: 5,
  forceMin: 0,
  forceMax: 100,
  baseMagnitude: 1,
  multiplier: 1,
  linearEnd: 0.2,
  exponentialDecay: 1,
  powerExponent: 2,
  powerScale: 1,
  inverseSquareScale: 9,
  inverseSquareOffset: 2,
  logisticMidpoint: 0.5,
  logisticSteepness: 10,
};

test('each falloff model follows its implemented equation', () => {
  assert.equal(normalizedDistance(3, 1, 5), 0.5);
  assert.equal(calculateFalloff(2, base), 0.5);
  assert.equal(calculateFalloff(3, { ...base, model: 'linear' }), 0.6);
  assert.ok(Math.abs(calculateFalloff(3, { ...base, model: 'exponential' }) - Math.exp(-0.5)) < 1e-12);
  assert.equal(calculateFalloff(3, { ...base, model: 'power' }), 0.25);
  assert.equal(calculateFalloff(1, { ...base, model: 'inverseSquare' }), 1);
  assert.ok(calculateFalloff(3, { ...base, model: 'logistic' }) === 0.5);
});

test('force and distance bounds are independent and clamped', () => {
  assert.equal(calculateTopologyForce(1, { ...base, forceMin: 0.75 }), 0.75 + 0.25);
  assert.equal(calculateTopologyForce(1, { ...base, forceMax: 0.4 }), 0.4);
  assert.equal(calculateTopologyForce(0, base), 1);
  assert.equal(calculateTopologyForce(1000, { ...base, forceMin: 0.1 }), 0.1);
});

test('falloff calculations remain finite for extreme and invalid distances', () => {
  for (const model of ['linear', 'exponential', 'power', 'inverseSquare', 'logistic', 'inverse']) {
    for (const distance of [0, Infinity, NaN, -100, 1e12]) {
      const value = calculateTopologyForce(distance, { ...base, model });
      assert.ok(Number.isFinite(value), `${model} at ${distance}`);
      assert.ok(value >= base.forceMin && value <= base.forceMax);
    }
  }
});

test('invalid force coefficients and ranges report explicit errors', () => {
  assert.match(validateForceConfig({ ...base, distanceMax: 1 }).join(' '), /Maximum distance/);
  assert.match(validateForceConfig({ ...base, forceMin: 2, forceMax: 1 }).join(' '), /Maximum force/);
  assert.match(validateForceConfig({ ...base, baseMagnitude: NaN }).join(' '), /Base magnitude/);
  assert.match(
    validateForceConfig({ ...base, model: 'exponential', exponentialDecay: -1 }).join(' '),
    /exponentialDecay/
  );
  assert.match(
    validateForceConfig({ ...base, model: 'logistic', logisticSteepness: NaN }).join(' '),
    /logisticSteepness/
  );
  assert.throws(() => calculateTopologyForce(2, { ...base, distanceMax: 1 }), RangeError);
  assert.throws(() => calculateTopologyForce(2, { ...base, model: 'eval' }), RangeError);
});

test('curve samples use the actual bounded equation', () => {
  const samples = topologyForceSamples({ ...base, model: 'linear' }, 5);
  assert.equal(samples.length, 5);
  samples.forEach((point, index) =>
    assert.ok(Math.abs(point.force - [1, 0.8, 0.6, 0.4, 0.2][index]) < 1e-12)
  );
});
