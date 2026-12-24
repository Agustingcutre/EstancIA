'use client';
import { Gate } from '@/components/brand';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { ApiError } from '@estancia/api-client';
import {
  can,
  type Farm,
  type Item,
  type Me,
  type Permission,
  type Snapshot,
  type Warehouse,
} from '@estancia/domain';
import { api, messageOf } from './api';

interface OrgValue {
  me: Me;
  orgId: string;
  isDemo: boolean;
  data: Snapshot;
  farm: Farm | null;
  setFarm: (id: string) => void;
  allowed: (p: Permission) => boolean;
  refresh: () => Promise<void>;
  /** Depósitos del campo elegido. */
  warehouses: Warehouse[];
  forages: Item[];
}
const Context = createContext<OrgValue | null>(null);
export function useOrg() {
  const value = useContext(Context);
  if (!value) throw new Error('useOrg fuera de OrgProvider');
  return value;
}

export function OrgProvider({ orgId, children }: { orgId: string; children: ReactNode }) {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [data, setData] = useState<Snapshot | null>(null);
  const [farmId, setFarmId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await api.sync(orgId);
      setData(r.snapshot);
      setProblem(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) router.replace('/ingresar');
      else setProblem(messageOf(error));
    }
  }, [orgId, router]);

  useEffect(() => {
    api.me().then(setMe, () => {});
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la carga inicial es asíncrona
    void refresh();
    setFarmId(localStorage.getItem(`campo:${orgId}`));
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [orgId, refresh]);

  const value = useMemo<OrgValue | null>(() => {
    if (!me || !data) return null;
    const active = data.farms.filter((f) => f.status === 'active');
    const farm = active.find((f) => f.id === farmId) ?? active[0] ?? null;
    return {
      me,
      orgId,
      isDemo: me.organizations.find((o) => o.id === orgId)?.isDemo ?? false,
      data,
      farm,
      setFarm: (id) => {
        localStorage.setItem(`campo:${orgId}`, id);
        setFarmId(id);
      },
      allowed: (p) => can(data.role, p),
      refresh,
      warehouses: data.warehouses.filter((w) => w.farmId === farm?.id),
      forages: data.items.filter((i) => i.kind === 'forage'),
    };
  }, [me, data, farmId, orgId, refresh]);

  if (!value)
    return (
      <Gate>
        {problem ? (
          <div className="stack">
            <p className="notice error" role="alert">
              {problem}
            </p>
            <div className="row">
              <button className="primary" onClick={() => void refresh()}>
                Reintentar
              </button>
              <a className="button" href="/">
                Ir al inicio
              </a>
            </div>
          </div>
        ) : (
          <p className="soft" role="status">
            Cargando el campo…
          </p>
        )}
      </Gate>
    );
  return (
    <Context value={value}>
      {problem && (
        <p className="notice error" role="alert">
          {problem}. Lo que ves puede estar desactualizado.
        </p>
      )}
      {children}
    </Context>
  );
}
