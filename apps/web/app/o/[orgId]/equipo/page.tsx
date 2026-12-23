'use client';
import { useCallback, useEffect, useState } from 'react';
import { canAssignRole, ROLE_LABELS, ROLES, type Member, type Role } from '@estancia/domain';
import { FormDialog, text } from '@/components/form';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

export default function Team() {
  const { orgId, data, allowed, farm, me, refresh } = useOrg();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<'invite' | 'archive' | Member | null>(null);
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const load = useCallback(
    () => api.members(orgId).then(setMembers, (e) => setProblem(messageOf(e))),
    [orgId],
  );
  useEffect(() => void load(), [load]);

  const roles = ROLES.filter((r) => canAssignRole(data.role, r));
  const farms = data.farms.filter((f) => f.status === 'active');
  const chosen = (d: FormData) => {
    const ids = d.getAll('farm').map(String);
    if (ids.length === 0) throw new Error('Elegí al menos un campo');
    return ids.length === farms.length ? null : ids;
  };
  const access = (role: Role, farmIds: string[] | null) => (
    <>
      <label>
        Rol
        <select name="role" defaultValue={role}>
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend className="label">Campos</legend>
        {farms.map((f) => (
          <label key={f.id} className="check">
            <input
              type="checkbox"
              name="farm"
              value={f.id}
              defaultChecked={farmIds === null || farmIds.includes(f.id)}
            />
            {f.name}
          </label>
        ))}
        <p className="hint">Con todos marcados, también verá los campos que agregues después.</p>
      </fieldset>
    </>
  );
  return (
    <>
      <div className="row between">
        <h1>Equipo</h1>
        {farms.length > 0 && (
          <button className="primary" onClick={() => setOpen('invite')}>
            Invitar a alguien
          </button>
        )}
      </div>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {link && (
        <div className="notice good stack">
          <p>
            Pasale este enlace a {link.email}. Sirve una vez, vence en 7 días y no se vuelve a
            mostrar.
          </p>
          <input
            readOnly
            value={link.url}
            aria-label="Enlace de invitación"
            onFocus={(e) => e.target.select()}
          />
        </div>
      )}
      <ul className="log">
        {members?.map((m) => (
          <li key={m.userId} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <div>
              <p>
                <strong>{m.name}</strong>
                {m.userId === me.id && ' (vos)'}
              </p>
              <p className="soft small">
                {ROLE_LABELS[m.role]}.{' '}
                {m.active
                  ? m.farmIds
                    ? data.farms
                        .filter((f) => m.farmIds!.includes(f.id))
                        .map((f) => f.name)
                        .join(', ')
                    : 'Todos los campos'
                  : 'Sin acceso'}
              </p>
            </div>
            {canAssignRole(data.role, m.role) && (
              <button className="plain" onClick={() => setOpen(m)}>
                Cambiar
              </button>
            )}
          </li>
        ))}
      </ul>
      {allowed('farm.archive') && farm && (
        <details>
          <summary>Administración excepcional</summary>
          <div className="stack">
            <p>
              Archivar {farm.name} lo deja fuera de uso. Su historia se conserva, pero no admite más
              movimientos.
            </p>
            <div>
              <button className="danger" onClick={() => setOpen('archive')}>
                Archivar {farm.name}
              </button>
            </div>
          </div>
        </details>
      )}
      {open === 'invite' && (
        <FormDialog
          title="Invitar a alguien"
          submit="Crear invitación"
          onClose={() => setOpen(null)}
          onSubmit={async (d) => {
            const email = text(d, 'email');
            const r = await api.invite(orgId, {
              email,
              role: text(d, 'role') as Role,
              farmIds: chosen(d),
            });
            // En el fragmento: no llega a los registros del servidor.
            setLink({ url: `${window.location.origin}/invitacion#${r.token}`, email });
          }}
        >
          <label>
            Correo
            <input name="email" type="email" required autoFocus />
          </label>
          {access('rider', null)}
        </FormDialog>
      )}
      {open !== null && typeof open === 'object' && (
        <FormDialog
          title={`Permisos de ${open.name}`}
          submit="Guardar permisos"
          onClose={() => setOpen(null)}
          onSubmit={async (d) => {
            await api.updateMember(orgId, open.userId, {
              role: text(d, 'role') as Role,
              farmIds: chosen(d),
              active: d.get('active') === 'on',
            });
            await Promise.all([load(), refresh()]);
          }}
        >
          {access(open.role, open.farmIds)}
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={open.active} />
            Puede ingresar
          </label>
        </FormDialog>
      )}
      {open === 'archive' && farm && (
        <FormDialog
          title={`Archivar ${farm.name}`}
          submit="Archivar campo"
          danger
          onClose={() => setOpen(null)}
          onSubmit={async (d) => {
            await api.archiveFarm(orgId, farm.id, {
              confirmName: text(d, 'name'),
              reason: text(d, 'reason'),
            });
            await refresh();
          }}
        >
          <label>
            Escribí el nombre del campo para confirmar
            <input name="name" required autoComplete="off" autoFocus />
          </label>
          <label>
            Motivo
            <input name="reason" required minLength={5} maxLength={300} />
          </label>
        </FormDialog>
      )}
    </>
  );
}
