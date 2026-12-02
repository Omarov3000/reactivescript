import { dynamicComponent, omit } from "solid-js";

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

export function ComponentValue(props: Record<string, unknown> & { $component: Component }) {
  const View = dynamicComponent(() => {
    const component = props.$component;
    return targets.get(component) ?? component;
  });
  return View(omit(props, "$component"));
}

export function missingContext(context: string, component?: string) {
  const error = new Error(`CONTEXT_NOT_FOUND [RG-7b]: ${component ? `<${component}> has` : "There is"} no provision for ${context}`);
  return Object.assign(error, { code: "CONTEXT_NOT_FOUND" });
}
