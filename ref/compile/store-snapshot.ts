import { $TARGET, actionDepth, snapshot as solidSnapshot } from "@solidjs/signals";

function isStore(value: unknown): value is object {
  return value !== null && typeof value === "object" && $TARGET in value;
}

/** A held action can see less than Solid's snapshot of the same store. */
export function readSnapshot(value: unknown): unknown {
  // Plain context records and opaque library handles belong to their caller.
  if (!isStore(value)) return value;
  const snapshot = solidSnapshot(value);
  return actionDepth ? visible(value, snapshot, new WeakMap()) : snapshot;
}

function visible(value: unknown, snapshot: unknown, seen: WeakMap<object, object>): unknown {
  if (Object.is(value, snapshot) || !isStore(value)) return value;
  const array = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (!array && proto !== Object.prototype && proto !== null) return value;
  const visited = seen.get(value);
  if (visited) return visited;

  const copy = array ? Array(value.length) : Object.create(proto);
  seen.set(value, copy);
  const keys = enumerableKeys(value);
  const basis = snapshot !== null && typeof snapshot === "object" ? snapshot as Record<PropertyKey, unknown> : undefined;
  let same = basis !== undefined && Array.isArray(basis) === array &&
    (!array || basis.length === value.length) && enumerableKeys(basis).length === keys.length;
  for (const key of keys) {
    // Read through the proxy to select the same frame the action is seeing.
    // Share Solid's underlying plain snapshot wherever the frames agree.
    const current = visible((value as Record<PropertyKey, unknown>)[key], basis?.[key], seen);
    Object.defineProperty(copy, key, { value: current, enumerable: true, writable: true, configurable: true });
    same &&= Object.hasOwn(basis!, key) && Object.is(basis![key], current);
  }
  const result = same ? basis! : copy;
  seen.set(value, result);
  return result;
}

const enumerableKeys = (value: object) =>
  Reflect.ownKeys(value).filter(key => Object.prototype.propertyIsEnumerable.call(value, key));
