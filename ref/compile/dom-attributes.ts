/** ARIA attributes represent a boolean as an explicit token, including false. */
export function aria(value: unknown): unknown {
  return typeof value === "boolean" ? String(value) : value;
}
