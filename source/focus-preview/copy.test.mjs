import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/features/workout/focus/copy.ts'], format: 'esm', bundle: true, write: false });
const { progressLabel } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
for (const [total, en, ar] of [
    [0, '0 of 0 sets logged', '0 من 0 مجموعات مسجلة'],
    [1, '1 of 1 set logged', '1 من 1 مجموعة مسجلة'],
    [2, '2 of 2 sets logged', '2 من 2 مجموعتين مسجلتين'],
    [3, '3 of 3 sets logged', '3 من 3 مجموعات مسجلة'],
    [10, '10 of 10 sets logged', '10 من 10 مجموعات مسجلة'],
    [11, '11 of 11 sets logged', '11 من 11 مجموعة مسجلة'],
    [100, '100 of 100 sets logged', '100 من 100 مجموعة مسجلة'],
    [101, '101 of 101 sets logged', '101 من 101 مجموعة مسجلة'],
]) {
    test(`progress label in both languages for ${total}`, () => {
        assert.equal(progressLabel('en', total, total), en);
        assert.equal(progressLabel('ar', total, total), ar);
    });
}

test('Arabic noun follows total, even when done is one', () => {
    assert.equal(progressLabel('ar', 1, 2), '1 من 2 مجموعتين مسجلتين');
    assert.equal(progressLabel('ar', 0, 9), '0 من 9 مجموعات مسجلة');
});
