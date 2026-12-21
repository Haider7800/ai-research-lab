import { cloneJson, formatUnknown, isPlainObject } from './json.ts'
import { closestEnum } from './similarity.ts'
import type { JsonValue, RepairAction, ToolSchema } from './types.ts'

export interface Stage4Result {
  value: JsonValue
  actions: RepairAction[]
}

function action(code: string, message: string, path?: string, before?: string, after?: string): RepairAction {
  return { stage: 4, code, message, path, before, after }
}

export function repairSemantics(input: JsonValue, schema: ToolSchema, alreadyRepaired: boolean): Stage4Result {
  const actions: RepairAction[] = []
  if (!isPlainObject(input)) return { value: input, actions }

  const next = cloneJson(input) as Record<string, JsonValue>

  for (const [key, prop] of Object.entries(schema.properties)) {
    const path = key
    const current = next[key]

    if (current === undefined || current === null) {
      if (prop.default !== undefined && !prop.identifier && !prop.required && alreadyRepaired) {
        next[key] = cloneJson(prop.default)
        actions.push(
          action('fill_default', `Filled safe default for optional field "${key}"`, path, '∅', formatUnknown(prop.default)),
        )
      }
      continue
    }

    if (prop.enum && typeof current === 'string') {
      if (!prop.enum.includes(current)) {
        const match = closestEnum(current, prop.enum)
        if (match) {
          next[key] = match.value
          actions.push(
            action(
              'repair_enum',
              `Mapped hallucinated enum ${path}="${current}" → "${match.value}" (${match.reason})`,
              path,
              current,
              match.value,
            ),
          )
        }
      }
    }

    if (prop.type === 'number' && typeof next[key] === 'number') {
      let num = next[key] as number
      const original = num
      if (prop.minimum !== undefined && num < prop.minimum) num = prop.minimum
      if (prop.maximum !== undefined && num > prop.maximum) num = prop.maximum
      if (num !== original) {
        next[key] = num
        actions.push(
          action(
            'clamp_range',
            `Clamped ${path} from ${original} into [${prop.minimum ?? '-∞'}, ${prop.maximum ?? '∞'}]`,
            path,
            String(original),
            String(num),
          ),
        )
      }
    }
  }

  return { value: next, actions }
}
