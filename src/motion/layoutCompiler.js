/**
 * Phase 1 layout compiler for the experimental motion engine.
 *
 * A layout configuration says which resolved data values define which
 * coordinates. The compiler turns hard mappings into motion descriptors and
 * hard parent-child edge lengths, combines them geometrically, and returns
 * options for `ConstrainedMotionEngine` plus a report of every decision.
 *
 * Values are read only through registered accessors that return resolved
 * value records; no expression is evaluated and no production resolver is
 * imported. A value that is not resolved leaves its coordinate or edge free
 * and produces a diagnostic. Nothing is defaulted to zero, averaged or dropped.
 */

import { ConstrainedMotionEngine } from './constrainedMotionEngine.js';
import { classifyEdgeGeometry, combineDescriptors } from './constraintGeometry.js';
import { DirectionError, selectSolution, validateDirection } from './solutionSelection.js';

export const LAYOUT_CONFIG_VERSION = 1;

/** Statuses a resolved value record may carry. Only `resolved` is ever mapped. */
export const RESOLVED_VALUE_STATUSES = Object.freeze(['resolved', 'unresolved', 'conflicting', 'ineligible']);

/** How a node with two possible positions is placed: refuse, or take the first or last in (x, y) order. */
export const AMBIGUITY_RULES = Object.freeze(['reject', 'first', 'last']);

/**
 * Edge sets a soft link force may act on. `treeWithoutHardLength` excludes
 * tree edges that compiled to a hard length, where a soft spring could never
 * be satisfied.
 */
export const EDGE_SETS = Object.freeze(['tree', 'treeWithoutHardLength', 'auxiliary']);

const FRAME_COORDINATES = Object.freeze({ cartesian: ['x', 'y'], polar: ['radius', 'angle'] });
const MAPPABLE_COORDINATES = Object.freeze({ cartesian: ['x', 'y'], polar: ['radius'] });
const CONFIG_KEYS = ['version', 'name', 'frames', 'nodeMappings', 'edgeMappings', 'unmapped', 'anchor',
  'ambiguousIntersection', 'preferDirection', 'forces', 'engine'];
const REQUIRED_CONFIG_KEYS = ['version', 'frames', 'nodeMappings', 'edgeMappings', 'unmapped', 'anchor',
  'ambiguousIntersection', 'forces'];
const ACCESSOR_NAME = /^(node|edge)\.[A-Za-z][A-Za-z0-9]*$/;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*$/;

export class LayoutConfigurationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'LayoutConfigurationError';
    this.code = 'INVALID_LAYOUT_CONFIGURATION';
    this.details = Object.freeze({ ...details });
  }
}

function fail(message, details) {
  throw new LayoutConfigurationError(message, details);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function requireObject(value, path) {
  if (!isPlainObject(value)) fail(`${path} must be an object.`);
  return value;
}

function requireKeys(value, path, allowed, required = allowed) {
  requireObject(value, path);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`${path} has the unsupported field "${key}".`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail(`${path} requires the field "${key}".`);
  }
}

function requireFinite(value, path) {
  if (!isFiniteNumber(value)) fail(`${path} must be a finite number; received ${String(value)}.`);
  return value;
}

function requirePositive(value, path) {
  if (!(isFiniteNumber(value) && value > 0)) fail(`${path} must be a finite number greater than zero; received ${String(value)}.`);
  return value;
}

function requireText(value, path) {
  if (typeof value !== 'string' || value.length === 0) fail(`${path} must be a non-empty string.`);
  return value;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Validates a resolved value record and returns a frozen copy.
 *
 * `resolved` records need a finite `value`. Every other status needs
 * `value: null` and a `reason`; `conflicting` records may list their
 * `candidates`, which are kept for inspection and never combined.
 */
export function validateResolvedValue(record, where = 'Resolved value') {
  requireKeys(record, where, ['status', 'value', 'unit', 'provenance', 'reason', 'candidates'], ['status', 'value', 'unit', 'provenance']);
  if (!RESOLVED_VALUE_STATUSES.includes(record.status)) {
    fail(`${where} has the unknown status ${JSON.stringify(record.status)}; expected one of ${RESOLVED_VALUE_STATUSES.join(', ')}.`);
  }
  requireText(record.unit, `${where}.unit`);
  requireObject(record.provenance, `${where}.provenance`);
  if (record.status === 'resolved') {
    requireFinite(record.value, `${where}.value`);
    if (record.reason !== undefined || record.candidates !== undefined) {
      fail(`${where} is resolved and must not carry a reason or candidates.`);
    }
  } else {
    if (record.value !== null) fail(`${where} has status "${record.status}" and must have value null; received ${String(record.value)}.`);
    requireText(record.reason, `${where}.reason`);
    if (record.candidates !== undefined) {
      if (record.status !== 'conflicting') fail(`${where} may list candidates only when its status is "conflicting".`);
      if (!Array.isArray(record.candidates) || !record.candidates.every(isFiniteNumber)) {
        fail(`${where}.candidates must be an array of finite numbers.`);
      }
    }
  }
  return deepFreeze(structuredClone(record));
}

/**
 * A fixed set of named data accessors. Names start with `node.` or `edge.`;
 * each function receives the graph entity and a context object and must
 * return a resolved value record.
 */
export function createAccessorRegistry(definitions) {
  requireObject(definitions, 'Accessor definitions');
  const accessors = new Map();
  for (const [name, accessor] of Object.entries(definitions)) {
    if (!ACCESSOR_NAME.test(name)) fail(`Accessor name ${JSON.stringify(name)} must look like "node.name" or "edge.name".`);
    if (typeof accessor !== 'function') fail(`Accessor "${name}" must be a function.`);
    accessors.set(name, accessor);
  }
  return Object.freeze({
    names: Object.freeze([...accessors.keys()]),
    has: (name) => accessors.has(name),
    target: (name) => name.split('.')[0],
    resolve(name, entity, context) {
      const accessor = accessors.get(name);
      if (!accessor) fail(`No accessor is registered as "${name}".`);
      return validateResolvedValue(accessor(entity, context), `Accessor "${name}" for ${entity.id}`);
    },
  });
}

/**
 * Validates the graph: a single rooted tree over every node, plus optional
 * auxiliary edges that are never made rigid.
 */
export function validateLayoutGraph(graph) {
  requireKeys(graph, 'graph', ['nodes', 'treeEdges', 'auxiliaryEdges'], ['nodes', 'treeEdges']);
  if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) fail('graph.nodes must be a non-empty array.');
  const nodeById = new Map();
  graph.nodes.forEach((node, index) => {
    requireKeys(node, `graph.nodes[${index}]`, ['id', 'radius', 'x', 'y', 'data'], ['id']);
    requireText(node.id, `graph.nodes[${index}].id`);
    if (nodeById.has(node.id)) fail(`Node id "${node.id}" is used more than once.`);
    if (node.radius !== undefined) requirePositive(node.radius, `graph.nodes[${index}].radius`);
    if ((node.x === undefined) !== (node.y === undefined)) fail(`Node "${node.id}" needs both x and y, or neither.`);
    if (node.x !== undefined) {
      requireFinite(node.x, `graph.nodes[${index}].x`);
      requireFinite(node.y, `graph.nodes[${index}].y`);
    }
    nodeById.set(node.id, node);
  });

  const edgeIds = new Set();
  const claimEdgeId = (id, path) => {
    requireText(id, path);
    if (edgeIds.has(id)) fail(`Edge id "${id}" is used more than once.`);
    edgeIds.add(id);
  };
  if (!Array.isArray(graph.treeEdges)) fail('graph.treeEdges must be an array.');
  const parentEdgeOf = new Map();
  graph.treeEdges.forEach((edge, index) => {
    const path = `graph.treeEdges[${index}]`;
    requireKeys(edge, path, ['id', 'parent', 'child', 'data'], ['id', 'parent', 'child']);
    claimEdgeId(edge.id, `${path}.id`);
    for (const end of ['parent', 'child']) {
      if (!nodeById.has(edge[end])) fail(`Tree edge "${edge.id}" refers to an unknown ${end} "${edge[end]}".`);
    }
    if (parentEdgeOf.has(edge.child)) fail(`Node "${edge.child}" has more than one tree parent; the tree must have one parent per node.`);
    parentEdgeOf.set(edge.child, edge);
  });
  const roots = graph.nodes.filter((node) => !parentEdgeOf.has(node.id));
  if (roots.length !== 1) {
    fail(`The tree must have exactly one root; found ${roots.length} (${roots.slice(0, 5).map((node) => node.id).join(', ')}).`);
  }
  for (const node of graph.nodes) {
    const seen = new Set();
    for (let current = node.id; parentEdgeOf.has(current); current = parentEdgeOf.get(current).parent) {
      if (seen.has(current)) fail(`Tree edges form a cycle through "${current}".`);
      seen.add(current);
    }
  }
  const auxiliaryEdges = graph.auxiliaryEdges ?? [];
  if (!Array.isArray(auxiliaryEdges)) fail('graph.auxiliaryEdges must be an array.');
  auxiliaryEdges.forEach((edge, index) => {
    const path = `graph.auxiliaryEdges[${index}]`;
    requireKeys(edge, path, ['id', 'source', 'target', 'data'], ['id', 'source', 'target']);
    claimEdgeId(edge.id, `${path}.id`);
    for (const end of ['source', 'target']) {
      if (!nodeById.has(edge[end])) fail(`Auxiliary edge "${edge.id}" refers to an unknown ${end} "${edge[end]}".`);
    }
  });
  return { nodeById, rootId: roots[0].id, auxiliaryEdges };
}

function validateFrames(frames) {
  requireObject(frames, 'config.frames');
  const validated = {};
  for (const [name, frame] of Object.entries(frames)) {
    const path = `config.frames.${name}`;
    if (!IDENTIFIER.test(name)) fail(`Frame name ${JSON.stringify(name)} must be a simple identifier.`);
    requireObject(frame, path);
    if (frame.type === 'cartesian') {
      requireKeys(frame, path, ['type', 'origin', 'axes']);
      requireKeys(frame.origin, `${path}.origin`, ['x', 'y']);
      requireFinite(frame.origin.x, `${path}.origin.x`);
      requireFinite(frame.origin.y, `${path}.origin.y`);
      requireKeys(frame.axes, `${path}.axes`, ['x', 'y'], []);
      for (const [axisName, axis] of Object.entries(frame.axes)) {
        requireKeys(axis, `${path}.axes.${axisName}`, ['unit', 'pxPerUnit', 'direction']);
        requireText(axis.unit, `${path}.axes.${axisName}.unit`);
        requirePositive(axis.pxPerUnit, `${path}.axes.${axisName}.pxPerUnit`);
        if (axis.direction !== 1 && axis.direction !== -1) fail(`${path}.axes.${axisName}.direction must be 1 or -1.`);
      }
    } else if (frame.type === 'polar') {
      requireKeys(frame, path, ['type', 'center', 'radius'], ['type', 'center']);
      requireKeys(frame.center, `${path}.center`, ['x', 'y']);
      requireFinite(frame.center.x, `${path}.center.x`);
      requireFinite(frame.center.y, `${path}.center.y`);
      if (frame.radius !== undefined) {
        requireKeys(frame.radius, `${path}.radius`, ['unit', 'pxPerUnit']);
        requireText(frame.radius.unit, `${path}.radius.unit`);
        requirePositive(frame.radius.pxPerUnit, `${path}.radius.pxPerUnit`);
      }
    } else {
      fail(`${path}.type must be "cartesian" or "polar"; received ${JSON.stringify(frame.type)}.`);
    }
    validated[name] = frame;
  }
  return validated;
}

function validateConfig(config, graphInfo, registry, forceFactories) {
  requireKeys(config, 'config', CONFIG_KEYS, REQUIRED_CONFIG_KEYS);
  if (config.version !== LAYOUT_CONFIG_VERSION) fail(`config.version must be ${LAYOUT_CONFIG_VERSION}; received ${String(config.version)}.`);
  if (config.name !== undefined) requireText(config.name, 'config.name');
  const frames = validateFrames(config.frames);

  if (!Array.isArray(config.nodeMappings)) fail('config.nodeMappings must be an array.');
  const mappedCoordinates = new Set();
  config.nodeMappings.forEach((mapping, index) => {
    const path = `config.nodeMappings[${index}]`;
    requireKeys(mapping, path, ['frame', 'coordinate', 'accessor', 'mode']);
    if (mapping.mode !== 'hard') fail(`${path}.mode must be "hard"; soft mappings are not part of Phase 1.`);
    const frame = frames[mapping.frame];
    if (!frame) fail(`${path} refers to the unknown frame ${JSON.stringify(mapping.frame)}.`);
    if (!FRAME_COORDINATES[frame.type].includes(mapping.coordinate)) {
      fail(`${path}: a ${frame.type} frame has no coordinate ${JSON.stringify(mapping.coordinate)}.`);
    }
    if (!MAPPABLE_COORDINATES[frame.type].includes(mapping.coordinate)) {
      fail(`${path}: mapping data to the ${frame.type} "${mapping.coordinate}" coordinate is not supported in Phase 1.`);
    }
    if (frame.type === 'cartesian' && !frame.axes[mapping.coordinate]) {
      fail(`${path} maps "${mapping.frame}.${mapping.coordinate}", but that frame defines no "${mapping.coordinate}" axis scale.`);
    }
    if (frame.type === 'polar' && !frame.radius) {
      fail(`${path} maps "${mapping.frame}.radius", but that frame defines no radius scale.`);
    }
    if (!registry.has(mapping.accessor) || registry.target(mapping.accessor) !== 'node') {
      fail(`${path}.accessor ${JSON.stringify(mapping.accessor)} is not a registered node accessor.`);
    }
    const key = `${mapping.frame}.${mapping.coordinate}`;
    if (mappedCoordinates.has(key)) fail(`${path} maps "${key}" a second time.`);
    mappedCoordinates.add(key);
  });

  if (!Array.isArray(config.edgeMappings)) fail('config.edgeMappings must be an array.');
  if (config.edgeMappings.length > 1) fail('config.edgeMappings may contain at most one length mapping in Phase 1.');
  config.edgeMappings.forEach((mapping, index) => {
    const path = `config.edgeMappings[${index}]`;
    requireKeys(mapping, path, ['property', 'accessor', 'unit', 'pxPerUnit', 'mode']);
    if (mapping.property !== 'length') fail(`${path}.property must be "length"; received ${JSON.stringify(mapping.property)}.`);
    if (mapping.mode !== 'hard') fail(`${path}.mode must be "hard"; soft mappings are not part of Phase 1.`);
    requireText(mapping.unit, `${path}.unit`);
    requirePositive(mapping.pxPerUnit, `${path}.pxPerUnit`);
    if (!registry.has(mapping.accessor) || registry.target(mapping.accessor) !== 'edge') {
      fail(`${path}.accessor ${JSON.stringify(mapping.accessor)} is not a registered edge accessor.`);
    }
  });

  if (!Array.isArray(config.unmapped)) fail('config.unmapped must be an array of "frame.coordinate" names.');
  const unmapped = new Set();
  for (const key of config.unmapped) {
    const [frameName, coordinate, extra] = String(key).split('.');
    const frame = frames[frameName];
    if (extra !== undefined || !frame || !FRAME_COORDINATES[frame.type].includes(coordinate)) {
      fail(`config.unmapped entry ${JSON.stringify(key)} is not a coordinate of a declared frame.`);
    }
    if (mappedCoordinates.has(key)) fail(`"${key}" is listed as unmapped but is also mapped.`);
    if (unmapped.has(key)) fail(`"${key}" is listed as unmapped twice.`);
    unmapped.add(key);
  }
  for (const [frameName, frame] of Object.entries(frames)) {
    for (const coordinate of FRAME_COORDINATES[frame.type]) {
      const key = `${frameName}.${coordinate}`;
      if (!mappedCoordinates.has(key) && !unmapped.has(key)) {
        fail(`"${key}" is neither mapped nor listed in config.unmapped; every frame coordinate must be declared.`);
      }
    }
  }

  requireKeys(config.anchor, 'config.anchor', ['node', 'x', 'y']);
  if (config.anchor.node !== graphInfo.rootId) {
    fail(`config.anchor.node must be the tree root "${graphInfo.rootId}"; received ${JSON.stringify(config.anchor.node)}.`);
  }
  requireFinite(config.anchor.x, 'config.anchor.x');
  requireFinite(config.anchor.y, 'config.anchor.y');

  if (!AMBIGUITY_RULES.includes(config.ambiguousIntersection)) {
    fail(`config.ambiguousIntersection must be one of ${AMBIGUITY_RULES.join(', ')}.`);
  }
  if (config.preferDirection !== undefined) {
    try {
      validateDirection(config.preferDirection, 'config.preferDirection');
    } catch (error) {
      if (error instanceof DirectionError) fail(error.message);
      throw error;
    }
  }

  if (!Array.isArray(config.forces)) fail('config.forces must be an array.');
  requireObject(forceFactories, 'forceFactories');
  config.forces.forEach((spec, index) => {
    requireObject(spec, `config.forces[${index}]`);
    if (typeof forceFactories[spec.type] !== 'function') {
      fail(`config.forces[${index}].type ${JSON.stringify(spec.type)} has no registered force factory.`);
    }
    if (spec.edgeSets !== undefined) {
      if (!Array.isArray(spec.edgeSets) || spec.edgeSets.length === 0
        || !spec.edgeSets.every((set) => EDGE_SETS.includes(set))
        || (spec.edgeSets.includes('tree') && spec.edgeSets.includes('treeWithoutHardLength'))) {
        fail(`config.forces[${index}].edgeSets must list some of ${EDGE_SETS.join(', ')}, `
          + 'and not both "tree" and "treeWithoutHardLength".');
      }
    }
  });
  if (config.engine !== undefined) {
    requireObject(config.engine, 'config.engine');
    for (const key of ['nodes', 'edges', 'forces']) {
      if (Object.hasOwn(config.engine, key)) fail(`config.engine must not set "${key}"; the compiler supplies it.`);
    }
  }
  return frames;
}

function mappedDescriptor(frame, coordinate, value) {
  if (frame.type === 'cartesian') {
    const axis = frame.axes[coordinate];
    const position = frame.origin[coordinate] + axis.direction * value * axis.pxPerUnit;
    return coordinate === 'x' ? { type: 'axisX', x: position } : { type: 'axisY', y: position };
  }
  const radius = value * frame.radius.pxPerUnit;
  if (radius < 0) return null;
  if (radius === 0) return { type: 'locked', x: frame.center.x, y: frame.center.y };
  return { type: 'ring', cx: frame.center.x, cy: frame.center.y, radius };
}

function axisUnit(frame, coordinate) {
  return frame.type === 'cartesian' ? frame.axes[coordinate].unit : frame.radius.unit;
}

/**
 * Picks one of two valid positions. 'reject' always rejects. Otherwise a configured
 * `preferDirection` chooses the solution furthest along it; without one, 'first' and 'last' take
 * the first or last in (x, y) order. Returns the position and, when a direction decided, its explanation.
 */
function chooseSolution(rule, solutions, describe, preferDirection) {
  if (rule === 'reject') {
    fail(`${describe} has two valid positions and config.ambiguousIntersection is "reject".`, { solutions });
  }
  if (preferDirection) {
    const choice = selectSolution(solutions, { preferDirection });
    return { chosen: choice.selected, selection: choice.explanation };
  }
  return { chosen: rule === 'first' ? solutions[0] : solutions[solutions.length - 1], selection: null };
}

/**
 * Compiles a configuration into engine options and a report.
 *
 * @param {object} args
 * @param {object} args.config layout configuration document
 * @param {object} args.graph { nodes, treeEdges, auxiliaryEdges? }
 * @param {object} args.accessors registry from `createAccessorRegistry`
 * @param {object} args.forceFactories map of force type to (spec, { links }) => force
 */
export function compileLayout({ config, graph, accessors, forceFactories }) {
  const graphInfo = validateLayoutGraph(graph);
  const frames = validateConfig(config, graphInfo, accessors, forceFactories);
  const preferDirection = config.preferDirection === undefined ? null : validateDirection(config.preferDirection);
  const context = Object.freeze({ graph });
  const diagnostics = [];
  const diagnose = (severity, code, entity, message, extra = {}) => {
    diagnostics.push({ severity, code, entity, message, ...extra });
  };

  const nodeReports = {};
  for (const node of graph.nodes) nodeReports[node.id] = { sources: [], combinations: [], descriptor: null };

  for (const mapping of config.nodeMappings) {
    const frame = frames[mapping.frame];
    const key = `${mapping.frame}.${mapping.coordinate}`;
    for (const node of graph.nodes) {
      const record = accessors.resolve(mapping.accessor, node, context);
      const entity = { kind: 'node', id: node.id };
      if (record.status !== 'resolved') {
        diagnose('warning', 'UNRESOLVED_VALUE', entity,
          `"${key}" is left free for node "${node.id}": ${record.status} (${record.reason}).`, { mapping: key, record });
        continue;
      }
      if (record.unit !== axisUnit(frame, mapping.coordinate)) {
        diagnose('warning', 'UNIT_MISMATCH', entity,
          `"${key}" is left free for node "${node.id}": the value is in ${record.unit}, the axis in ${axisUnit(frame, mapping.coordinate)}.`,
          { mapping: key, record });
        continue;
      }
      const descriptor = mappedDescriptor(frame, mapping.coordinate, record.value);
      if (descriptor === null) {
        diagnose('warning', 'NEGATIVE_RADIUS', entity,
          `"${key}" is left free for node "${node.id}": the value ${record.value} ${record.unit} maps to a negative radius.`,
          { mapping: key, record });
        continue;
      }
      nodeReports[node.id].sources.push({ origin: 'mapping', mapping: key, record, descriptor });
    }
  }
  const { anchor } = config;
  nodeReports[anchor.node].sources.push({
    origin: 'anchor', mapping: 'anchor', descriptor: { type: 'locked', x: anchor.x, y: anchor.y },
  });

  const initialPositions = new Map();
  for (const node of graph.nodes) {
    const report = nodeReports[node.id];
    let current = null;
    let currentLabel = null;
    for (const source of report.sources) {
      if (current === null) {
        current = source.descriptor;
        currentLabel = source.mapping;
        continue;
      }
      const result = combineDescriptors(current, source.descriptor);
      const label = `${currentLabel} + ${source.mapping}`;
      report.combinations.push({ sources: label, status: result.status });
      const entity = { kind: 'node', id: node.id };
      if (result.status === 'inconsistent') {
        fail(`Node "${node.id}": ${label} cannot all hold. ${result.reason}`, { nodeId: node.id, sources: label });
      }
      if (result.status === 'ambiguous') {
        const { chosen, selection } = chooseSolution(config.ambiguousIntersection, result.solutions, `Node "${node.id}" (${label})`, preferDirection);
        diagnose('info', 'AMBIGUOUS_INTERSECTION', entity,
          `Node "${node.id}": ${label} meet at two points; ${selection ? 'the preferred direction' : `"${config.ambiguousIntersection}"`} selected (${chosen.x}, ${chosen.y}).`,
          { solutions: result.solutions, chosen, rule: config.ambiguousIntersection, ...(selection ? { selection } : {}) });
        current = { type: 'locked', x: chosen.x, y: chosen.y };
      } else {
        if (result.status === 'redundant') {
          diagnose('info', 'REDUNDANT_CONSTRAINT', entity, `Node "${node.id}": ${label} is redundant and accepted.`);
        }
        if (result.tangent) {
          diagnose('warning', 'TANGENT_INTERSECTION', entity, `Node "${node.id}": ${label} touch at a single tangent point.`);
        }
        current = result.descriptor;
      }
      currentLabel = label;
    }
    report.descriptor = Object.freeze({ ...(current ?? { type: 'free' }) });
  }

  const lengthMapping = config.edgeMappings[0] ?? null;
  const hardEdges = [];
  const edgeReports = {};
  for (const edge of graph.treeEdges) {
    const edgeReport = { parent: edge.parent, child: edge.child, hard: false, length: null, record: null };
    edgeReports[edge.id] = edgeReport;
    if (!lengthMapping) continue;
    const entity = { kind: 'edge', id: edge.id };
    const record = accessors.resolve(lengthMapping.accessor, edge, context);
    edgeReport.record = record;
    if (record.status !== 'resolved') {
      diagnose('warning', 'UNRESOLVED_VALUE', entity,
        `The length of edge "${edge.id}" is left free: ${record.status} (${record.reason}).`, { mapping: 'edge.length', record });
      continue;
    }
    if (record.unit !== lengthMapping.unit) {
      diagnose('warning', 'UNIT_MISMATCH', entity,
        `The length of edge "${edge.id}" is left free: the value is in ${record.unit}, the mapping in ${lengthMapping.unit}.`,
        { mapping: 'edge.length', record });
      continue;
    }
    const length = record.value * lengthMapping.pxPerUnit;
    if (!(length > 0)) {
      diagnose('warning', 'NON_POSITIVE_LENGTH', entity,
        `The length of edge "${edge.id}" is left free: ${record.value} ${record.unit} gives no positive length.`,
        { mapping: 'edge.length', record });
      continue;
    }
    edgeReport.hard = true;
    edgeReport.length = length;
    hardEdges.push({ id: edge.id, parent: edge.parent, child: edge.child, length });
  }

  for (const edge of hardEdges) {
    const parent = nodeReports[edge.parent].descriptor;
    const child = nodeReports[edge.child].descriptor;
    const entity = { kind: 'edge', id: edge.id };
    if (child.type === 'locked' && parent.type !== 'locked') {
      fail(`Edge "${edge.id}": node "${edge.child}" is locked but its parent "${edge.parent}" can move; `
        + 'Phase 1 only propagates edge constraints from parent to child.', { edgeId: edge.id });
    }
    if (parent.type !== 'locked') {
      if (child.type !== 'free') {
        diagnose('warning', 'RUNTIME_EDGE_INTERSECTION', entity,
          `Edge "${edge.id}": the ${child.type} child is placed where it meets its moving parent's circle; `
          + 'the intersection may disappear and is checked on every tick.');
      }
      continue;
    }
    const result = classifyEdgeGeometry(child, parent.x, parent.y, edge.length);
    if (result.classification === 'inconsistent') {
      fail(`Edge "${edge.id}": node "${edge.child}" has no position on its ${child.type} constraint at length ${edge.length} `
        + `from its locked parent "${edge.parent}".`, { edgeId: edge.id });
    }
    if (result.classification === 'redundant') {
      diagnose('info', 'REDUNDANT_CONSTRAINT', entity, `Edge "${edge.id}" is already satisfied by node "${edge.child}" and is accepted.`);
    }
    if (result.classification === 'unique') {
      diagnose('warning', 'TANGENT_INTERSECTION', entity, `Edge "${edge.id}": node "${edge.child}" has a single tangent position.`);
    }
    if (result.classification === 'ambiguous') {
      const { chosen, selection } = chooseSolution(config.ambiguousIntersection, result.solutions, `Edge "${edge.id}"`, preferDirection);
      initialPositions.set(edge.child, chosen);
      diagnose('info', 'AMBIGUOUS_INTERSECTION', entity,
        `Edge "${edge.id}": node "${edge.child}" has two positions; ${selection ? 'the preferred direction' : `"${config.ambiguousIntersection}"`} selected (${chosen.x}, ${chosen.y}).`,
        { solutions: result.solutions, chosen, rule: config.ambiguousIntersection, ...(selection ? { selection } : {}) });
    }
  }

  const hardEdgeIds = new Set(hardEdges.map((edge) => edge.id));
  const treeLinks = graph.treeEdges.map((edge) => ({ id: edge.id, source: edge.parent, target: edge.child }));
  const linkSets = {
    tree: treeLinks,
    treeWithoutHardLength: treeLinks.filter((link) => !hardEdgeIds.has(link.id)),
    auxiliary: graphInfo.auxiliaryEdges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
  };
  const forces = config.forces.map((spec) => {
    const links = spec.edgeSets ? spec.edgeSets.flatMap((set) => linkSets[set]).map((link) => ({ ...link })) : undefined;
    return { name: spec.name ?? spec.type, force: forceFactories[spec.type](spec, { links }) };
  });

  const nodes = graph.nodes.map((node) => {
    const engineNode = { id: node.id, constraint: nodeReports[node.id].descriptor };
    const initial = initialPositions.get(node.id) ?? (node.x !== undefined ? { x: node.x, y: node.y } : null);
    if (initial) {
      engineNode.x = initial.x;
      engineNode.y = initial.y;
    }
    if (node.radius !== undefined) engineNode.radius = node.radius;
    return engineNode;
  });

  const diagnosticCounts = {};
  for (const diagnostic of diagnostics) diagnosticCounts[diagnostic.code] = (diagnosticCounts[diagnostic.code] ?? 0) + 1;
  const mappedNodeCounts = {};
  for (const report of Object.values(nodeReports)) {
    for (const source of report.sources) {
      if (source.origin === 'mapping') mappedNodeCounts[source.mapping] = (mappedNodeCounts[source.mapping] ?? 0) + 1;
    }
  }
  const report = deepFreeze({
    configName: config.name ?? null,
    rootId: graphInfo.rootId,
    diagnostics,
    nodes: nodeReports,
    edges: edgeReports,
    summary: {
      nodeCount: graph.nodes.length,
      treeEdgeCount: graph.treeEdges.length,
      auxiliaryEdgeCount: graphInfo.auxiliaryEdges.length,
      hardEdgeCount: hardEdges.length,
      mappedNodeCounts,
      diagnosticCounts,
    },
  });
  return { engineOptions: { ...(config.engine ?? {}), nodes, edges: hardEdges, forces }, report };
}

/** Compiles a configuration and constructs its engine. */
export function createLayout(args) {
  const { engineOptions, report } = compileLayout(args);
  return { engine: new ConstrainedMotionEngine(engineOptions), report };
}
