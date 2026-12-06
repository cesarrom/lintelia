import Slider from '@react-native-community/slider';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, ApiError, messageOf } from '../api/client';
import { ChoiceInput, RadioCards } from '../fields/ChoiceInput';
import { DateField } from '../fields/DateField';
import { FileField } from '../fields/FileField';
import { answerProblem, formFields, formOptions, formPages, type FormField } from '../lib/form-answers';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Checkbox, Divider, Input, Loading, Notice, Text } from '../ui/kit';

interface Component { id: string; type: string; config?: Record<string, unknown> }
interface Form { id: string; name: string; config: { name?: string; description?: string; components?: Component[] } }

/** A form the institution sent, with its own fields and pages. What it accepts is checked here and again by the API. */
export function FormRequest({ taskId, respondPath, onSent }: { taskId: string; respondPath: string; onSent: () => Promise<unknown> }) {
  const { data: form, error: failed } = useQuery({ queryKey: ['request-form', taskId], queryFn: () => api.get<Form>(`/me/requests/${taskId}/form`), staleTime: Infinity });
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = useMemo(() => (form ? formFields(form.config) : []), [form]);
  const pages = useMemo(() => (form ? formPages(form.config) : []), [form]);
  if (failed) return <Notice tone="danger">{messageOf(failed)}</Notice>;
  if (!form) return <Loading />;

  const of = (f: FormField) => values[f.name] ?? initial(f);
  const shown = pages[Math.min(page, pages.length - 1)];
  const here = fields.filter((f) => shown.components.some((c) => c.id === f.id));
  const check = (list: FormField[]) => {
    const found = Object.fromEntries(list.flatMap((f) => { const p = answerProblem(f, of(f)); return p ? [[f.name, p]] : []; }));
    setErrors(found);
    return !Object.keys(found).length;
  };
  const next = async () => {
    if (!check(here)) return;
    if (page < pages.length - 1) { setPage(page + 1); return; }
    if (!check(fields)) return;
    setBusy(true); setError(null);
    try {
      const answers = Object.fromEntries(fields.flatMap((f) => { const v = of(f); return v === undefined ? [] : [[f.name, v]]; }));
      await api.post(respondPath, { response: { form: answers } });
      await onSent();
    } catch (e) {
      // The API has the last word, field by field.
      if (e instanceof ApiError && e.fields) {
        setErrors(e.fields);
        const first = pages.findIndex((p) => fields.some((f) => e.fields![f.name] && p.components.some((c) => c.id === f.id)));
        if (first >= 0) setPage(first);
      }
      setError(messageOf(e));
    } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: 14 }} testID="native-form">
      {pages.length > 1 && <Text variant="small" muted>{`Step ${page + 1} of ${pages.length}`}</Text>}
      {!!shown.title && <Text variant="heading">{shown.title}</Text>}
      {!!shown.description && <Text muted>{shown.description}</Text>}
      {page === 0 && !!form.config.description && <Text muted>{form.config.description}</Text>}
      {shown.components.map((c) => {
        const field = fields.find((f) => f.id === c.id);
        if (!field) return <Static key={c.id} component={c} />;
        return <Field key={c.id} field={field} value={of(field)} error={errors[field.name]} taskId={taskId} onChange={(v) => { setValues((all) => ({ ...all, [field.name]: v })); setErrors(({ [field.name]: _gone, ...rest }) => rest); }} />;
      })}
      {!!error && <Notice tone="danger">{error}</Notice>}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {page > 0 && <Button variant="outline" label="Back" onPress={() => { setErrors({}); setPage(page - 1); }} />}
        <View style={{ flex: 1 }}><Button full testID="form-next" label={page < pages.length - 1 ? 'Continue' : 'Send'} busy={busy} onPress={() => void next()} /></View>
      </View>
    </View>
  );
}

const initial = (f: FormField): unknown => (f.type === 'checkbox' ? f.config.defaultChecked === true : f.config.defaultValue ?? (f.type === 'range' ? f.config.min ?? 0 : undefined));

/** What is not a field: lines and texts. */
function Static({ component }: { component: Component }) {
  const { config = {} } = component;
  if (component.type === 'separator') return <View style={{ gap: 8 }}><Divider />{config.showTitle === true && !!config.title && <Text variant="heading">{String(config.title)}</Text>}</View>;
  if (component.type === 'richText') return <View style={{ gap: 4 }}>{!!config.label && <Text variant="label">{String(config.label)}</Text>}<Text>{String(config.content ?? '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()}</Text></View>;
  return null;
}

function Field({ field, value, onChange, error, taskId }: { field: FormField; value: unknown; onChange: (value: unknown) => void; error?: string; taskId: string }) {
  const { config } = field;
  const text = value === undefined || value === null ? '' : String(value);
  const help = typeof config.description === 'string' && config.description ? config.description : undefined;
  const common = { label: field.label, required: field.required, error, help, placeholder: typeof config.placeholder === 'string' ? config.placeholder : undefined, testID: `form-${field.name}` };
  switch (field.type) {
    case 'textarea': return <Input {...common} multiline value={text} onChangeText={onChange} />;
    case 'email': return <Input {...common} keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={text} onChangeText={onChange} />;
    case 'phone': return <Input {...common} keyboardType="phone-pad" autoComplete="tel" value={text} onChangeText={onChange} />;
    case 'url': return <Input {...common} keyboardType="url" autoCapitalize="none" value={text} onChangeText={onChange} />;
    case 'password': return <Input {...common} secureTextEntry autoCapitalize="none" value={text} onChangeText={onChange} />;
    case 'number': return <Input {...common} keyboardType="decimal-pad" value={text} onChangeText={(v) => onChange(v.replace(',', '.'))} />;
    case 'date': return <DateField {...common} value={text} onChange={onChange} />;
    case 'time': return <Input {...common} keyboardType="numbers-and-punctuation" placeholder="HH:MM" maxLength={5} value={text} onChangeText={onChange} />;
    case 'datetime': return <DateTime {...common} format={String(config.format ?? 'datetime')} value={text} onChange={onChange} />;
    case 'checkbox': return <Checkbox testID={`form-${field.name}`} label={String(config.text || field.label)} checked={value === true} onChange={onChange} error={error} />;
    case 'select': { const options = formOptions(field); return options ? <ChoiceInput {...common} options={options} value={text} onChange={onChange} /> : <Input {...common} value={text} onChangeText={onChange} />; }
    case 'radio': return <RadioCards label={field.label} required={field.required} error={error} fieldKey={field.name} options={formOptions(field) ?? []} value={text} onChange={onChange} />;
    case 'multiselect': return <Several field={field} value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} error={error} help={help} />;
    case 'rating': return <Rating field={field} value={Number(value) || 0} onChange={onChange} error={error} />;
    case 'range': return <Range field={field} value={Number(value) || 0} onChange={onChange} error={error} />;
    case 'file': case 'image': return <FileField label={field.label} required={field.required} error={error} help={help} taskId={taskId} fieldKey={`form.${field.name}`} onChange={onChange} />;
    default: return <Input {...common} value={text} onChangeText={onChange} />;
  }
}

function DateTime({ format, value, onChange, ...common }: { label: string; required: boolean; error?: string; help?: string; testID?: string; format: string; value: string; onChange: (value: string) => void }) {
  const [day, time] = [value.slice(0, 10), value.slice(11, 16)];
  const put = (d: string, h: string) => onChange(d && h ? `${d}T${h}` : d || h ? `${d}T${h}`.replace(/^T|T$/g, '') : '');
  if (format === 'time') return <Input {...common} keyboardType="numbers-and-punctuation" placeholder="HH:MM" maxLength={5} value={value} onChangeText={onChange} />;
  if (format === 'date') return <DateField {...common} value={value} onChange={onChange} />;
  return <View style={{ gap: 8 }}><DateField {...common} value={day} onChange={(d) => put(d, time)} /><Input label="Time" keyboardType="numbers-and-punctuation" placeholder="HH:MM" maxLength={5} value={time} onChangeText={(h) => put(day, h)} /></View>;
}

function Several({ field, value, onChange, error, help }: { field: FormField; value: string[]; onChange: (value: string[]) => void; error?: string; help?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label">{field.label}{!field.required && <Text variant="label" muted> (optional)</Text>}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(formOptions(field) ?? []).map((o) => { const on = value.includes(o.value); return (
          <Pressable key={o.value} testID={`form-${field.name}-${o.value}`} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 40, borderRadius: 20, borderWidth: 1, borderColor: on ? t.primary : t.border, backgroundColor: on ? t.primarySoft : t.card }}>
            {on && <Icon name="check" size={15} color={t.primary} />}<Text>{o.label}</Text>
          </Pressable>
        ); })}
      </View>
      {!!help && !error && <Text variant="small" muted>{help}</Text>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}

function Rating({ field, value, onChange, error }: { field: FormField; value: number; onChange: (value: number) => void; error?: string }) {
  const t = useTheme();
  const most = Number(field.config.maxRating) || 5;
  return (
    <View style={{ gap: 8 }} accessibilityLabel={field.label}>
      <Text variant="label">{field.label}{!field.required && <Text variant="label" muted> (optional)</Text>}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {Array.from({ length: most }, (_, i) => i + 1).map((n) => <Pressable key={n} testID={`form-${field.name}-${n}`} accessibilityRole="button" accessibilityLabel={`${n} of ${most}`} onPress={() => onChange(n)} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: n <= value ? t.primary : t.border, backgroundColor: n <= value ? t.primarySoft : t.card }}><Text>{String(n)}</Text></Pressable>)}
      </View>
      {field.config.showLabels === true && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text variant="small" muted>{String(field.config.lowLabel ?? '')}</Text><Text variant="small" muted>{String(field.config.highLabel ?? '')}</Text></View>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}

function Range({ field, value, onChange, error }: { field: FormField; value: number; onChange: (value: number) => void; error?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text variant="label">{field.label}</Text>{field.config.showValue !== false && <Text variant="label">{String(value)}</Text>}</View>
      <Slider testID={`form-${field.name}`} accessibilityLabel={field.label} minimumValue={Number(field.config.min) || 0} maximumValue={Number(field.config.max) || 100} step={Number(field.config.step) || 1} value={value} onValueChange={onChange} minimumTrackTintColor={t.primary} maximumTrackTintColor={t.border} thumbTintColor={t.primary} />
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}
