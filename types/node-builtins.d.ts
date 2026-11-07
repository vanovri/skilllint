// Ambient declarations for the minimal Node.js standard library subset used by skilllint.
// Keeps `tsc --noEmit` 100% standalone while preserving zero runtime/npm dependencies.

declare module "node:fs" {
  export interface Stats {
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }

  export interface Dirent {
    readonly name: string;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }

  export function existsSync(path: string): boolean;
  export function statSync(path: string): Stats;
  export function lstatSync(path: string): Stats;
  export function realpathSync(path: string): string;
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function readdirSync(path: string): string[];
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string, encoding?: "utf8"): void;
  export function mkdtempSync(prefix: string): string;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function symlinkSync(target: string, path: string, type?: "dir" | "file" | "junction"): void;
}

declare module "node:path" {
  export const sep: string;
  export function basename(path: string, suffix?: string): string;
  export function dirname(path: string): string;
  export function isAbsolute(path: string): boolean;
  export function join(...paths: string[]): string;
  export function relative(from: string, to: string): string;
  export function resolve(...paths: string[]): string;
}

declare module "node:os" {
  export function tmpdir(): string;
}

declare module "node:url" {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}

interface WritableLike {
  isTTY?: boolean;
  write(chunk: string): boolean | void;
}

interface ProcessEnv {
  [key: string]: string | undefined;
}

interface NodeProcess {
  argv: string[];
  exitCode?: number;
  readonly platform: string;
  env: ProcessEnv;
  stdout: WritableLike;
  stderr: WritableLike;
  cwd(): string;
  exit(code?: number): never;
}

declare var process: NodeProcess;

interface BufferConstructor {
  byteLength(string: string, encoding?: "utf8"): number;
}

declare var Buffer: BufferConstructor;
