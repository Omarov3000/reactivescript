export interface CompiledModule {
  code: string;
  map: { version: number; sources: string[]; names: string[]; mappings: string; sourcesContent?: string[] };
  css?: string;
}

export interface CompilerDiagnostic {
  file: string;
  line: number;
  range?: { start: { line: number; column: number } };
  code: string;
  rule: string;
  msg: string;
}

/** The current outputs of one entry and emission target. */
export declare class FileSession {
  constructor(entry: string, target?: string, moduleName?: string | null, spa?: boolean);
  readonly entry: string;
  readonly modules: ReadonlyMap<string, CompiledModule>;
  readonly inputs: ReadonlyMap<string, bigint | undefined>;
  readonly error?: string;
  readonly diagnostics?: CompilerDiagnostic[];
  update(file: string, source: string | null): Set<string>;
  refresh(): void;
}
