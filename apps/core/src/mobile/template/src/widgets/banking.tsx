import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { filterItems, useResolved } from '../lib/expressions';
import { appCurrency, dayLabel, formatAs } from '../lib/format';
import { useRuntime } from '../runtime/runtime';
import { mix, onColor, useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Badge, Button, Card, Divider, Empty, Row, Text } from '../ui/kit';
import { itemsOf, useItems, type WidgetProps } from './shared';

const TYPES: Record<string, { label: string; icon: string; color?: string }> = {
  current: { label: 'Current account', icon: 'wallet' }, savings: { label: 'Savings', icon: 'piggy-bank', color: '#227a5f' }, loan: { label: 'Loan', icon: 'landmark', color: '#272f4a' }, credit: { label: 'Credit', icon: 'credit-card', color: '#51318a' },
};

export function Accounts(props: WidgetProps) {
  const t = useTheme();
  const runtime = useRuntime();
  const { width } = useWindowDimensions();
  const accounts = useItems({ ...props, limit: undefined }, props.source || 'records:accounts');
  const order = Object.keys(TYPES);
  const sorted = [...(accounts ?? [])].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const cardWidth = sorted.length > 1 ? Math.min(320, width - 72) : undefined;
  return (
    <Card bare title={props.title} testID="accounts">
      {accounts && !sorted.length && <Card><Empty>No accounts yet.</Empty></Card>}
      <ScrollView horizontal={sorted.length > 1} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, flexGrow: 1 }}>
        {sorted.map((account) => {
          const type = TYPES[account.type] ?? TYPES.current;
          const background = type.color ?? t.primary;
          const color = onColor(background);
          return (
            <Pressable key={account.key} testID="account-card" accessibilityRole="button" disabled={!props.page} onPress={() => runtime.openPage(props.page, { key: String(account.key) })}
              style={({ pressed }) => ({ width: cardWidth, flexGrow: cardWidth ? 0 : 1, minHeight: 148, borderRadius: t.radius + 4, backgroundColor: background, padding: 18, justifyContent: 'space-between', overflow: 'hidden', opacity: pressed ? 0.92 : 1 })}>
              <View style={{ position: 'absolute', right: -44, top: -60, width: 160, height: 160, borderRadius: 80, backgroundColor: mix(background, '#ffffff', 0.12) }} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                <View style={{ flex: 1 }}><Text variant="heading" color={color} numberOfLines={1}>{account.name}</Text><Text variant="small" color={color} style={{ opacity: 0.8 }}>{type.label}{account.number ? ` · ${account.number}` : ''}{account.rate ? ` · ${account.rate}% AER` : ''}</Text></View>
                <Icon name={type.icon} color={color} size={22} />
              </View>
              <View>
                <Text variant="small" color={color} style={{ opacity: 0.75, textTransform: 'uppercase', letterSpacing: 1, fontSize: 10.5 }}>{account.type === 'loan' ? 'Outstanding' : 'Balance'}</Text>
                <Text variant="figure" color={color} testID="account-balance">{formatAs(account.balance ?? 0, 'money', account.currency ?? appCurrency())}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </Card>
  );
}

const CATEGORY: Record<string, string> = { groceries: 'shopping-cart', 'dining out': 'utensils', transport: 'train-front', shopping: 'shopping-bag', entertainment: 'clapperboard', health: 'heart-pulse', bills: 'receipt', income: 'banknote', salary: 'banknote', transfers: 'arrow-left-right', savings: 'piggy-bank', travel: 'plane', cash: 'wallet', loan: 'landmark', fees: 'percent', interest: 'trending-up' };

export function Transactions(props: WidgetProps) {
  const t = useTheme();
  const { scope } = props;
  const list = useResolved(async () => {
    const items = await filterItems(itemsOf(props.source || 'records:transactions', scope), props.filter, scope);
    const sorted = [...items].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
    return Number(props.limit) > 0 ? sorted.slice(0, Number(props.limit)) : sorted;
  }, [props.source, props.filter, props.limit, scope]);
  const nameOf = (key: string) => [...(scope.records?.accounts ?? []), ...(scope.records?.cards ?? [])].find((a: any) => a.key === key)?.name ?? '';
  const groups: Array<{ day: string; items: Array<Record<string, any>> }> = [];
  for (const tx of list ?? []) { const day = dayLabel(String(tx.date ?? '')); const last = groups.at(-1); if (last?.day === day) last.items.push(tx); else groups.push({ day, items: [tx] }); }
  return (
    <Card title={props.title} testID="transactions">
      {list && !list.length && <Empty>No transactions yet.</Empty>}
      {groups.map((g) => (
        <View key={g.day}>
          <Text variant="small" muted style={{ backgroundColor: t.subtle, paddingHorizontal: 16, paddingVertical: 6, textTransform: 'uppercase', letterSpacing: 0.6, fontSize: 11 }}>{g.day}</Text>
          {g.items.map((tx, i) => { const amount = Number(tx.amount) || 0; return (
            <View key={tx.key}>{i > 0 && <Divider />}
              <Row testID="transaction" icon={CATEGORY[String(tx.category ?? '').toLowerCase()] ?? 'circle-dollar-sign'} iconTone={amount > 0 ? 'success' : 'muted'} title={String(tx.description ?? '')}
                subtitle={[tx.category, props.showAccount ? nameOf(String(tx.account ?? '')) : null, tx.status === 'pending' ? 'Pending' : null].filter(Boolean).join(' · ')}
                value={<Text variant="label" color={amount > 0 ? t.success : t.text} style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>{amount > 0 ? '+' : ''}{formatAs(amount, 'money', tx.currency ?? appCurrency())}</Text>} />
            </View>
          ); })}
        </View>
      ))}
    </Card>
  );
}

export function PaymentCards(props: WidgetProps) {
  const t = useTheme();
  const runtime = useRuntime();
  const cards = useItems({ ...props, limit: undefined }, props.source || 'records:cards');
  return (
    <Card bare title={props.title} testID="payment-cards">
      {cards && !cards.length && <Card><Empty>No cards yet.</Empty></Card>}
      <View style={{ gap: 16 }}>
        {cards?.map((card) => {
          const background = card.type === 'credit' ? '#3b2a6d' : mix(t.primary, '#0b1020', 0.35);
          const frozen = card.status === 'frozen';
          const usable = card.status === 'active' || frozen;
          return (
            <Card key={card.key} style={{ padding: 14, gap: 14 }} testID="payment-card">
              <View style={{ aspectRatio: 1.586, borderRadius: 14, backgroundColor: background, padding: 18, justifyContent: 'space-between', overflow: 'hidden', opacity: frozen ? 0.55 : 1 }}>
                <View style={{ position: 'absolute', right: -50, top: -66, width: 190, height: 190, borderRadius: 95, backgroundColor: mix(background, '#ffffff', 0.12) }} />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text variant="label" color="#fff">{card.name}</Text><Text variant="heading" color="#fff" style={{ fontStyle: 'italic' }}>{String(card.network ?? '').toUpperCase()}</Text></View>
                <View style={{ width: 40, height: 28, borderRadius: 6, backgroundColor: '#e3c35a' }} />
                <View><Text color="#fff" style={{ fontSize: 17, letterSpacing: 2.5 }} testID="card-number">•••• •••• •••• {card.last4}</Text><View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}><Text variant="small" color="#fff" style={{ opacity: 0.85 }}>{card.holder}</Text><Text variant="small" color="#fff" style={{ opacity: 0.85 }}>{card.expiry}</Text></View></View>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <View style={{ gap: 3 }}><Badge label={frozen ? 'Frozen' : card.status === 'active' ? 'Active' : String(card.status ?? '')} tone={frozen ? 'primary' : card.status === 'active' ? 'success' : 'muted'} />{card.limit !== undefined && <Text variant="small" muted>Limit {formatAs(card.limit, 'money')} · available {formatAs(Number(card.limit) - (Number(card.balance) || 0), 'money')}</Text>}</View>
                {usable && <View style={{ flexDirection: 'row', gap: 8 }}>
                  {!!props.freezeJourney && <Button size="sm" variant="outline" icon={frozen ? 'sun' : 'snowflake'} label={frozen ? 'Unfreeze' : 'Freeze'} busy={runtime.starting === props.freezeJourney} onPress={() => void runtime.startJourney(props.freezeJourney, { card: String(card.key) })} />}
                  {!!props.lostJourney && <Button size="sm" variant="outline" icon="shield-alert" label="Report lost" busy={runtime.starting === props.lostJourney} onPress={() => void runtime.startJourney(props.lostJourney, { card: String(card.key) })} />}
                </View>}
              </View>
            </Card>
          );
        })}
      </View>
    </Card>
  );
}
