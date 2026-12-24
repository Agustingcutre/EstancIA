import { migrate } from './migrations.ts';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) throw new Error('Falta MIGRATION_DATABASE_URL');
const applied = await migrate(url);
console.log(applied.length ? `Aplicadas: ${applied.join(', ')}` : 'Nada pendiente');
