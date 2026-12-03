import { $TARGET, markRaw } from "@solidjs/signals";

type Path = (string | number)[];
type Setter = (mutate: (draft: any) => unknown) => void;

const isRecord = (value: any): value is Record<string, unknown> => {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

export function isStructuredStoreValue(value: unknown): value is object {
  return Array.isArray(value) || isRecord(value);
}

/** ST-2a: a source owns the root it can replace. Borrowed nested values retain identity. */
export function copySourceRoot(value: unknown): unknown {
  if (!isStructuredStoreValue(value) || $TARGET in value) return value;
  const root = Array.isArray(value) ? new Array(value.length) : Object.create(Object.getPrototypeOf(value));
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (field?.enumerable) Object.defineProperty(root, key, field);
  }
  return root;
}

/** ST-1: retain foreign instances as opaque leaves before Solid ingests a plain store. */
export function preserveStoreValue<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  const seen = new WeakSet<object>();
  const pending: object[] = [value];
  while (pending.length) {
    const node = pending.pop()!;
    if (seen.has(node)) continue;
    seen.add(node);
    if (!isStructuredStoreValue(node)) {
      markRaw(node);
      continue;
    }
    if ($TARGET in node || Object.isFrozen(node)) continue;
    for (const key of Reflect.ownKeys(node)) {
      const field = Object.getOwnPropertyDescriptor(node, key);
      const child: unknown = field?.value;
      if (field?.enumerable && child && typeof child === "object") pending.push(child);
    }
  }
  return value;
}

/** ST-2a and ST-4a: a same-key row write edits the existing record. */
export const pathWrite = (setStore: Setter, key?: string) => (keys: Path, value: unknown) =>
  setStore(draft => {
    let parent = draft;
    for (let i = 0; i < keys.length - 1; i++) parent = parent[keys[i]];
    const slot = keys[keys.length - 1];
    preserveStoreValue(value);
    if (key !== undefined && Array.isArray(parent) && /^(0|[1-9]\d*)$/.test(String(slot))) {
      const current = parent[Number(slot)];
      if (isRecord(current) && isRecord(value) && current[key] !== undefined && Object.is(current[key], value[key])) {
        assignDraft(current, value);
        return;
      }
    }
    parent[slot] = value;
  });

/** Copy a value into its draft, including removal of absent fields. */
export function assignDraft(draft: any, value: unknown) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(draft) && Array.isArray(value)) {
    draft.length = value.length;
    value.forEach((item, i) => { draft[i] = item; });
    return;
  }
  for (const key of Object.keys(draft)) if (!(key in value)) delete draft[key];
  Object.assign(draft, value);
}
