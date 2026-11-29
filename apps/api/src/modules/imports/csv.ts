import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { parse, type Options as ParseOptions } from 'csv-parse';

export const SAMPLE_ROWS = 20;
const SNIFF_BYTES = 64 * 1024;
const DELIMITERS = [',', ';', '\t'] as const;
export type Delimiter = (typeof DELIMITERS)[number];

/** Counts each candidate delimiter outside double quotes on the first line; comma wins ties. */
export function sniffDelimiter(head: string): Delimiter {
  const line = head.split(/\r?\n/, 1)[0] ?? '';
  const counts = new Map<Delimiter, number>(DELIMITERS.map(d => [d, 0]));
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && counts.has(ch as Delimiter)) counts.set(ch as Delimiter, counts.get(ch as Delimiter)! + 1);
  }
  let best: Delimiter = ',';
  for (const d of DELIMITERS) if (counts.get(d)! > counts.get(best)!) best = d;
  return best;
}

export async function readHead(path: string): Promise<{ head: string; hasBom: boolean }> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await fh.read(buf, 0, SNIFF_BYTES, 0);
    const hasBom = bytesRead >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    return { head: buf.subarray(hasBom ? 3 : 0, bytesRead).toString('utf8'), hasBom };
  } finally { await fh.close(); }
}

/** Blank headers become `column_<n>`, duplicates get a numeric suffix, so every header can key a mapping. */
export function uniqueHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = h.trim() || `column_${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}_${n + 1}` : base;
  });
}

export interface CsvRecord { line: number; values: string[] }

/** Streams data records (header skipped) as `{ line, values }`; `limit` stops early. */
export async function* streamRecords(path: string, delimiter: Delimiter, opts: { limit?: number; fromLine?: number } = {}): AsyncGenerator<CsvRecord> {
  const options: ParseOptions = { delimiter, bom: true, relax_column_count: true, relax_quotes: true, skip_empty_lines: true, trim: true, info: true, from_line: opts.fromLine ?? 2 };
  const stream = createReadStream(path);
  const parser = stream.pipe(parse(options));
  let n = 0;
  try {
    for await (const rec of parser as AsyncIterable<{ record: string[]; info: { lines: number } }>) {
      yield { line: rec.info.lines, values: rec.record };
      if (opts.limit !== undefined && ++n >= opts.limit) break;
    }
  } finally { stream.destroy(); }
}

export async function readHeaderAndSample(path: string, delimiter: Delimiter): Promise<{ headers: string[]; sampleRows: Record<string, string>[] }> {
  let headers: string[] = [];
  const sampleRows: Record<string, string>[] = [];
  for await (const rec of streamRecords(path, delimiter, { fromLine: 1, limit: SAMPLE_ROWS + 1 })) {
    if (!headers.length) { headers = uniqueHeaders(rec.values); continue; }
    sampleRows.push(toRecord(headers, rec.values));
  }
  return { headers, sampleRows };
}

export const toRecord = (headers: string[], values: string[]): Record<string, string> =>
  Object.fromEntries(headers.map((h, i) => [h, values[i] ?? '']));

/** Newline count minus the header; quoted newlines make this an estimate, which is all the UI needs. */
export async function countDataRows(path: string): Promise<number> {
  let newlines = 0, lastByte = 0x0a;
  for await (const chunk of createReadStream(path)) {
    const b = chunk as Buffer;
    for (let i = 0; i < b.length; i++) if (b[i] === 0x0a) newlines++;
    if (b.length) lastByte = b[b.length - 1]!;
  }
  const lines = newlines + (lastByte === 0x0a ? 0 : 1);
  return Math.max(0, lines - 1);
}
