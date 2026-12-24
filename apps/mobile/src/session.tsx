import { randomUUID } from 'expo-crypto';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { createClient, type ApiClient } from '@estancia/api-client';
import type { Channel, CommandBody, Farm, Me, Snapshot } from '@estancia/domain';
import {
  OfflineStore,
  type QueuedCommand,
  type SqlDriver,
  type StockLine,
  type SyncOutcome,
} from '@estancia/sync';
import { openDatabase } from './database';
import * as reminders from './reminders';
import { secure } from './secure';

const SESSION = 'estancia.session';
/** Hay una sola sesión por instalación. El llavero es la copia durable. */
let token: string | null = null;
const api: ApiClient = createClient({
  baseUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
  client: 'mobile',
  token: () => token,
  timeoutMs: 15_000,
});

interface Saved {
  token: string;
  me: Me;
  orgId: string | null;
  farmId: string | null;
}
interface View {
  /** Lo que confirmó el servidor más lo cargado acá que todavía no se envió. */
  snapshot: Snapshot | null;
  savedAt: string | null;
  queue: QueuedCommand[];
  stock: StockLine[];
}
const EMPTY: View = { snapshot: null, savedAt: null, queue: [], stock: [] };

interface SessionValue {
  phase: 'loading' | 'broken' | 'signed_out' | 'ready';
  problem: string | null;
  api: ApiClient;
  saved: Saved | null;
  view: View;
  farm: Farm | null;
  status: SyncOutcome | 'syncing';
  signIn: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  choose: (change: { orgId?: string; farmId?: string }) => Promise<void>;
  enqueue: (command: CommandBody, summary: string, channel?: Channel) => Promise<void>;
  sync: () => Promise<void>;
  retry: (id: string) => Promise<void>;
  discard: (id: string) => Promise<void>;
}
const Context = createContext<SessionValue | null>(null);
export function useSession() {
  const v = useContext(Context);
  if (!v) throw new Error('useSession fuera de SessionProvider');
  return v;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<SessionValue['phase']>('loading');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [db, setDb] = useState<SqlDriver | null>(null);
  const [view, setView] = useState<View>(EMPTY);
  const [status, setStatus] = useState<SessionValue['status']>('syncing');

  const persist = useCallback(async (next: Saved | null) => {
    token = next?.token ?? null;
    if (next) await secure.set(SESSION, JSON.stringify(next));
    else await secure.remove(SESSION);
    setSaved(next);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        setDb(await openDatabase());
        const raw = await secure.get(SESSION);
        if (raw) {
          const s = JSON.parse(raw) as Saved;
          token = s.token;
          setSaved(s);
        }
        setPhase(raw ? 'ready' : 'signed_out');
      } catch (e) {
        setProblem(e instanceof Error ? e.message : 'No se pudo abrir la base del teléfono');
        setPhase('broken');
      }
    })();
  }, []);

  const userId = saved?.me.id;
  const orgId = saved?.orgId;
  const store = useMemo(
    () =>
      db && userId && orgId
        ? new OfflineStore({ db, api, userId, orgId, newId: randomUUID })
        : null,
    [db, userId, orgId],
  );

  const reload = useCallback(async () => {
    if (!store) return setView(EMPTY);
    const snap = await store.snapshot();
    setView({
      snapshot: await store.projected(),
      savedAt: snap?.savedAt ?? null,
      queue: await store.queue(),
      stock: await store.stock(),
    });
  }, [store]);
  const sync = useCallback(async () => {
    if (!store) return;
    setStatus('syncing');
    const outcome = await store.sync();
    await reload();
    setStatus(outcome);
  }, [store, reload]);

  useEffect(() => {
    if (!store) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    void store
      .open()
      .then(reload)
      .then(sync)
      .then(() => {
        timer = setInterval(() => void sync(), 30_000);
      });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [store, reload, sync]);

  // Los avisos se rehacen cada vez que cambia el calendario, también sin señal.
  const tasks = view.snapshot?.tasks;
  useEffect(() => {
    if (tasks && userId) void reminders.schedule(tasks, userId).catch(() => {});
  }, [tasks, userId]);

  const farms = view.snapshot?.farms.filter((f) => f.status === 'active') ?? [];
  const value: SessionValue = {
    phase,
    problem,
    api,
    saved,
    view,
    status,
    sync,
    farm: farms.find((f) => f.id === saved?.farmId) ?? farms[0] ?? null,
    signIn: async (email) => {
      const { token: t } = await api.devLogin(email);
      token = t;
      const me = await api.me();
      const orgs = me.organizations;
      const keep =
        saved?.me.id === me.id && orgs.some((o) => o.id === saved.orgId) ? saved.orgId : null;
      await persist({
        token: t,
        me,
        orgId: keep ?? (orgs.length === 1 ? orgs[0]!.id : null),
        farmId: saved?.farmId ?? null,
      });
      setPhase('ready');
      if (keep) void sync();
    },
    signOut: async () => {
      await store?.purge();
      await reminders.clear();
      await persist(null);
      setView(EMPTY);
      setPhase('signed_out');
    },
    choose: async (change) => {
      if (saved) await persist({ ...saved, ...change });
    },
    enqueue: async (command, summary, channel) => {
      if (!store) throw new Error('Elegí una organización primero');
      await store.enqueue(command, summary, channel);
      await reload();
      void sync();
    },
    retry: async (id) => {
      await store?.retry(id);
      await sync();
    },
    discard: async (id) => {
      await store?.discard(id);
      await reload();
    },
  };
  return <Context value={value}>{children}</Context>;
}
