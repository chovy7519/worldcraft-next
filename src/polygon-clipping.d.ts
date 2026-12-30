/**
 * Module augmentation for polygon-clipping@0.15.7 ESM default export compatibility
 * across TypeScript (`tsc --noEmit`), Vitest, and Vite/Rollup builds.
 */
declare module 'polygon-clipping' {
  const api: {
    union: (...args: unknown[]) => unknown;
    intersection: (...args: unknown[]) => unknown;
    difference: (...args: unknown[]) => unknown;
    xor: (...args: unknown[]) => unknown;
  };
  export default api;
}
export {};
