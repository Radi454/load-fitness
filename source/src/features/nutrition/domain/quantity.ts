/* Quantity input for the nutrition domain (plan §4).
 *
 * The plan asks for one thing here: accept fractions and Arabic or Latin digits
 * when a person types an amount, and refuse negative, non-finite or
 * incompatible values instead of coercing them. What comes out is a contract
 * `Quantity`, still in the unit that was entered; nothing is converted here.
 *
 * Rules this file exists to enforce:
 * - The unit is kept as entered: grams, millilitres, or a count of a documented
 *   portion. A portion without an id is refused.
 * - Zero and negative amounts are refused: an entry has to be something eaten.
 * - Absurd amounts are refused rather than stored, so a mistyped "100000000"
 *   cannot poison a day total. */
import type { MeasureUnit } from '../contracts/foods';
import type { Quantity, QuantityUnit } from '../contracts/log';

export type QuantityInputErrorCode =
    | 'not_a_number'
    | 'not_finite'
    | 'not_positive'
    | 'too_large'
    | 'unknown_unit'
    | 'missing_portion';

export class QuantityInputError extends Error {
    readonly code: QuantityInputErrorCode;

    constructor(code: QuantityInputErrorCode, message: string) {
        super(message);
        this.name = 'QuantityInputError';
        this.code = code;
    }
}

/** A single entry above a tonne is a typo, not a meal. */
export const MAX_AMOUNT = 1_000_000;

/* Bidi control characters and Arabic letters' marks that keyboards and the OS
   insert around numbers in an RTL field. They are not part of the amount. */
const BIDI_AND_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u064b-\u0652]/g;
const ARABIC_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;

/** ٠١٢٣٤٥٦٧٨٩ and ۰۱۲۳۴۵۶۷۸۹ become 0-9. The text is untouched otherwise. */
export function normalizeDigits(text: string): string {
    return text.replace(ARABIC_DIGITS, (ch) => {
        const code = ch.charCodeAt(0);
        const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
        return String(code - base);
    });
}

/** Refuses anything that is not a finite number in (0, MAX_AMOUNT]. */
export function assertAmount(value: number): number {
    if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new QuantityInputError('not_a_number', `not a number: ${String(value)}`);
    }
    if (!Number.isFinite(value)) {
        throw new QuantityInputError('not_finite', `not a finite number: ${String(value)}`);
    }
    if (value <= 0) {
        throw new QuantityInputError('not_positive', `amount must be greater than zero, got ${value}`);
    }
    if (value > MAX_AMOUNT) {
        throw new QuantityInputError('too_large', `amount ${value} is above the ${MAX_AMOUNT} limit`);
    }
    return value;
}

/** Reads the number a person typed, without deciding whether zero is allowed.
 *
 *  Accepted: "150", "15.5", "١٥٠", "15٫5" (U+066B), "1,5" (comma as the decimal
 *  separator when there is no dot and the group after it is not three digits),
 *  "1,234.5" and "1٬234" (thousands separators).
 *  Refused: empty input, signs, exponents, letters, NaN, Infinity. */
function readDecimal(input: string | number): number {
    if (typeof input === 'number') {
        if (typeof input !== 'number' || Number.isNaN(input) || !Number.isFinite(input)) {
            throw new QuantityInputError('not_finite', `not a finite number: ${String(input)}`);
        }
        return input;
    }
    if (typeof input !== 'string') {
        throw new QuantityInputError('not_a_number', `not a string: ${typeof input}`);
    }

    let text = normalizeDigits(input).replace(BIDI_AND_MARKS, '').trim();
    if (!text) throw new QuantityInputError('not_a_number', 'empty amount');

    text = text.replace(/\s+/g, '').replace(/\u066b/g, '.').replace(/\u066c/g, '');

    if (text.includes(',')) {
        if (text.includes('.')) {
            text = text.replace(/,/g, '');
        } else {
            const parts = text.split(',');
            /* "1,5" is a decimal comma; "1,234" is a thousands separator. */
            text = parts.length === 2 && parts[1].length !== 3 ? parts.join('.') : parts.join('');
        }
    }

    if (!/^\d+(\.\d+)?$/.test(text)) {
        throw new QuantityInputError('not_a_number', `not a plain decimal number: ${JSON.stringify(input)}`);
    }
    const value = Number(text);
    if (!Number.isFinite(value)) {
        throw new QuantityInputError('not_finite', `not a finite number: ${JSON.stringify(input)}`);
    }
    return value;
}

/** Parses what a person typed into a positive number: a quantity of food. */
export function parseAmountInput(input: string | number): number {
    return assertAmount(readDecimal(input));
}

/** Parses a nutrient value as a label states it: zero is a value ("fat 0 g"), and
 *  a negative or absurd one is still refused. A field left empty is not this
 *  function's business: the caller leaves it unknown instead of calling here. */
export function parseNutrientInput(input: string | number): number {
    const value = readDecimal(input);
    if (value < 0) {
        throw new QuantityInputError('not_positive', `a nutrient amount cannot be negative, got ${value}`);
    }
    if (value > MAX_AMOUNT) {
        throw new QuantityInputError('too_large', `amount ${value} is above the ${MAX_AMOUNT} limit`);
    }
    return value;
}

const MEASURE_UNITS: MeasureUnit[] = ['g', 'ml'];

function asUnit(unit: string): QuantityUnit {
    if (unit === 'portion') return 'portion';
    if ((MEASURE_UNITS as string[]).includes(unit)) return unit as MeasureUnit;
    throw new QuantityInputError('unknown_unit', `unknown unit: ${JSON.stringify(unit)}`);
}

/** Builds a validated `Quantity` from what the person typed. */
export function makeQuantity(input: { amount: string | number; unit: string; portionId?: string }): Quantity {
    const unit = asUnit(input.unit);
    const amount = parseAmountInput(input.amount);
    if (unit === 'portion') {
        const portionId = typeof input.portionId === 'string' ? input.portionId.trim() : '';
        if (!portionId) {
            throw new QuantityInputError('missing_portion', 'a portion quantity needs a portionId');
        }
        return { amount, unit: 'portion', portionId };
    }
    return { amount, unit };
}

/** Re-validates a `Quantity` that came from storage or a backup file. */
export function assertValidQuantity(quantity: Quantity): Quantity {
    if (!quantity || typeof quantity !== 'object') {
        throw new QuantityInputError('not_a_number', 'quantity is not an object');
    }
    assertAmount(quantity.amount);
    asUnit(quantity.unit);
    if (quantity.unit === 'portion' && !quantity.portionId) {
        throw new QuantityInputError('missing_portion', 'a portion quantity needs a portionId');
    }
    return quantity;
}
