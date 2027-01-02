/* tslint:disable */
/* eslint-disable */

export function __wbg_reset_state(): void;

/**
 * Whole days in the owner's timezone, both ends included, matched on when each meeting starts. The last 30 days unless told otherwise.
 */
export function insights(db: D1Database, ask: string): Promise<string>;

/**
 * After a panic nothing in here can be trusted, and a request waiting on it would hang. `engine.ts` is told, so it can fail those and start again.
 */
export function start(): void;

/**
 * For the account export: each event type over everything that's kept, under the same rules as the screen. Asked for all of them at once.
 */
export function visit_export(db: D1Database, owner_id: string, now: number): Promise<string>;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly insights: (a: any, b: number, c: number) => any;
    readonly start: () => void;
    readonly visit_export: (a: any, b: number, c: number, d: number) => any;
    readonly __wasm_bindgen_func_elem_284: (a: number, b: number, c: number, d: any) => void;
    readonly __wasm_bindgen_func_elem_619: (a: number, b: number, c: number, d: any) => void;
    readonly __wasm_bindgen_func_elem_621: (a: number, b: number, c: any, d: any) => void;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export4: (a: number) => void;
    readonly __wbindgen_export5: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_export6: (a: number, b: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export7: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
