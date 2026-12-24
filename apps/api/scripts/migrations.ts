import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const dir = new URL('../migrations/', import.meta.url);

/** Aplica las migraciones pendientes, cada una en su transacción. Frena si una ya aplicada cambió. */
export async function migrate(connectionString: string): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('select pg_advisory_lock(727001)');
    await client.query(
      'create table if not exists public.estancia_migration (name text primary key, hash text not null, applied_at timestamptz not null default now())',
    );
    const done = new Map<string, string>(
      (await client.query('select name, hash from public.estancia_migration')).rows.map((r) => [
        r.name,
        r.hash,
      ]),
    );
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      const body = await readFile(new URL(name, dir), 'utf8');
      const hash = createHash('sha256').update(body).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== hash)
          throw new Error(`La migración ${name} cambió después de aplicarse`);
        continue;
      }
      await client.query('begin');
      try {
        await client.query(body);
        await client.query('insert into public.estancia_migration (name, hash) values ($1, $2)', [
          name,
          hash,
        ]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`Falló ${name}`, { cause: error });
      }
      applied.push(name);
    }
  } finally {
    await client.end();
  }
  return applied;
}
