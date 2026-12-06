export const FORCE_FALLOFF_MODELS = Object.freeze({
  inverse: {
    label: 'Inverse distance (existing)',
    equation: 'f(D) = 1 / max(D, d_min)',
  },
  linear: {
    label: 'Linear',
    equation: 'f(t) = 1 - (1 - end) * t',
  },
  exponential: {
    label: 'Exponential',
    equation: 'f(t) = exp(-k * t)',
  },
  power: {
    label: 'Power law',
    equation: 'f(t) = scale * (max(1 - t, 0))^p',
  },
  inverseSquare: {
    label: 'Inverse square',
    equation: 'f(D) = scale / (D + offset)^2',
  },
  logistic: {
    label: 'Logistic',
    equation: 'f(t) = 1 / (1 + exp(k * (t - midpoint)))',
  },
});

export function validateForceConfig(config = {}) {
  const errors = [];
  const dMin = Number(config.distanceMin);
  const dMax = Number(config.distanceMax);
  const fMin = Number(config.forceMin);
  const fMax = Number(config.forceMax);
  if (!Number.isFinite(dMin) || !Number.isFinite(dMax) || dMin <= 0) {
    errors.push('Minimum distance must be a finite value greater than zero.');
  } else if (dMax <= dMin) {
    errors.push('Maximum distance must be greater than minimum distance.');
  }
  if (!Number.isFinite(fMin) || !Number.isFinite(fMax) || fMin < 0) {
    errors.push('Minimum force must be a finite non-negative value.');
  } else if (fMax < fMin) {
    errors.push('Maximum force must be greater than or equal to minimum force.');
  }
  if (!FORCE_FALLOFF_MODELS[config.model]) {
    errors.push(`Unknown falloff model "${config.model}".`);
  }
  if (!Number.isFinite(Number(config.baseMagnitude)) || Number(config.baseMagnitude) < 0) {
    errors.push('Base magnitude must be a finite non-negative value.');
  }
  if (!Number.isFinite(Number(config.multiplier)) || Number(config.multiplier) < 0) {
    errors.push('Force multiplier must be a finite non-negative value.');
  }
  const modelChecks = {
    linear: [['linearEnd', 0, 1]],
    exponential: [['exponentialDecay', 0, 50]],
    power: [['powerExponent', 0.05, 20], ['powerScale', 0, 1000]],
    inverseSquare: [['inverseSquareScale', 0, 10000], ['inverseSquareOffset', 0, 1000]],
    logistic: [['logisticMidpoint', 0, 1], ['logisticSteepness', 0.01, 100]],
  };
  for (const [key, min, max] of modelChecks[config.model] || []) {
    const value = Number(config[key]);
    if (!Number.isFinite(value) || value < min || value > max) {
      errors.push(`${key} must be a finite value between ${min} and ${max}.`);
    }
  }
  return errors;
}

export function normalizedDistance(distance, distanceMin, distanceMax) {
  const finiteDistance = Number.isFinite(distance) ? distance : distanceMin;
  const finiteMin = Number.isFinite(distanceMin) ? Math.max(distanceMin, Number.EPSILON) : 1;
  const finiteMax = Number.isFinite(distanceMax) ? distanceMax : finiteMin + 1;
  const span = finiteMax - finiteMin;
  if (!(span > 0)) return 0;
  return Math.max(0, Math.min(1, (finiteDistance - finiteMin) / span));
}

export function calculateFalloff(distance, config = {}) {
  const dMin = Number(config.distanceMin ?? 1);
  const dMax = Number(config.distanceMax ?? 256);
  const d = Number.isFinite(distance) ? Math.max(distance, dMin) : dMin;
  const t = normalizedDistance(d, dMin, dMax);
  switch (config.model || 'inverse') {
    case 'linear': {
      const end = Math.max(0, Math.min(1, Number(config.linearEnd ?? 0)));
      return 1 - (1 - end) * t;
    }
    case 'exponential':
      return Math.exp(-Math.max(0, Number(config.exponentialDecay ?? 1)) * t);
    case 'power':
      return Math.max(0, Number(config.powerScale ?? 1))
        * Math.max(0, 1 - t) ** Math.max(0.05, Number(config.powerExponent ?? 1));
    case 'inverseSquare':
      return Math.max(0, Number(config.inverseSquareScale ?? 1))
        / Math.max(Number.EPSILON, (d + Math.max(0, Number(config.inverseSquareOffset ?? 0))) ** 2);
    case 'logistic': {
      const k = Math.max(0.01, Number(config.logisticSteepness ?? 10));
      const midpoint = Math.max(0, Math.min(1, Number(config.logisticMidpoint ?? 0.5)));
      const exponent = Math.max(-700, Math.min(700, k * (t - midpoint)));
      return 1 / (1 + Math.exp(exponent));
    }
    case 'inverse':
      return 1 / Math.max(d, dMin);
    default:
      return 0;
  }
}

export function calculateTopologyForce(distance, config = {}) {
  const errors = validateForceConfig(config);
  if (errors.length) throw new RangeError(errors.join(' '));
  const base = Number(config.baseMagnitude);
  const multiplier = Number(config.multiplier);
  const raw = base * multiplier * calculateFalloff(distance, config);
  const bounded = Math.max(Number(config.forceMin), Math.min(Number(config.forceMax), raw));
  return Number.isFinite(bounded) ? bounded : Number(config.forceMax);
}

export function topologyForceSamples(config, sampleCount = 25) {
  const errors = validateForceConfig(config);
  if (errors.length) return [];
  const min = Number(config.distanceMin);
  const max = Number(config.distanceMax);
  return Array.from({ length: sampleCount }, (_, index) => {
    const distance = min + (max - min) * index / Math.max(1, sampleCount - 1);
    return { distance, force: calculateTopologyForce(distance, config) };
  });
}
