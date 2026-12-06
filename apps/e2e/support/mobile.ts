import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { env } from './env';
import type { Api } from './api';

/** The exported mobile project (docs/plans/19): download, unpack, install, compile, start. */
const WORK = process.env.E2E_MOBILE_DIR ?? join(import.meta.dirname, '../../../.data/mobile');

export async function exportMobile(session: { token: string; tenant: string }, body: Record<string, unknown> = {}) {
  const res = await fetch(new URL('/client-apps/current/mobile/export', env.apiUrl), { method: 'POST', headers: { Authorization: `Bearer ${session.token}`, 'X-Tenant': session.tenant, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type'), name: /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? null, bytes, json: () => JSON.parse(new TextDecoder().decode(bytes)) };
}

/** Files of the zip by path, without its top folder. */
export function filesOf(zip: Uint8Array): Map<string, Uint8Array> {
  return new Map(Object.entries(unzipSync(zip)).map(([path, bytes]) => [path.split('/').slice(1).join('/'), bytes]));
}

/** Unpack a project into a folder of its own. */
export function unpack(zip: Uint8Array, name: string): string {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  for (const [path, bytes] of filesOf(zip)) { const to = join(dir, path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, bytes); }
  return dir;
}

const run = (dir: string, command: string, args: string[], extra: Record<string, string> = {}) => {
  try {
    return execFileSync(command, args, { cwd: dir, encoding: 'utf8', stdio: 'pipe', timeout: 900_000, env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1', ...extra } });
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    throw new Error(`${command} ${args.join(' ')} failed in ${dir}\n${(e.stdout ?? '').slice(-3000)}\n${(e.stderr ?? '').slice(-3000)}`);
  }
};

/** `npm install`, as an institution would; the result is kept for the next project with the same dependencies. */
export function install(dir: string) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const key = createHash('sha256').update(JSON.stringify([manifest.dependencies, manifest.devDependencies])).digest('hex').slice(0, 16);
  const cache = join(WORK, `modules-${key}`);
  if (!existsSync(join(cache, 'node_modules/.done'))) {
    rmSync(cache, { recursive: true, force: true });
    mkdirSync(cache, { recursive: true });
    cpSync(join(dir, 'package.json'), join(cache, 'package.json'));
    run(cache, 'npm', ['install', '--no-audit', '--no-fund']);
    writeFileSync(join(cache, 'node_modules/.done'), '');
  }
  cpSync(join(cache, 'node_modules'), join(dir, 'node_modules'), { recursive: true });
}
/** Share another project's modules (type checks only: Metro wants real folders). */
export const borrowModules = (from: string, to: string) => symlinkSync(join(from, 'node_modules'), join(to, 'node_modules'));
export const typeCheck = (dir: string) => run(dir, 'npx', ['tsc', '--noEmit']);
export const bundle = (dir: string) => run(dir, 'npx', ['expo', 'export', '--platform', 'android', '--platform', 'ios', '--output-dir', 'dist']);
export const prebuild = (dir: string) => run(dir, 'npx', ['expo', 'prebuild', '--no-install', '--platform', 'all']);

export interface RunningApp { url: string; stop(): Promise<void>; log(): string }

/**
 * Start the project as its developers would (`expo start`): Metro serves the app to browsers (react-native-web: the same
 * screens, without a simulator) and, by its manifest, to phones. It talks to the running platform and to the push
 * emulator.
 */
export async function startApp(dir: string): Promise<RunningApp> {
  const port = 19_100 + Math.floor(Math.random() * 800);
  let log = '';
  const child = spawn('npx', ['expo', 'start', '--web', '--port', String(port), '--max-workers', '2'], {
    cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1', BROWSER: 'none', EXPO_PUBLIC_API_URL: env.apiUrl, EXPO_PUBLIC_PUSH_EMULATOR: env.fakes.expoPush },
  });
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const url = `http://localhost:${port}`;
  const stop = async () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* gone */ } };
  const until = Date.now() + 180_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`expo start ended (${child.exitCode})\n${log.slice(-3000)}`);
    const ok = await fetch(`${url}/status`).then((r) => r.text()).then((t) => t.includes('running'), () => false);
    if (ok) break;
    if (Date.now() > until) { await stop(); throw new Error(`expo start did not answer\n${log.slice(-3000)}`); }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { url, stop, log: () => log };
}

/** What a phone asks the development server for: the manifest, and the bundle it names. */
export async function nativeBundle(app: RunningApp, platform: 'ios' | 'android') {
  const res = await fetch(app.url, { headers: { 'expo-platform': platform, Accept: 'application/expo+json,application/json', 'expo-protocol-version': '0' } });
  const manifest = await res.json() as { launchAsset: { url: string }; extra?: { expoClient?: { name?: string } } };
  const bundle = await fetch(manifest.launchAsset.url.replace(/^(https?:\/\/)[^/]+/, app.url));
  return { name: manifest.extra?.expoClient?.name, status: bundle.status, source: await bundle.text() };
}
export type { Api };
