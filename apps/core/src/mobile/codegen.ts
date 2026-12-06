import type { ClientAppDefinition, ClientWidget } from '@repo/lintelia/schemas';
import { pageSources } from '@repo/lintelia/schemas';

/** Studio pages as React Native screens: real components with the designer's settings as props. */

const COMPONENTS: Record<string, string> = {
  section: 'Section', hero: 'Hero', heading: 'Heading', text: 'Paragraph', callout: 'Callout', image: 'Picture', faq: 'Faq', embed: 'Embed', stat: 'Stat', list: 'List', table: 'Table', details: 'Details', chart: 'Chart',
  'progress-list': 'ProgressList', accounts: 'Accounts', transactions: 'Transactions', 'payment-cards': 'PaymentCards', 'quick-actions': 'QuickActions', journeys: 'Journeys', button: 'ActionButton', fab: 'FloatingButton',
  'qr-code': 'QrCode', applications: 'Applications', requests: 'Requests', notifications: 'Notifications', profile: 'Profile', security: 'Security', privacy: 'Privacy',
};
export const SUPPORTED_WIDGETS = Object.keys(COMPONENTS);

export const pascal = (key: string) => key.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('').replace(/^(\d)/, 'P$1');
export const componentName = (page: string) => `${pascal(page)}Page`;

const literal = (value: unknown): string => JSON.stringify(value).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);

/** One JSX attribute. Text that JSX would read differently goes through a JavaScript literal. */
export function attribute(name: string, value: unknown, depth = 3): string {
  if (value === true) return name;
  if (typeof value === 'string' && !/["&{}<>\\\n\r\u2028\u2029]/.test(value)) return `${name}="${value}"`;
  return `${name}={${typeof value === 'object' && value !== null ? pretty(value, depth) : literal(value)}}`;
}
function pretty(value: unknown, depth: number): string {
  const flat = code(value);
  return flat.length <= 130 ? flat : code(value, depth + 1);
}
/** An object or array as TypeScript (plain keys unquoted): on one line, or one entry per line from `depth` on. */
function code(value: unknown, depth = 0): string {
  const open = depth ? `\n${'  '.repeat(depth)}` : '';
  const close = depth ? `\n${'  '.repeat(depth - 1)}` : '';
  const sep = depth ? `,${open}` : ', ';
  // An entry that is still long goes on its own lines.
  const inner = (v: unknown) => { const flat = code(v); return depth && flat.length > 110 ? code(v, depth + 1) : flat; };
  if (Array.isArray(value)) return value.length ? `[${open}${value.map(inner).join(sep)}${depth ? ',' : ''}${close}]` : '[]';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return entries.length ? `{${open || ' '}${entries.map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : literal(k)}: ${inner(v)}`).join(sep)}${depth ? ',' : ''}${close || ' '}}` : '{}';
  }
  return literal(value ?? null);
}

/** Props that would clash with React's or the widget's own. */
const RESERVED = new Set(['key', 'ref', 'scope', 'children']);

function element(widget: ClientWidget, depth: number, used: Set<string>, skipped: string[]): string {
  const pad = '  '.repeat(depth);
  const component = COMPONENTS[widget.type];
  if (!component) { skipped.push(widget.type); return `${pad}{/* "${widget.type.replace(/\*\//g, '')}": no native counterpart yet */}`; }
  used.add(component);
  const props = Object.entries(widget.props ?? {}).filter(([k, v]) => v !== undefined && v !== null && v !== '' && !RESERVED.has(k) && /^[A-Za-z_][\w]*$/.test(k));
  const inner = depth + (widget.visibleIf?.trim() ? 1 : 0);
  const p = '  '.repeat(inner);
  const attributes = props.map(([k, v]) => attribute(k, v, inner + 1));
  const oneLine = `<${component} scope={scope}${attributes.map((a) => ` ${a}`).join('')}`;
  const open = oneLine.length + p.length <= 150 && !attributes.some((a) => a.includes('\n')) ? oneLine : `<${component}\n${p}  scope={scope}\n${attributes.map((a) => `${p}  ${a}`).join('\n')}\n${p}`;
  const children = widget.children?.filter((c) => c.type !== 'fab') ?? [];
  let out = children.length ? `${p}${open}>\n${children.map((c) => element(c, inner + 1, used, skipped)).join('\n')}\n${p}</${component}>` : `${p}${open.trimEnd().endsWith('\n') ? open : open} />`.replace(/\n(\s*) \/>$/, '\n$1/>');
  if (widget.visibleIf?.trim()) { used.add('When'); out = `${pad}<When scope={scope} ${attribute('rule', widget.visibleIf.trim())}>\n${out}\n${pad}</When>`; }
  return out;
}

const floatingOf = (widgets: ClientWidget[]): ClientWidget[] => widgets.flatMap((w) => [...(w.type === 'fab' ? [w] : []), ...floatingOf(w.children ?? [])]);

export interface GeneratedPage { file: string; component: string; source: string; skipped: string[] }

export function generatePage(key: string, page: ClientAppDefinition['pages'][string]): GeneratedPage {
  const used = new Set<string>();
  const skipped: string[] = [];
  const widgets = page.widgets.filter((w) => w.type !== 'fab');
  const body = widgets.map((w) => element(w, 5, used, skipped)).join('\n');
  const floating = floatingOf(page.widgets);
  const float = floating.map((w) => element(w, 5, used, skipped)).join('\n');
  const when = used.delete('When');
  const imports = [...used].sort();
  const attributes = [
    attribute('title', page.title), ...(page.description ? [attribute('description', page.description)] : []), ...(page.hideTitle ? ['hideTitle'] : []),
    `sources={${code(pageSources(page).sort())}}`, 'params={params}',
    ...(floating.length ? [`floating={(scope) => (\n        <>\n${float}\n        </>\n      )}`] : []),
  ];
  const component = componentName(key);
  return {
    file: `src/pages/${pascal(key)}.tsx`, component, skipped,
    source: `import { Page${when ? ', When' : ''} } from '../runtime/Page';
${imports.length ? `import { ${imports.join(', ')} } from '../widgets';\n` : ''}
/** ${page.title.replace(/\*\//g, '')} — the page "${key}" of the client app. */
export function ${component}({ params }: { params?: Record<string, string> }) {
  return (
    <Page
${attributes.map((a) => `      ${a}`).join('\n')}
    >
      {(scope) => (
        <>
${body || '          {null}'}
        </>
      )}
    </Page>
  );
}
`.replace(/\(scope\) => \(\n {8}<>\n {10}\{null\}/, '() => (\n        <>\n          {null}'),
  };
}

/** Icon names mentioned anywhere in the definition. */
export function iconsIn(definition: ClientAppDefinition): Set<string> {
  const found = new Set<string>();
  const visit = (value: unknown, key?: string): void => {
    if (typeof value === 'string') { if (key === 'icon' && /^[a-z0-9-]+$/.test(value)) found.add(value); return; }
    if (Array.isArray(value)) value.forEach((v) => visit(v, key)); else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) visit(v, k);
  };
  visit(definition);
  return found;
}
export { code as toCode };
