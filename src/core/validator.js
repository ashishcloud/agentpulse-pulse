/**
 * validator.js — the enforcement heart. Two jobs:
 *   1. validate(payload, schema)  — is the LLM's structured output shaped correctly? (minimal JSON Schema)
 *   2. validateArchitecture / validateBuildPlan — does the PROPOSAL obey the contract's invariants?
 *
 * The core is dependency-free by design (it must run inside any host on any repo), so we ship a SMALL JSON
 * Schema validator covering exactly the constructs our schemas.js uses: object/array/string/boolean/number,
 * required, enum, additionalProperties:false, nested items/properties. Not a general-purpose validator —
 * deliberately scoped to what Pulse emits, so there's no ajv dependency to drag across hosts.
 *
 * Pure. No I/O.
 */

/**
 * Validate a value against a (subset) JSON Schema. Returns { valid, errors[] }.
 * @param {*} value
 * @param {Object} schema
 * @param {string} [path] - json pointer-ish path for error messages
 */
export function validate(value, schema, path = '$') {
  const errors = [];
  check(value, schema, path, errors);
  return { valid: errors.length === 0, errors };
}

function check(value, schema, path, errors) {
  if (!schema || typeof schema !== 'object') return;

  // enum
  if (schema.enum) {
    if (!schema.enum.includes(value)) {
      errors.push(`${path}: "${value}" is not one of [${schema.enum.join(', ')}]`);
    }
    return;
  }

  const type = schema.type;
  if (type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`${path}: expected object, got ${describe(value)}`);
      return;
    }
    for (const req of schema.required || []) {
      if (!(req in value)) errors.push(`${path}.${req}: required property missing`);
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties || {}));
      for (const k of Object.keys(value)) {
        if (!allowed.has(k)) errors.push(`${path}.${k}: additional property not allowed`);
      }
    }
    for (const [k, sub] of Object.entries(schema.properties || {})) {
      if (k in value) check(value[k], sub, `${path}.${k}`, errors);
    }
    return;
  }

  if (type === 'array') {
    if (!Array.isArray(value)) {
      errors.push(`${path}: expected array, got ${describe(value)}`);
      return;
    }
    if (schema.items) {
      value.forEach((item, i) => check(item, schema.items, `${path}[${i}]`, errors));
    }
    return;
  }

  if (type === 'string') {
    if (typeof value !== 'string') errors.push(`${path}: expected string, got ${describe(value)}`);
    return;
  }
  if (type === 'boolean') {
    if (typeof value !== 'boolean') errors.push(`${path}: expected boolean, got ${describe(value)}`);
    return;
  }
  if (type === 'number' || type === 'integer') {
    if (typeof value !== 'number') errors.push(`${path}: expected number, got ${describe(value)}`);
    return;
  }
}

function describe(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

/**
 * Run the contract's architecture checks over every component. Returns an array of violations
 * (each { component, violatedInvariant, message }). Empty = clean.
 */
export function validateArchitecture(components = [], contract) {
  const violations = [];
  const check = contract?.checks?.architecture;
  if (typeof check !== 'function') return violations;
  for (const c of components) {
    for (const v of check(c) || []) {
      violations.push({ component: c.name, ...v });
    }
  }
  return violations;
}

/**
 * Run the contract's build-item checks over every work item. Returns an array of violations
 * (each { workItem, violatedInvariant, message }). Empty = clean.
 */
export function validateBuildPlan(workItems = [], contract) {
  const violations = [];
  const check = contract?.checks?.buildItem;
  if (typeof check !== 'function') return violations;
  for (const item of workItems) {
    for (const v of check(item) || []) {
      violations.push({ workItem: item.id, ...v });
    }
  }
  return violations;
}
