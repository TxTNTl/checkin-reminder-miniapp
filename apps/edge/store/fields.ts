export type Fields = Record<string, unknown>;

export function object(value: unknown): value is Fields {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}

export function fields(value: unknown, names: readonly string[]): value is Fields {
  return object(value) && Object.keys(value).length === names.length
    && names.every(name => Object.hasOwn(value, name));
}

export function list(value: unknown): value is unknown[] {
  return Array.isArray(value) && Object.keys(value).length === value.length;
}

export function identifier(value: unknown): value is string {
  return typeof value === "string" && !!value && value === value.trim().normalize("NFC");
}

export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Only used on validated, acyclic plain data. Field order is not a change.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  return object(a) && fields(b, Object.keys(a)) && Object.keys(a).every(k => same(a[k], b[k]));
}
