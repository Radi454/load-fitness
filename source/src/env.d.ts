/* Compile-time build flags. `__DEV__` is replaced with a literal by the bundler:
   true for a local dev build, false for the production build. Anything guarded by
   `if (__DEV__)` is removed from the production bundle. */
declare const __DEV__: boolean;

/* The focus screen's switch, replaced with a literal by the bundler: true for the
   preview flavour, false for production. `if (__FOCUS_MODE__)` is removed from a
   production bundle, which is what makes the gate below provable rather than
   hopeful. The tree's own declaration (lib/features.ts FOCUS_MODE) stays false and
   a production build refuses a tree that turns it on. */
declare const __FOCUS_MODE__: boolean;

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
