/** Deterministic differential inputs for the Zod 4 schemas emitted by Typert. */
const limit = 96

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value)
}

// Combine branch witnesses recursively. Extra fields distinguish branches that
// both accept an object but strip different keys from the result.
function combine(left, right) {
  if (!record(left) || !record(right)) return right
  return Object.fromEntries(Object.entries({ ...left, ...right }).map(([key, value]) =>
    [key, Object.hasOwn(left, key) ? combine(left[key], value) : value]))
}

function objectCases(shape, visit) {
  const fields = Object.entries(shape).map(([key, field]) => [key, visit(field)])
  const full = Object.fromEntries(fields.map(([key, values]) => [key, values[0]]))
  const minimal = Object.fromEntries(fields.filter(([, values]) => !values.includes(undefined)).map(([k, v]) => [k, v[0]]))
  const cases = [full, minimal, { ...full, __typertExtra: 1 }]
  // Vary one field at a time, rotating through fields before deeper variants.
  for (let i = 1; i < limit && cases.length < limit; i++) {
    let added = false
    for (const [key, values] of fields) {
      if (values.length <= i) continue
      cases.push({ ...full, [key]: values[i] })
      added = true
      if (cases.length >= limit) break
    }
    if (!added) break
  }
  for (const [key] of fields) {
    if (cases.length >= limit) break
    const missing = { ...full }
    delete missing[key]
    cases.push(missing, { ...full, [key]: null })
  }
  return cases
}

function unionCases(options, visit) {
  const branches = options.map(visit).filter(values => values.length)
  const cases = branches.map(values => values[0])
  const objects = cases.filter(record)
  for (const [i, left] of objects.entries()) {
    for (const right of objects.slice(i + 1)) {
      if (cases.length >= limit) return cases
      cases.push(combine(left, right), combine(right, left))
    }
  }
  for (const variants of branches) {
    if (cases.length >= limit) break
    cases.push(...variants.slice(1, 8))
  }
  return cases
}

function variants(def, visit) {
  switch (def.type) {
    case 'readonly': return visit(def.innerType)
    case 'nonoptional': return visit(def.innerType).filter(value => value !== undefined)
    case 'optional': return [...visit(def.innerType), undefined]
    case 'nullable': return [...visit(def.innerType), null]
    case 'lazy': return visit(def.getter())
    case 'object': return objectCases(def.shape, visit)
    case 'union': return unionCases(def.options, visit)
    case 'intersection': {
      const left = visit(def.left)
      const right = visit(def.right)
      return [...left.map(value => combine(value, right[0])), ...right.map(value => combine(left[0], value))]
    }
    case 'array': return [[], ...visit(def.element).map(item => [item]), [null]]
    case 'tuple': {
      const items = def.items.map(visit)
      const full = items.map(values => values[0])
      const cases = [full, full.slice(1), [...full, null]]
      for (const [i, values] of items.entries()) {
        for (const item of values.slice(1)) {
          if (cases.length >= limit) return cases
          cases.push(full.with(i, item))
        }
      }
      return cases
    }
    case 'record': return [{}, ...visit(def.valueType).map(value => ({ key: value })), { key: null }]
    case 'literal': return def.values
    case 'number': return [1, 0, -1, 0.5, Number.MAX_SAFE_INTEGER, Number.NaN, Infinity]
    case 'string': return ['x', '', '日本語🧪', 'a\nb']
    case 'boolean': return [true, false]
    case 'undefined':
    case 'void': return [undefined]
    case 'null': return [null]
    case 'never': return []
    // The generator uses z.instanceof(Uint8Array) for native byte windows.
    case 'custom': return [new Uint8Array([0, 255]), new Uint8Array(), [0, 255]]
    default: throw new Error(`Unhandled Typert Zod definition: ${def.type}`)
  }
}

/**
 * Generate examples, overlapping union inputs, malformed variants and boundary values.
 * @param schema - An executable validator from a generated artifact.
 * @returns Bounded inputs. Clone each before parsing as readonly schemas can freeze values.
 */
export function casesFor(schema) {
  const active = new Set()
  let remaining = 8192
  function visit(node) {
    if (active.has(node) || active.size >= 48 || remaining-- <= 0) return []
    active.add(node)
    const samples = variants(node.def, visit)
    active.delete(node)
    return samples.slice(0, limit)
  }
  return [...visit(schema), undefined, null, true, false, 0, -1, 1, '', 'x', [], {}, { __typertExtra: 1 }]
}
