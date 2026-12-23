import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().int().default(8787),
    DATABASE_URL: z.string().min(1),
    AUTH_MODE: z.enum(['dev', 'supabase']),
    AUTH_DEV_SECRET: z.string().min(32).optional(),
    SUPABASE_URL: z.url().optional(),
    STT_URL: z.url().optional(),
    STT_API_KEY: z.string().optional(),
    STT_MODEL: z.string().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.AUTH_MODE === 'dev' && c.NODE_ENV === 'production')
      ctx.addIssue({ code: 'custom', message: 'AUTH_MODE=dev no se permite en producción' });
    if (c.AUTH_MODE === 'dev' && !c.AUTH_DEV_SECRET)
      ctx.addIssue({ code: 'custom', message: 'Falta AUTH_DEV_SECRET' });
    if (c.AUTH_MODE === 'supabase' && !c.SUPABASE_URL)
      ctx.addIssue({ code: 'custom', message: 'Falta SUPABASE_URL' });
  });
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: Record<string, string | undefined> = process.env): Config =>
  schema.parse(env);
