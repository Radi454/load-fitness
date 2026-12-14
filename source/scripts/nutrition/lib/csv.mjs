/* A streaming CSV reader for the USDA downloads.
 *
 * The SR Legacy nutrient table is ~36 MB and the survey one ~19 MB, so the file
 * is read a chunk at a time and rows are yielded as string arrays. RFC 4180
 * quoting is honoured: doubled quotes inside a quoted field, quoted fields that
 * contain commas and newlines, and a UTF-8 BOM at the start of the file.
 *
 * No dependency, no line splitting: a quoted field may contain a newline. */

import { createReadStream } from 'node:fs';

/** Yields one array of strings per CSV record. */
export async function* readCsv(file) {
    const stream = createReadStream(file, { encoding: 'utf8' });
    let field = '';
    let record = [];
    let inQuotes = false;
    let pendingQuote = false;
    let first = true;

    for await (const chunk of stream) {
        let text = chunk;
        if (first) {
            first = false;
            if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        }
        for (let i = 0; i < text.length; i += 1) {
            const char = text[i];
            if (pendingQuote) {
                pendingQuote = false;
                if (char === '"') { // "" inside a quoted field is one quote
                    field += '"';
                    continue;
                }
                inQuotes = false;
                // fall through: this char is a delimiter or a newline
            }
            if (inQuotes) {
                if (char === '"') pendingQuote = true;
                else field += char;
                continue;
            }
            if (char === '"') {
                inQuotes = true;
            } else if (char === ',') {
                record.push(field);
                field = '';
            } else if (char === '\n') {
                record.push(field);
                field = '';
                if (record.length > 1 || record[0] !== '') yield record;
                record = [];
            } else if (char !== '\r') {
                field += char;
            }
        }
    }
    if (field.length > 0 || record.length > 0) {
        record.push(field);
        yield record;
    }
}

/** Reads a CSV into objects keyed by the header row. Small files only. */
export async function readCsvObjects(file) {
    const out = [];
    let header = null;
    for await (const row of readCsv(file)) {
        if (!header) {
            header = row.map((name) => name.trim());
            continue;
        }
        const object = {};
        for (let i = 0; i < header.length; i += 1) object[header[i]] = row[i];
        out.push(object);
    }
    return out;
}
