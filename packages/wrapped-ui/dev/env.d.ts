// Minimal typing for Vite's import.meta.glob, used by the harness to load real planner output.
interface ImportMeta {
  glob<T = unknown>(pattern: string | string[], options?: { eager?: boolean; import?: string }): Record<string, T>;
}
