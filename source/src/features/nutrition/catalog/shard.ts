/* Which detail file a food lives in.
 *
 * The build script writes one file per shard and the reader fetches only the
 * shards it needs, so opening one food costs one small request instead of the
 * whole catalog. The function lives here, next to the reader, and the build
 * imports it from this file: one implementation, so the two can never disagree.
 *
 * FNV-1a over the foodId, modulo the shard count, as two hex digits. */

export const SHARD_COUNT = 16;

export function shardOf(foodId: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < foodId.length; i += 1) {
        hash ^= foodId.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return (hash % SHARD_COUNT).toString(16).padStart(2, '0');
}

export function allShards(): string[] {
    return Array.from({ length: SHARD_COUNT }, (_, index) => index.toString(16).padStart(2, '0'));
}
