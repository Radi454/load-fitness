/* The shell's side of nutrition: the calendar day it reads, and the two backup
   version numbers that have to agree. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { todayKey } from '../src/lib/nutrition-bridge';
import { BACKUP_VERSION } from '../src/lib/storage';
import { MAX_SUPPORTED_BACKUP_VERSION } from '../src/features/nutrition/storage';

test('todayKey reads the local calendar, not UTC', () => {
    /* 23:40 local on 10 December. A UTC slice would already say 11 December in
       Cairo, which would file a late dinner on the wrong day. */
    const late = new Date(2026, 11, 10, 23, 40, 0);
    assert.equal(todayKey(late), '2026-12-10');

    const early = new Date(2026, 0, 1, 0, 5, 0);
    assert.equal(todayKey(early), '2026-01-01');

    /* Single-digit month and day keep their leading zero, so the string sorts. */
    const padded = new Date(2026, 2, 4, 12, 0, 0);
    assert.equal(todayKey(padded), '2026-03-04');
});

test('the shell and the nutrition path agree on the backup version', () => {
    /* The shell owns the envelope; the nutrition slice refuses a file newer than
       it understands. Two numbers that can drift apart silently would accept a
       file one side cannot read, so they are asserted equal here. */
    assert.equal(MAX_SUPPORTED_BACKUP_VERSION, BACKUP_VERSION);
});
