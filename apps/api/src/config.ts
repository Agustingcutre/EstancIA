import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().int().default(8787),
    /** Dónde atiende. Con ingreso de desarrollo, sin decirlo, solo esta computadora. */
    HOST: z.string().optional(),
    DATABASE_URL: z.string().min(1),
    AUTH_MODE: z.enum(['dev', 'supabase']),
    AUTH_DEV_SECRET: z.string().min(32).optional(),
    SUPABASE_URL: z.url().optional(),
    /** Archivos: una carpeta del servidor, o un balde privado de Supabase. */
    FILES_DIR: z.string().optional(),
    FILES_BUCKET: z.string().optional(),
    SUPABASE_SERVICE_KEY: z.string().optional(),
    /** Firma los enlaces temporales. En desarrollo se usa la clave de ingreso. */
    FILES_SECRET: z.string().min(32).optional(),
    STT_URL: z.url().optional(),
    STT_API_KEY: z.string().optional(),
    STT_MODEL: z.string().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.AUTH_MODE === 'dev' && c.NODE_ENV === 'production')
      ctx.addIssue({ code: 'custom', message: 'AUTH_MODE=dev no se permite en producción' });
    if (c.AUTH_MODE === 'dev' && !c.AUTH_DEV_SECRET)
      ctx.addIssue({ code: 'custom', message: 'Falta AUTH_DEV_SECRET' });
    if ((c.FILES_DIR || c.FILES_BUCKET) && !c.FILES_SECRET && !c.AUTH_DEV_SECRET)
      ctx.addIssue({ code: 'custom', message: 'Falta FILES_SECRET' });
    if (c.FILES_BUCKET && !(c.SUPABASE_URL && c.SUPABASE_SERVICE_KEY))
      ctx.addIssue({ code: 'custom', message: 'Falta SUPABASE_URL o SUPABASE_SERVICE_KEY' });
    if (c.AUTH_MODE === 'supabase' && !c.SUPABASE_URL)
      ctx.addIssue({ code: 'custom', message: 'Falta SUPABASE_URL' });
  });
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: Record<string, string | undefined> = process.env): Config =>
  schema.parse(env);
/**
 * El ingreso de desarrollo no pide contraseña: abierto a la red, entraría cualquiera. Sin decir otra
 * cosa, atiende solo a esta computadora.
 */
export const listenOn = (c: Pick<Config, 'PORT' | 'HOST' | 'AUTH_MODE'>) => {
  const hostname = c.HOST ?? (c.AUTH_MODE === 'dev' ? '127.0.0.1' : undefined);
  return { port: c.PORT, ...(hostname ? { hostname } : {}) };
};
