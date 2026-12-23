import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { migrate } from '../scripts/migrations.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    apiUrl: string;
    ownerUrl: string;
  }
}

/** Base nueva en cada corrida: también prueba que las migraciones funcionan desde cero. */
export default async function setup(project: TestProject) {
  const admin = new URL(
    process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres',
  );
  const name = `estancia_test_${process.pid}`;
  const run = async (sql: string) => {
    const c = new pg.Client({ connectionString: admin.href });
    await c.connect();
    await c.query(sql).finally(() => c.end());
  };
  await run(`create database ${name}`);
  const owner = new URL(admin);
  owner.pathname = `/${name}`;
  await migrate(owner.href);
  await run(`create role ${name} login password 'test' in role estancia_app`);
  const api = new URL(owner);
  api.username = name;
  api.password = 'test';
  project.provide('apiUrl', api.href);
  project.provide('ownerUrl', owner.href);
  return async () => {
    await run(`drop database ${name} with (force)`);
    await run(`drop role ${name}`);
  };
}
