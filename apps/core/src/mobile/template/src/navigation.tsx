import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigation, type NavigationProp } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Pressable, ScrollView, View } from 'react-native';
import { onSignOut, useSession } from './api/session';
import { institution } from './generated/definition';
import { evaluate, useResolved } from './lib/expressions';
import { PAGES } from './pages';
import { DynamicPage } from './runtime/Page';
import { forgetDevice, NotificationListener } from './runtime/Notifications';
import { RuntimeProvider, scopeOf, useAppData, useRuntime, type Routes } from './runtime/runtime';
import { ConsentGate } from './screens/ConsentGate';
import { JourneyScreen } from './screens/JourneyScreen';
import { RequestsScreen } from './screens/RequestsScreen';
import { SignInScreen } from './screens/SignInScreen';
import { useTheme } from './theme';
import { Icon } from './ui/Icon';
import { Card, Divider, Loading, Row } from './ui/kit';

onSignOut(forgetDevice);

const Stack = createNativeStackNavigator<Routes>();
const Tabs = createBottomTabNavigator();

/** A page of the app: the compiled screen, or the published definition when it is newer than this build. */
function PageView({ name, params }: { name: string; params?: Record<string, string> }) {
  const { newer } = useRuntime();
  const Compiled = newer ? undefined : PAGES[name];
  return Compiled ? <Compiled params={params} /> : <DynamicPage name={name} params={params} />;
}

const recordsIn = (rules: Array<string | undefined>) => [...new Set(rules.flatMap((r) => [...(r ?? '').matchAll(/records\.([a-z][a-z0-9_-]*)/g)].map((m) => `records:${m[1]}`)))];

function useNavigationItems() {
  const { definition } = useRuntime();
  const { data } = useAppData(['notifications', ...recordsIn(definition.navigation.map((n) => n.visibleIf))]);
  const scope = scopeOf(data);
  const visible = useResolved(async () => Promise.all(definition.navigation.map(async (n) => (n.visibleIf?.trim() ? Boolean(await evaluate(n.visibleIf, scope, scope)) : true))), [definition.navigation, scope]);
  return { items: definition.navigation.filter((n, i) => (visible ? visible[i] : !n.visibleIf)), unread: (data?.notifications ?? []).filter((n) => !n.read).length };
}

function MoreScreen({ pages }: { pages: Array<{ page: string; label: string; icon?: string }> }) {
  const t = useTheme();
  const { signOut } = useSession();
  const { openPage } = useRuntime();
  return (
    <ScrollView style={{ backgroundColor: t.canvas }} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Card>{pages.map((p, i) => <View key={p.page}>{i > 0 && <Divider />}<Row icon={p.icon || 'circle'} title={p.label} chevron testID={`more-${p.page}`} onPress={() => openPage(p.page)} /></View>)}</Card>
      <Card><Row icon="log-out" iconTone="muted" title="Sign out" onPress={signOut} testID="more-sign-out" /></Card>
    </ScrollView>
  );
}

function HeaderBell({ unread }: { unread: number }) {
  const t = useTheme();
  const navigation = useNavigation<NavigationProp<Routes>>();
  return (
    <Pressable testID="open-requests" accessibilityRole="button" accessibilityLabel={unread ? `Waiting for you, ${unread} unread` : 'Waiting for you'} hitSlop={10} style={{ paddingRight: 16 }} onPress={() => navigation.navigate('Requests')}>
      <Icon name="bell" size={21} color={unread ? t.primary : t.muted} />
      {unread > 0 && <View style={{ position: 'absolute', right: 13, top: -2, width: 9, height: 9, borderRadius: 5, backgroundColor: t.danger }} />}
    </Pressable>
  );
}

function TabsScreen() {
  const t = useTheme();
  const { definition } = useRuntime();
  const { items, unread } = useNavigationItems();
  const tabs = items.slice(0, items.length > 5 ? 4 : 5);
  const more = items.slice(tabs.length);
  const brand = definition.theme?.header === 'brand';
  return (
    <Tabs.Navigator screenOptions={{
      headerTitle: institution.name, headerRight: () => <HeaderBell unread={unread} />, headerShadowVisible: false, headerStyle: { backgroundColor: brand ? t.primary : t.canvas }, headerTintColor: brand ? t.onPrimary : t.text, headerTitleStyle: { fontWeight: '700', fontFamily: t.font },
      tabBarActiveTintColor: t.primary, tabBarInactiveTintColor: t.muted, tabBarStyle: { backgroundColor: t.card, borderTopColor: t.border }, tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
    }}>
      {tabs.map((item) => <Tabs.Screen key={item.page} name={item.page} options={{ title: item.label, headerTitle: institution.name, tabBarButtonTestID: `tab-${item.page}`, tabBarIcon: ({ color, size }) => <Icon name={item.icon || 'circle'} color={color} size={size - 2} /> }}>{() => <PageView name={item.page} />}</Tabs.Screen>)}
      {more.length > 0 && <Tabs.Screen name="__more" options={{ title: 'More', headerTitle: institution.name, tabBarButtonTestID: 'tab-more', tabBarIcon: ({ color, size }) => <Icon name="ellipsis" color={color} size={size - 2} /> }}>{() => <MoreScreen pages={more} />}</Tabs.Screen>}
      {!items.length && <Tabs.Screen name={definition.home} options={{ title: 'Home' }}>{() => <PageView name={definition.home} />}</Tabs.Screen>}
    </Tabs.Navigator>
  );
}

export function Navigation() {
  const t = useTheme();
  const { ready, session } = useSession();
  if (!ready) return <View style={{ flex: 1, backgroundColor: t.canvas, justifyContent: 'center' }}><Loading /></View>;
  if (!session) return <SignInScreen />;
  const base = t.dark ? DarkTheme : DefaultTheme;
  return (
    <RuntimeProvider key={session.user.userId}>
      <NavigationContainer theme={{ ...base, colors: { ...base.colors, primary: t.primary, background: t.canvas, card: t.card, text: t.text, border: t.border } }}>
        <Stack.Navigator screenOptions={{ headerTintColor: t.primary, headerTitleStyle: { color: t.text, fontFamily: t.font }, headerStyle: { backgroundColor: t.canvas }, headerShadowVisible: false, headerBackTitle: 'Back' }}>
          <Stack.Screen name="Tabs" options={{ headerShown: false }}>{() => <ConsentGate><TabsScreen /></ConsentGate>}</Stack.Screen>
          <Stack.Screen name="Page" options={{ title: '' }}>{({ route }) => <PageView name={route.params.page} params={route.params.params} />}</Stack.Screen>
          <Stack.Screen name="Journey" options={({ route }) => ({ headerShown: false, presentation: route.params.presentation === 'fullscreen' ? 'fullScreenModal' : route.params.presentation === 'dialog' || route.params.presentation === 'sheet' ? 'modal' : 'card', gestureEnabled: route.params.dismissible !== false })}>{({ route }) => <JourneyScreen caseId={route.params.caseId} dismissible={route.params.dismissible} />}</Stack.Screen>
          <Stack.Screen name="Requests" options={{ title: '' }}>{() => <RequestsScreen />}</Stack.Screen>
        </Stack.Navigator>
        <NotificationListener />
      </NavigationContainer>
    </RuntimeProvider>
  );
}
