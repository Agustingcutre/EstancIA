'use client';
import { Brand, Gate } from '@/components/brand';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@estancia/api-client';
import { ROLE_LABELS, type Me } from '@estancia/domain';
import { api, messageOf } from '@/lib/api';

export default function Start() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    api.me().then(
      (m) => {
        if (m.organizations.length === 0) router.replace('/empezar');
        else if (m.organizations.length === 1) router.replace(`/o/${m.organizations[0]!.id}`);
        else setMe(m);
      },
      (e) =>
        e instanceof ApiError && e.status === 401
          ? router.replace('/ingresar')
          : setProblem(messageOf(e)),
    );
  }, [router]);
  return (
    <Gate>
      <div className="stack">
        <Brand />
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        {!me && !problem && (
          <p className="soft" role="status">
            Cargando…
          </p>
        )}
        {me && (
          <>
            <h1>¿Con cuál trabajás hoy?</h1>
            {me.organizations.map((o) => (
              <Link key={o.id} className="button" href={`/o/${o.id}`}>
                {o.name} ({ROLE_LABELS[o.role]})
              </Link>
            ))}
            <Link href="/empezar">Crear otra organización</Link>
          </>
        )}
      </div>
    </Gate>
  );
}
