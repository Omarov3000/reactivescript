import { createComponent, dynamicComponent, omit } from "solid-js";

type Component = (props: Record<string, unknown>) => any;
const targets = new WeakMap<Component, Component>();
const values = new WeakMap<Component, Component>();

export function componentValue(target: Component, name: string): Component {
  const cached = values.get(target);
  if (cached) return cached;
  const value = () => {
    throw new Error(`COMPONENT_AS_VALUE [RG-4a]: apply ${name} in markup`);
  };
  targets.set(value, target);
  values.set(target, value);
  return value;
}

const renderers = new WeakMap<Component, Component>();
const foreignTags = new WeakMap<Component, Component>();

/** A renderer exported to Solid uses the owner in effect when the library calls it. */
export function foreignValue(value: unknown): unknown {
  if (typeof value !== "function") return value;
  const target = targets.get(value as Component);
  if (!target) return value;
  let renderer = renderers.get(target);
  if (!renderer) {
    renderer = props => createComponent(target, props);
    renderers.set(target, renderer);
  }
  return renderer;
}

/** Preserve live props and convert component values only when the library reads them. */
export function foreignProps(props: unknown): unknown {
  if (!props || typeof props !== "object") return props;
  const read = (key: PropertyKey) => foreignValue(Reflect.get(props, key));
  return new Proxy({}, {
    get: (_target, key) => read(key),
    has: (_target, key) => Reflect.has(props, key),
    ownKeys: () => Reflect.ownKeys(props),
    getOwnPropertyDescriptor: (_target, key) => {
      const field = Reflect.getOwnPropertyDescriptor(props, key);
      return field && { configurable: true, enumerable: field.enumerable, get: () => read(key) };
    },
  });
}

function foreignTag(component: Component): Component {
  let tag = foreignTags.get(component);
  if (!tag) {
    tag = props => component(foreignProps(props) as Record<string, unknown>);
    foreignTags.set(component, tag);
  }
  return tag;
}

export function ComponentValue(props: Record<string, unknown> & { $component: Component }) {
  const View = dynamicComponent(() => {
    const component = props.$component;
    // Leave absent or invalid values to Solid's normal dynamic-component behavior.
    return targets.get(component) ?? (typeof component === "function" ? foreignTag(component) : component);
  });
  return View(omit(props, "$component"));
}

export function missingContext(context: string, component?: string) {
  const error = new Error(`CONTEXT_NOT_FOUND [RG-7b]: ${component ? `<${component}> has` : "There is"} no provision for ${context}`);
  return Object.assign(error, { code: "CONTEXT_NOT_FOUND" });
}
