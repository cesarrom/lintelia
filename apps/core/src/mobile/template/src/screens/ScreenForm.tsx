import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { FieldInput } from '../fields/FieldInput';
import { isEmpty, problemOf, screenScope, type Values } from '../fields/rules';
import { evaluate, useResolved } from '../lib/expressions';
import type { ScreenField, ScreenView } from '../runtime/types';
import { Button, Notice, RichText, Text } from '../ui/kit';

/** A journey's screen: text, fields and buttons (each button is an event of the workflow). The API checks again. */
export function ScreenForm({ screen, onSubmit, busy, errors, error }: { screen: ScreenView; onSubmit: (event: string, values: Values) => void; busy: string | null; errors: Record<string, string>; error: string | null }) {
  const initial = (): Values => ({ ...Object.fromEntries(screen.fields.filter((f) => f.type === 'slider').map((f) => [f.key, f.min ?? 0])), ...screen.values });
  const [values, setValues] = useState<Values>(initial);
  const [local, setLocal] = useState<Record<string, string>>({});
  useEffect(() => { setValues(initial()); setLocal({}); }, [screen.taskId]); // eslint-disable-line react-hooks/exhaustive-deps

  const scope = useMemo(() => screenScope(screen.fields, values), [screen.fields, values]);
  const visibility = useResolved(async () => Object.fromEntries(await Promise.all(screen.fields.filter((f) => f.visibleIf).map(async (f) => [f.key, Boolean(await evaluate(f.visibleIf!, scope))] as const))), [screen.fields, scope]);
  const shown = (f: ScreenField) => !f.visibleIf || visibility?.[f.key] === true;
  const visible = screen.fields.filter(shown);
  /** Hidden and calculated fields are not sent. */
  const answers = () => Object.fromEntries(Object.entries(values).filter(([key]) => { const f = screen.fields.find((x) => x.key === key); return !f || (f.type !== 'display' && shown(f)); }));
  const press = (button: ScreenView['buttons'][number]) => {
    if (!button.skipValidation) {
      const found = Object.fromEntries(visible.flatMap((f) => { const p = problemOf(f, values[f.key]); return p ? [[f.key, p]] : []; }));
      setLocal(found);
      if (Object.keys(found).length) return;
    }
    onSubmit(button.key, answers());
  };

  // Continue by itself when every field is valid (and its rule holds), after a countdown the client can stop.
  const auto = screen.autoSubmit;
  const autoButton = auto ? screen.buttons.find((b) => b.key === auto.button) : undefined;
  const answersKey = JSON.stringify(answers());
  const ready = useResolved(async () => {
    if (!auto || !autoButton || (visibility === undefined && screen.fields.some((f) => f.visibleIf))) return null;
    if (!visible.some((f) => f.type !== 'display' && !isEmpty(f, values[f.key])) || visible.some((f) => problemOf(f, values[f.key]))) return null;
    return auto.when !== 'expression' || (await evaluate(auto.expression ?? '', scope)) ? answersKey : null;
  }, [auto, scope, visibility]);
  const fired = useRef<string | null>(null);
  const [stopped, setStopped] = useState<string | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    setLeft(null);
    if (!ready || ready !== answersKey || !autoButton || busy || error || stopped === ready || fired.current === ready) return undefined;
    const until = Date.now() + (auto?.delay ?? 0) * 1000;
    const fire = () => { fired.current = ready; onSubmit(autoButton.key, answers()); };
    if (!auto?.delay) { fire(); return undefined; }
    setLeft(auto.delay);
    const timer = setInterval(() => { const s = Math.ceil((until - Date.now()) / 1000); if (s <= 0) { clearInterval(timer); fire(); } else setLeft(s); }, 250);
    return () => clearInterval(timer);
  }, [ready, answersKey, busy, error, stopped]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ gap: 18 }} testID="journey-screen">
      <View style={{ gap: 6 }}>
        <Text variant="heading" style={{ fontSize: 19 }} testID="screen-title">{screen.title}</Text>
        {!!screen.description && <Text muted>{screen.description}</Text>}
      </View>
      {!!screen.content && <RichText text={screen.content} />}
      {visible.map((f) => <FieldInput key={`${screen.taskId}-${f.key}`} field={f} value={values[f.key]} scope={scope} taskId={screen.taskId} error={local[f.key] || errors[f.key]} onChange={(v) => { setValues((all) => ({ ...all, [f.key]: v })); setLocal((e) => ({ ...e, [f.key]: '' })); }} />)}
      {!!error && <Notice tone="danger">{error}</Notice>}
      {left !== null && <Notice>{`Continuing in ${left} s`}</Notice>}
      <View style={{ gap: 10 }}>
        {[...screen.buttons].sort((a, b) => Number(b.style === 'primary') - Number(a.style === 'primary')).map((b) => <Button key={b.key} testID={`screen-button-${b.key}`} label={b.label} variant={b.style === 'danger' ? 'danger' : b.style === 'secondary' ? 'outline' : 'primary'} busy={busy === b.key} disabled={!!busy} onPress={() => press(b)} />)}
        {left !== null && <Button variant="ghost" label="Wait, let me check" onPress={() => setStopped(ready ?? null)} />}
      </View>
    </View>
  );
}
