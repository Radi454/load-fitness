/* Compile-time build flags. `__DEV__` is replaced with a literal by the bundler:
   true for a local dev build, false for the production build. Anything guarded by
   `if (__DEV__)` is removed from the production bundle. */
declare const __DEV__: boolean;

/* The hero photo's hashed URL, injected by scripts/build.mjs. It is a file the
   page fetches, not an import, so nothing inlines it into the bundle. */

declare module '*.png' {
    const src: string;
    export default src;
}
declare module '*.webp' {
    const src: string;
    export default src;
}
declare module '*.ttf' {
    const src: string;
    export default src;
}
