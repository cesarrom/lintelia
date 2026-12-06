import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';
import { api, messageOf } from '../api/client';
import { definition as bundled, bundledVersion } from '../generated/definition';
import { config } from '../config';
import { resolveItemValue, type Scope } from '../lib/expressions';
import type { AppData, AppDefinition, JourneyState } from './types';

export type Routes = { Tabs: undefined; Page: { page: string; params?: Record<string, string> }; Journey: { caseId: string; presentation?: string; dismissible?: boolean }; Requests: undefined };

interface Runtime {
  /** The app as published (newer than the one compiled in, when the institution published since). */
  definition: AppDefinition;
  /** Pages are drawn from the published definition instead of the compiled screens. */
  newer: boolean;
  starting: string | null;
  openPage(page: string, params?: Record<string, string>): void;
  openCase(caseId: string, journey?: string | null): void;
  startJourney(journey: string, input?: Record<string, unknown>, presentation?: string): Promise<void>;
  refresh(): void;
}
const Context = createContext<Runtime | null>(null);

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [starting, setStarting] = useState<string | null>(null);
  // The institution publishes, the app follows: content and pages change without a new release in the stores.
  const { data: published } = useQuery({
    queryKey: ['app'], enabled: config.followPublished, staleTime: 5 * 60_000,
    queryFn: () => api.get<{ available: boolean; version?: number; definition?: AppDefinition }>('/me/app'),
  });
  const newer = !!published?.definition && (published.version ?? 0) > bundledVersion;

  // Back from the background: what is on screen may be old.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void queryClient.invalidateQueries(); });
    return () => subscription.remove();
  }, [queryClient]);

  const value = useMemo<Omit<Runtime, 'openPage' | 'openCase' | 'startJourney'> & { setStarting: typeof setStarting }>(() => ({
    definition: newer ? published!.definition! : bundled, newer, starting, setStarting,
    refresh: () => { void queryClient.invalidateQueries({ queryKey: ['data'] }); },
  }), [newer, published, starting, queryClient]);
  return <Context.Provider value={value as unknown as Runtime}>{children}</Context.Provider>;
}

export function useRuntime(): Runtime {
  const base = useContext(Context) as (Runtime & { setStarting: (key: string | null) => void }) | null;
  const navigation = useNavigation<NavigationProp<Routes>>();
  const queryClient = useQueryClient();
  if (!base) throw new Error('RuntimeProvider is missing');
  const { definition } = base;
  const presentationOf = (journey?: string | null, wanted?: string) => {
    const own = journey ? definition.journeys[journey]?.presentation : undefined;
    return { presentation: wanted || own?.mode || 'page', dismissible: own?.dismissible !== false };
  };
  return {
    ...base,
    openPage: (page, params) => {
      if (page === '__requests') navigation.navigate('Requests');
      else navigation.navigate('Page', { page, params });
    },
    openCase: (caseId, journey) => navigation.navigate('Journey', { caseId, ...presentationOf(journey) }),
    startJourney: async (journey, input, presentation) => {
      base.setStarting(journey);
      try {
        const state = await api.post<JourneyState>(`/me/app/journeys/${journey}/start`, { input: input ?? {} });
        queryClient.setQueryData(['journey', state.case.id], state);
        navigation.navigate('Journey', { caseId: state.case.id, ...presentationOf(journey, presentation) });
      } catch (error) {
        if (Platform.OS === 'web') globalThis.alert?.(messageOf(error)); else Alert.alert('Not possible right now', messageOf(error));
      } finally { base.setStarting(null); }
    },
  };
}

/** Data a page reads, always decided by the API for the signed-in client. */
export function useAppData(sources: string[]) {
  const sorted = [...new Set(['me', ...sources])].sort();
  return useQuery({ queryKey: ['data', ...sorted], queryFn: () => api.post<AppData>('/me/app/data', { sources: sorted }), refetchInterval: 20_000 });
}
export const scopeOf = (data: AppData | undefined, params: Record<string, string> = {}): Scope => ({ ...(data ?? {}), records: data?.records ?? {}, params });

export interface LinkProps { journey?: string; presentation?: string; input?: Record<string, unknown>; page?: string; params?: Record<string, unknown>; url?: string }
/** What a press does: start a journey (inputs may use the item), open a page (with parameters) or a web address. */
export function useLink() {
  const runtime = useRuntime();
  const resolveMap = async (map: Record<string, unknown> | undefined, item: unknown, scope: Scope) => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(map ?? {})) { const v = await resolveItemValue(value, item, scope); if (v !== undefined && v !== null) out[key] = String(v); }
    return out;
  };
  return {
    starting: runtime.starting,
    has: (link: LinkProps) => !!(link.journey || link.page || link.url),
    go: async (link: LinkProps, item: unknown, scope: Scope) => {
      if (link.journey) return runtime.startJourney(link.journey, await resolveMap(link.input, item, scope), link.presentation);
      if (link.page) return runtime.openPage(link.page, await resolveMap(link.params, item, scope));
      if (link.url && /^https:\/\//.test(link.url)) await Linking.openURL(link.url);
    },
  };
}
