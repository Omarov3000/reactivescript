type Path = (string | number)[];
type Setter = (mutate: (draft: any) => unknown) => void;

const isRecord = (value: any): value is Record<string, unknown> => {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** ST-2a and ST-4a: a same-key row write edits the existing record. */
export const pathWrite = (setStore: Setter, key?: string) => (keys: Path, value: unknown) =>
  setStore(draft => {
    let parent = draft;
    for (let i = 0; i < keys.length - 1; i++) parent = parent[keys[i]];
    const slot = keys[keys.length - 1];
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
