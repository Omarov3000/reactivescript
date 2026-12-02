// Preserve Math's built-in constants and methods without exposing randomness through a reactive alias.
const properties = Object.getOwnPropertyDescriptors(Math);
delete properties.random;
export const pureMath = Object.freeze(Object.defineProperties({}, properties));
