import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '../constants';

/**
 * Places where the end-to-end suite may kill this process (`kill -9` itself), to prove that a worker lost at the worst
 * moment changes nothing. Armed by a file `<point>__<key>` in FAULT_DIR, used once. Off unless FAULT_DIR is set, and
 * always in production.
 */
export function faultPoint(point: string, key: string) {
  if (!env.FAULT_DIR || env.NODE_ENV === 'production' || !/^[\w.-]+$/.test(`${point}__${key}`)) return;
  const file = join(env.FAULT_DIR, `${point}__${key}`);
  if (!existsSync(file)) return;
  unlinkSync(file);
  console.error(`[fault] ${point} ${key}: killing this process`);
  process.kill(process.pid, 'SIGKILL');
}
