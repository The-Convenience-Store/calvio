// Wrangler hands a .css import to the Worker as text (see [[rules]] in wrangler.toml).
declare module "*.css" {
  const text: string;
  export default text;
}

// Wrangler hands a .wasm import to the Worker as a compiled module; tests load it the same way (tools/wasm-hooks.mjs).
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
