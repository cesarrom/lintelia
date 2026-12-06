import { describe, expect, test } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import ts from 'typescript';
import { BLANK_CLIENT_APP, CLIENT_WIDGETS, clientAppDefinitionSchema, type ClientAppDefinition } from '@repo/lintelia/schemas';
import { SUPPORTED_WIDGETS, attribute, generatePage } from '../src/mobile/codegen';
import { buildProject, defaultSettings, zipProject, type ProjectInput } from '../src/mobile/project';

/** The exported mobile project (docs/plans/19). That it compiles and runs is checked by `bun e2e:mobile`. */
const input = (definition: ClientAppDefinition, extra: Partial<ProjectInput> = {}): ProjectInput => {
  const institution = { name: 'Test Bank', domain: 'test-bank', primary: '#0b3d91' };
  return { definition, version: 7, publishedAt: '2026-01-02T03:04:05Z', institution, settings: defaultSettings(definition, institution), apiUrl: 'https://api.bank.example/', portalUrl: 'https://bank.example/portal', ...extra };
};
const app = (change: Record<string, unknown>) => clientAppDefinitionSchema.parse({ ...BLANK_CLIENT_APP, ...change });
const text = (files: Map<string, Uint8Array>, path: string) => strFromU8(files.get(path)!);
/** Syntax errors of a TypeScript file. */
const syntax = (path: string, source: string) => (ts.transpileModule(source, { fileName: path, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).diagnostics ?? []).map((d) => `${path}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);

describe('the exported mobile project', () => {
  test('every widget of the studio has a native component', () => {
    expect(CLIENT_WIDGETS.map((w) => w.type).filter((t) => !SUPPORTED_WIDGETS.includes(t))).toEqual([]);
  });

  test('the same version gives the same bytes; another version does not', () => {
    const [a, b] = [zipProject(buildProject(input(BLANK_CLIENT_APP))), zipProject(buildProject(input(BLANK_CLIENT_APP)))];
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a).equals(Buffer.from(zipProject(buildProject(input(BLANK_CLIENT_APP, { version: 8 })))))).toBe(false);
    expect(Object.keys(unzipSync(a)).every((p) => p.startsWith('test-bank/'))).toBe(true);
  });

  test('every file is valid TypeScript or JSON', () => {
    const { files } = buildProject(input(BLANK_CLIENT_APP));
    const errors: string[] = [];
    for (const [path, bytes] of files) {
      if (/\.tsx?$/.test(path)) errors.push(...syntax(path, strFromU8(bytes)));
      if (path.endsWith('.json')) JSON.parse(strFromU8(bytes));
      if (path.endsWith('.png')) expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
    expect(errors).toEqual([]);
  });

  test('identifiers, version, API and permissions go where the stores look', () => {
    const settings = { appName: 'My Bank', iosBundleId: 'com.mybank.ios', androidPackage: 'com.mybank.app', scheme: 'mybank' };
    const { files, slug } = buildProject(input(BLANK_CLIENT_APP, { settings }));
    const { expo } = JSON.parse(text(files, 'app.json'));
    expect(slug).toBe('my-bank');
    expect(expo).toMatchObject({ name: 'My Bank', version: '1.0.7', scheme: 'mybank', ios: { bundleIdentifier: 'com.mybank.ios', buildNumber: '7' }, android: { package: 'com.mybank.app', versionCode: 7 } });
    expect(text(files, 'src/config.ts')).toContain('"https://api.bank.example"');
    expect(defaultSettings({ name: 'x' }, { name: '1st Bank', domain: '1st-bank' })).toMatchObject({ iosBundleId: 'com.app1stbank.app', androidPackage: 'com.app1stbank.app' });
  });

  test('what stays on the server is not in it: identity settings, workflows, eligibility rules', () => {
    const definition = app({
      journeys: { loan: { workflowId: '7b7a4c1e-3c0f-4b0e-9b3a-0f1a2b3c4d5e', title: 'Loan', eligibility: "me.secretScore > 5", inputs: ['internalInput'] } },
      identity: { mapping: { externalId: 'sub', attributes: { tier: 'hidden_claim' } }, tokenExchange: { enabled: true, issuer: 'https://idp.internal', jwksUri: 'https://idp.internal/jwks' } },
    });
    const all = [...buildProject(input(definition)).files.values()].map((b) => strFromU8(b)).join('\n');
    for (const secret of ['7b7a4c1e', 'secretScore', 'internalInput', 'hidden_claim', 'idp.internal']) expect(all).not.toContain(secret);
  });

  test('what a designer writes never becomes code', () => {
    const hostile = ['"} /><Evil {...{"', "'; process.exit(1); //", '${process.exit(1)}', '`', '*/ globalThis.Evil = 1; /*', '{evil()}', '</Hero><Evil />', '\u2028\n\\', '<!-- x -->', 'a & b < c'];
    const definition = app({
      name: `Evil\nglobalThis.Evil = 1;\u2028globalThis.Evil = 2; ${hostile[4]}`, pages: {
        home: { title: hostile.join(' '), description: hostile[0], widgets: hostile.flatMap((h, i) => [
          { id: `w${i}`, type: 'hero', props: { title: h, [`bad-key"${i}`]: h, scope: h, key: h }, visibleIf: h },
          { id: `s${i}`, type: 'section', props: { title: h }, children: [{ id: `c${i}`, type: 'list', props: { source: 'me', itemTitle: h, input: { [h]: h } } }] },
          { id: `u${i}`, type: `unknown ${h}`, props: {} },
        ]) },
        a_b: { title: 'One', widgets: [] }, 'a-b': { title: 'Two', widgets: [] },
      },
    });
    const { files, warnings } = buildProject(input(definition));
    const errors: string[] = [];
    for (const [path, bytes] of files) if (/\.tsx?$/.test(path)) errors.push(...syntax(path, strFromU8(bytes)));
    expect(errors).toEqual([]);
    const source = ts.createSourceFile('Home.tsx', text(files, 'src/pages/Home.tsx'), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
    const elements: string[] = [];
    const calls: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) elements.push(n.tagName.getText());
      if (ts.isCallExpression(n)) calls.push(n.expression.getText());
      ts.forEachChild(n, visit);
    };
    visit(source);
    expect([...new Set(elements)].sort()).toEqual(['Hero', 'List', 'Page', 'Section', 'When']);
    expect(calls).toEqual([]);
    // The name of the app is in comments of every generated file: it stays there.
    for (const [path, bytes] of files) if (/^src\/(pages|generated|config|ui\/icons)/.test(path)) expect(ts.transpileModule(strFromU8(bytes), { compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022, removeComments: true } }).outputText.replace(/"(?:[^"\\]|\\.)*"/g, '')).not.toContain('globalThis.Evil =');
    // Each text arrives as it was written.
    expect(text(files, 'src/pages/Home.tsx')).toContain(JSON.stringify(hostile[0]));
    expect(warnings.some((w) => w.includes('same name'))).toBe(true);
    expect(warnings.some((w) => w.includes('no native counterpart'))).toBe(true);
  });

  test('attributes', () => {
    expect(attribute('title', 'Plain text')).toBe('title="Plain text"');
    expect(attribute('title', 'Say "hi"')).toBe('title={"Say \\"hi\\""}');
    expect(attribute('limit', 5)).toBe('limit={5}');
    expect(attribute('muted', true)).toBe('muted');
    expect(attribute('muted', false)).toBe('muted={false}');
    expect(generatePage('my-page', { title: 'T', widgets: [] }).component).toBe('MyPagePage');
  });
});
