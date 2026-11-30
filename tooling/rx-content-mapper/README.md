# ReactiveScript content mapper

Install this package with a native `@reactivescript/compiler` built from the same
checkout. Add the mapper to your project's `tsconfig.json` and include the `.rx` files.

```json
{
  "compilerOptions": {
    "jsx": "preserve",
    "jsxImportSource": "@solidjs/web",
    "module": "esnext",
    "moduleResolution": "bundler",
    "noEmit": true
  },
  "contentMappers": [
    { "package": "@reactivescript/rx-content-mapper", "extensions": [".rx"] }
  ],
  "include": ["src/**/*.rx"]
}
```

Run `tsrs -p . --runExternalCode` to authorize the mapper executable. The
mapper writes the compiler's projection declarations under the nearest
`node_modules/.reactivescript` so the projection uses the project's Solid types.

In tsrs `7.1.0-beta.tsrs3`, the CLI treats mapper diagnostics as syntactic
errors and skips project-wide semantic checking when it finds one. The
type-aware linter can report both in the same run when it receives the `.rx` paths.
