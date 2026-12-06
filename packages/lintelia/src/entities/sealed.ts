import { customType } from 'drizzle-orm/pg-core';

/**
 * Columns encrypted with the institution's own key (docs/architecture/encryption.md). The column types only *mark* what
 * they hold: the tenant-scoped driver of the API seals marked parameters before they leave the process and opens what
 * comes back (apps/core/src/clients/database.client.ts), so services read and write plain values.
 *
 * Nothing can be searched, compared or changed in SQL in these columns. A marked value that reaches Postgres without
 * the driver is refused (invalid JSON, or the check of the text columns).
 */
export const SEAL_MARK = '\u0001seal:';
const OPENED = Symbol.for('lintelia.opened');

/** A value the driver opened, with the column it was sealed for: only that column takes it. */
export class OpenedValue {
  readonly [OPENED] = true;
  constructor(readonly column: string, readonly value: unknown) { }
  toJSON(): never { throw new Error(`A sealed value of ${this.column} was read without its column`); }
}
const isOpened = (value: unknown): value is OpenedValue => !!value && typeof value === 'object' && (value as { [OPENED]?: boolean })[OPENED] === true;

export type SealKind = 'j' | 't';
export const markSealed = (kind: SealKind, column: string, text: string) => `${SEAL_MARK}${kind}:${column}:${text}`;
export function parseMark(param: string): { kind: SealKind; column: string; text: string } {
  const start = SEAL_MARK.length;
  const end = param.indexOf(':', start + 2);
  return { kind: param[start] as SealKind, column: param.slice(start + 2, end), text: param.slice(end + 1) };
}

/** While the data of an existing installation is being sealed, what is not yet is read as it is. Otherwise it is refused. */
let acceptPlain = false;
export const acceptPlainValues = (accept: boolean) => { acceptPlain = accept; };
/** What Postgres fills in by itself says nothing about anybody. */
const isEmpty = (value: unknown) => typeof value === 'object' && value !== null && Object.keys(value).length === 0;

function unwrap<T>(value: unknown, column: string): T {
  if (!isOpened(value)) {
    if (!acceptPlain && !isEmpty(value)) throw new Error(`A value of ${column} is not sealed: it was not written by the application`);
    return value as T;
  }
  if (value.column !== column) throw new Error(`A value sealed for ${value.column} was found in ${column}`);
  return value.value as T;
}

/** A `jsonb` column sealed with the key of the institution. `column` is `<table>.<column>`: sealed values are bound to it. */
export const sealedJson = <T>(column: `${string}.${string}`) => customType<{ data: T; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: (value) => markSealed('j', column, JSON.stringify(value ?? null)),
  fromDriver: (value) => unwrap<T>(value, column),
})(column.slice(column.indexOf('.') + 1));

/** A `text` column sealed with the key of the institution. */
export const sealedText = (column: `${string}.${string}`) => customType<{ data: string; driverData: unknown }>({
  dataType: () => 'text',
  toDriver: (value) => markSealed('t', column, value),
  fromDriver: (value) => unwrap<string>(value, column),
})(column.slice(column.indexOf('.') + 1));
