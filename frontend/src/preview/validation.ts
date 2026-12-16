import schema from "../../../clients/brand.schema.json";

export interface Problem {
  path: string;
  message: string;
}

interface Schema {
  $ref?: string;
  $defs?: Record<string, Schema>;
  type?: "object" | "array" | "string" | "null" | "boolean" | "integer" | "number";
  const?: unknown;
  enum?: readonly unknown[];
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  required?: readonly string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  propertyNames?: Schema;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  oneOf?: readonly Schema[];
  not?: Schema;
}

const root = schema as Schema;
const patterns = new Map<string, RegExp>();

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}

function matchesType(type: Schema["type"], value: unknown) {
  switch (type) {
    case "object": return isRecord(value);
    case "array": return Array.isArray(value);
    case "null": return value === null;
    case "integer": return Number.isInteger(value);
    case "number": return Number.isFinite(value);
    default: return typeof value === type;
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && b.every((item, i) => sameJson(a[i], item));
  }
  return isRecord(a) && isRecord(b) && Object.keys(a).length === Object.keys(b).length
    && Object.entries(b).every(([key, item]) => Object.hasOwn(a, key) && sameJson(a[key], item));
}

function resolveRef(ref: string): Schema {
  // The bundled schemas use local JSON pointers. Python's checker also verifies the schema keywords in CI.
  let node: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    node = (node as Record<string, unknown>)[part.replaceAll("~1", "/").replaceAll("~0", "~")];
  }
  return node as Schema;
}

function child(path: string, key: string | number) {
  return path === "$" ? String(key) : `${path}.${key}`;
}

function errors(rule: Schema, value: unknown, path: string): Problem[] {
  const out = rule.$ref ? errors(resolveRef(rule.$ref), value, path) : [];
  const report = (message: string, at = path) => out.push({ path: at, message });
  if (rule.type && !matchesType(rule.type, value)) {
    report(`Must be ${rule.type}`);
    return out;
  }
  if (Object.hasOwn(rule, "const") && !sameJson(value, rule.const)) report(`Must be ${JSON.stringify(rule.const)}`);
  if (rule.enum && !rule.enum.some((option) => sameJson(value, option))) {
    report(`Must be one of ${rule.enum.map((item) => JSON.stringify(item)).join(", ")}`);
  }

  if (typeof value === "string") {
    if (/[\uD800-\uDFFF]/u.test(value)) {
      report("Contains a character that is not allowed");
      return out;
    }
    const length = [...value].length;
    if (length < (rule.minLength ?? 0)) report("Is empty or too short");
    if (rule.maxLength !== undefined && length > rule.maxLength) report(`Longer than ${rule.maxLength} characters`);
    if (rule.pattern) {
      if (/[\n\r]/.test(value)) report("Contains a line break");
      let pattern = patterns.get(rule.pattern);
      if (!pattern) {
        pattern = new RegExp(rule.pattern, "u");
        patterns.set(rule.pattern, pattern);
      }
      if (!pattern.test(value)) report("Has a form or a character that is not allowed");
    }
  }
  if (typeof value === "number" && Number.isInteger(value)
      && (value < (rule.minimum ?? -Infinity) || value > (rule.maximum ?? Infinity))) report("Out of range");
  if (rule.not && !errors(rule.not, value, path).length) report("Has a form or a character that is not allowed");

  if (isRecord(value)) {
    for (const key of rule.required ?? []) {
      if (!Object.hasOwn(value, key)) report("Is required", child(path, key));
    }
    for (const [key, item] of Object.entries(value)) {
      const at = child(path, key);
      if (rule.propertyNames && errors(rule.propertyNames, key, at).length) report("Unknown field name", at);
      else if (rule.properties && Object.hasOwn(rule.properties, key)) out.push(...errors(rule.properties[key], item, at));
      else if (rule.additionalProperties === false) report("Unknown field", at);
      else if (typeof rule.additionalProperties === "object") out.push(...errors(rule.additionalProperties, item, at));
    }
  }
  if (Array.isArray(value)) {
    if (value.length < (rule.minItems ?? 0)) report(`Needs at least ${rule.minItems} items`);
    if (rule.maxItems !== undefined && value.length > rule.maxItems) report(`At most ${rule.maxItems} items`);
    const items = rule.items;
    if (items) value.forEach((item, index) => out.push(...errors(items, item, child(path, index))));
  }
  if (rule.oneOf) {
    const results = rule.oneOf.map((option) => errors(option, value, path));
    const passing = results.filter((result) => result.length === 0).length;
    if (passing > 1) report("Matches more than one form");
    if (passing === 0) {
      const typed = isRecord(value) ? rule.oneOf.findIndex((option) =>
        (option.$ref ? resolveRef(option.$ref) : option).properties?.type?.const === value.type) : -1;
      out.push(...(results[typed] ?? results.reduce((best, result) => result.length < best.length ? result : best)));
    }
  }
  return out;
}

export function validateBrand(value: unknown): Problem[] {
  return errors(root, value, "$");
}
