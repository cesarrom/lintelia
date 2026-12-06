import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../entities';

/** Every sealed column of the schema, by table (column types of `sealed.ts`). */
export function sealedColumns(): Array<{ table: string; column: string; kind: 'j' | 't'; nullable: boolean }> {
  const out = [];
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const table = getTableName(value);
    for (const column of Object.values(getTableColumns(value))) {
      const type = (column as unknown as { mapTo?: (v: unknown) => unknown }).mapTo;
      if (column.columnType !== 'PgCustomColumn' || !type) continue;
      const mark = String(type.call(column, column.getSQLType() === 'jsonb' ? null : ''));
      if (!mark.startsWith(schema.SEAL_MARK)) continue;
      out.push({ table, column: column.name, kind: schema.parseMark(mark).kind, nullable: !column.notNull });
    }
  }
  return out.sort((a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column));
}
