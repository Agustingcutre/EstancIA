'use client';
import Link from 'next/link';
import { dryPaddocks } from '@estancia/domain';
import { useOrg } from '@/lib/org';

/** Hacienda en un potrero donde no anda ninguna aguada. Es lo más urgente que puede mostrar Hoy. */
export function DryAlert() {
  const { data, farm, orgId, allowed } = useOrg();
  if (!farm || !allowed('machine.read')) return null;
  const dry = dryPaddocks(
    data.machines.filter((m) => m.farmId === farm.id),
    data.cattle.filter((c) => c.farmId === farm.id),
  );
  return dry.map((d) => (
    <div key={d.paddockId} className="notice error row between" role="alert">
      <span>
        {d.heads} cabezas sin aguada en {data.paddocks.find((p) => p.id === d.paddockId)?.name}: no
        anda {d.names.join(' ni ')}.
      </span>
      <Link href={`/o/${orgId}/maquinaria`}>Ver aguadas</Link>
    </div>
  ));
}
