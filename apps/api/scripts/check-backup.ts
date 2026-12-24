import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';

/**
 * Ensaya una restauración: copia la base, la levanta en otra nueva y compara todo. Una copia que
 * nunca se restauró no es una copia. No toca la base original y borra solo la que creó.
 */
const { ADMIN_DATABASE_URL: admin, MIGRATION_DATABASE_URL: source } = process.env;
if (!admin || !source) throw new Error('Faltan ADMIN_DATABASE_URL o MIGRATION_DATABASE_URL');

const run = promisify(execFile);
const name = `estancia_ensayo_${Date.now()}`;
const target = new URL(source);
target.pathname = `/${name}`;
const folder = await mkdtemp(join(tmpdir(), 'estancia-copia-'));
const file = join(folder, 'base.dump');
const server = new pg.Client({ connectionString: admin });

async function connected<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
/** Cuántas filas, y una huella de su contenido sin importar el orden. */
const contents = (c: pg.Client) => async () => {
  const { rows } = await c.query<{ t: string }>(
    `select format('%I.%I', schemaname, tablename) as t from pg_tables
      where schemaname = 'app' or (schemaname = 'public' and tablename = 'estancia_migration') order by 1`,
  );
  const all: Record<string, string> = {};
  for (const { t } of rows) {
    const r = await c.query<{ s: string }>(
      `select count(*) || ' filas, huella ' || coalesce(sum(hashtextextended(x::text, 0)), 0) as s from ${t} x`,
    );
    all[t] = r.rows[0]!.s;
  }
  return all;
};
/** Lo que protege los datos también tiene que volver: reglas por fila, permisos y disparadores. */
const guards = (c: pg.Client) => async () => {
  const { rows } = await c.query<{ k: string }>(`
    select 'política ' || tablename || '.' || policyname || ' ' || coalesce(qual, '') || coalesce(with_check, '') as k
      from pg_policies where schemaname = 'app'
    union all select 'protegida ' || relname from pg_class
      where relnamespace = 'app'::regnamespace and relkind = 'r' and relrowsecurity
    union all select 'permiso ' || table_name || '.' || column_name || ' ' || privilege_type
      from information_schema.column_privileges where table_schema = 'app' and grantee = 'estancia_app'
    union all select 'disparador ' || tgrelid::regclass || '.' || tgname from pg_trigger t
      join pg_class r on r.oid = t.tgrelid where not tgisinternal and r.relnamespace = 'app'::regnamespace
    union all select 'función ' || p.oid::regprocedure || ' ' || md5(p.prosrc) || ' ' ||
        has_function_privilege('estancia_app', p.oid, 'execute')
      from pg_proc p where pronamespace = 'app'::regnamespace
    order by 1`);
  return rows.map((r) => r.k);
};

await server.connect();
let created = false;
try {
  const before = await connected(source, async (c) => {
    const all = await contents(c)();
    return { all, guards: await guards(c)() };
  });
  let started = performance.now();
  await run('pg_dump', ['--format=custom', '--no-owner', `--file=${file}`, source]);
  const { size } = await stat(file);
  console.log(
    `Copia: ${(size / 1024 ** 2).toFixed(1)} MB en ${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
  await server.query(`create database ${pg.escapeIdentifier(name)}`);
  created = true;
  started = performance.now();
  await run('pg_restore', [...['--no-owner', '--exit-on-error', `--dbname=${target.href}`], file]);
  console.log(`Restauración: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  const after = await connected(target.href, async (c) => {
    const all = await contents(c)();
    return { all, guards: await guards(c)() };
  });
  const wrong = [
    ...Object.keys({ ...before.all, ...after.all })
      .filter((t) => before.all[t] !== after.all[t])
      .map((t) => `${t}: ${before.all[t] ?? 'no estaba'} → ${after.all[t] ?? 'falta'}`),
    ...before.guards.filter((g) => !after.guards.includes(g)).map((g) => `Falta: ${g}`),
    ...after.guards.filter((g) => !before.guards.includes(g)).map((g) => `Sobra: ${g}`),
  ];
  if (wrong.length > 0)
    throw new Error(
      `La copia no quedó igual (si alguien usó la base durante el ensayo, repetilo sin uso):\n${wrong.join('\n')}`,
    );
  console.log(
    `Igual: ${Object.keys(after.all).length} tablas y ${after.guards.length} protecciones comparadas`,
  );
} finally {
  if (created) await server.query(`drop database ${pg.escapeIdentifier(name)}`);
  await server.end();
  await rm(folder, { recursive: true });
}
