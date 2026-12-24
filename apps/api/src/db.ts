import { and, eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { can, DomainError, type Channel, type Permission, type Role } from '@estancia/domain';
import * as t from './schema.ts';

export type Tx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

export interface TenantContext {
  tx: Tx;
  userId: string;
  orgId: string;
  role: Role;
  farmIds: string[] | null;
  require(permission: Permission): void;
  /** Bloquea la organización: a partir de acá los cambios van en orden. */
  lock(): Promise<void>;
  /** Agrega el evento de auditoría y sube la revisión. Toda escritura termina acá. */
  record(event: {
    type: string;
    summary: string;
    payload: unknown;
    farmId?: string | null;
    channel: Channel;
    commandId?: string;
  }): Promise<string>;
}

export class Database {
  readonly pool: pg.Pool;
  readonly #db: NodePgDatabase;
  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 10 });
    this.#db = drizzle(this.pool);
  }

  close = () => this.pool.end();

  /** Emite los avisos del calendario que correspondan a la fecha de cada campo. */
  async raiseAlerts(now = new Date()): Promise<number> {
    const r = await this.pool.query<{ n: number }>('select app.raise_alerts($1) as n', [now]);
    return r.rows[0]!.n;
  }

  async ensureUser(subject: string, email: string, name: string): Promise<string> {
    const r = await this.#db.execute<{ id: string }>(
      sql`select app.ensure_user(${subject}, ${email}, ${name}) as id`,
    );
    return r.rows[0]!.id;
  }

  asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.#db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  asMember<T>(
    userId: string,
    orgId: string,
    fn: (ctx: TenantContext) => Promise<T>,
    isolationLevel: 'read committed' | 'repeatable read' = 'read committed',
  ): Promise<T> {
    return this.#db.transaction(
      async (tx) => {
        await tx.execute(
          sql`select set_config('app.user_id', ${userId}, true), set_config('app.org_id', ${orgId}, true)`,
        );
        const [m] = await tx
          .select()
          .from(t.membership)
          .where(
            and(
              eq(t.membership.orgId, orgId),
              eq(t.membership.userId, userId),
              eq(t.membership.active, true),
            ),
          );
        // Mismo mensaje exista o no: no se revela qué organizaciones hay.
        if (!m) throw new DomainError('forbidden', 'No tenés acceso a esta organización');
        const ctx: TenantContext = {
          tx,
          userId,
          orgId,
          role: m.role,
          farmIds: m.farmIds,
          require(permission) {
            if (!can(m.role, permission))
              throw new DomainError(
                'forbidden',
                'Tu rol no permite hacer esto. Pedíselo a quien administra la organización.',
              );
          },
          async lock() {
            await tx.execute(sql`select 1 from app.organization where id = ${orgId} for update`);
          },
          async record(event) {
            const [org] = await tx
              .update(t.organization)
              .set({ revision: sql`${t.organization.revision} + 1` })
              .where(eq(t.organization.id, orgId))
              .returning({ revision: t.organization.revision });
            const [row] = await tx
              .insert(t.domainEvent)
              .values({
                orgId,
                revision: org!.revision,
                farmId: event.farmId ?? null,
                type: event.type,
                summary: event.summary,
                payload: event.payload,
                actorId: userId,
                channel: event.channel,
                commandId: event.commandId ?? null,
              })
              .returning({ id: t.domainEvent.id });
            await tx.insert(t.outbox).values({ eventId: row!.id, orgId });
            return row!.id;
          },
        };
        return fn(ctx);
      },
      { isolationLevel },
    );
  }
}

/** Traduce errores de la base a mensajes para la persona. Devuelve null si no lo reconoce. */
export function translateDbError(error: unknown): DomainError | null {
  const e = (error instanceof Error && error.cause ? error.cause : error) as {
    code?: string;
    constraint?: string;
  };
  switch (e?.code) {
    case '23505':
      return new DomainError(
        'duplicate',
        e.constraint === 'market_deal_one'
          ? 'Esa publicación ya se acordó con otra organización'
          : e.constraint === 'market_offer_one'
            ? 'La otra parte acaba de ofertar. Mirá su oferta antes de responder.'
            : e.constraint?.startsWith('market_report')
              ? 'Ya la denunciaste: está en revisión'
              : e.constraint?.startsWith('animal_')
                ? 'Esa caravana ya está registrada'
                : 'Ya existe uno con ese nombre',
      );
    case '23514':
      if (e.constraint === 'stock_not_negative')
        return new DomainError('insufficient_stock', 'No hay stock suficiente');
      if (e.constraint === 'heads_not_negative')
        return new DomainError('insufficient_heads', 'No hay cabezas suficientes');
      if (e.constraint?.startsWith('paddock_boundary'))
        return new DomainError('validation', 'El contorno se cruza a sí mismo. Revisá los puntos.');
      return new DomainError('validation', 'Los datos no cumplen las reglas');
    case '23503':
      return new DomainError('not_found', 'Uno de los datos elegidos ya no existe');
    case '42501':
      return new DomainError('forbidden', 'No tenés permiso para hacer esto');
    default:
      return null;
  }
}
