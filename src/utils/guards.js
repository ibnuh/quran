// Small type guards for untrusted input (backup files, saved preferences).
// The `as*` helpers return the value when it has the right type, else undefined.

export const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
export const isFiniteNumber = v => typeof v === 'number' && Number.isFinite(v)

export function inRange(min, max) {
  return v => (isFiniteNumber(v) && v >= min && v <= max ? v : undefined)
}

export const asString = max => v => (typeof v === 'string' && v.length <= max ? v : undefined)
export const asBoolean = v => (typeof v === 'boolean' ? v : undefined)
export const asInteger = v => (Number.isInteger(v) ? v : undefined)
