import pg from 'pg';
import { migrate } from './migrations.ts';

/** Crea la base y el usuario de la API para trabajo local. No borra una base existente. */
const { ADMIN_DATABASE_URL: admin, MIGRATION_DATABASE_URL: owner, DATABASE_URL: api } = process.env;
if (!admin || !owner || !api)
  throw new Error('Faltan ADMIN_DATABASE_URL, MIGRATION_DATABASE_URL o DATABASE_URL');
if (process.env.NODE_ENV === 'production')
  throw new Error('Este comando es solo para trabajo local');

const target = new URL(owner).pathname.slice(1);
const login = new URL(api);
const client = new pg.Client({ connectionString: admin });
await client.connect();
const id = pg.escapeIdentifier;
const exists = await client.query('select 1 from pg_database where datname = $1', [target]);
if (exists.rowCount === 0) await client.query(`create database ${id(target)}`);
await client.end();
console.log(await migrate(owner));

const db = new pg.Client({ connectionString: owner });
await db.connect();
const role = await db.query('select 1 from pg_roles where rolname = $1', [login.username]);
if (role.rowCount === 0)
  await db.query(
    `create role ${id(login.username)} login password ${pg.escapeLiteral(decodeURIComponent(login.password))} in role estancia_app`,
  );
await db.end();
console.log(`Base ${target} lista`);
