import { ApiError, type ApiClient } from '@estancia/api-client';
import {
  snapshotSchema,
  type Channel,
  type CommandBody,
  type CommandEnvelope,
  type Snapshot,
} from '@estancia/domain';

import { project } from './project.ts';

export { project };

/** Lo mínimo que hace falta de SQLite. En el celular es expo-sqlite; en las pruebas, node:sqlite. */
export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params: (string | number | null)[]): Promise<void>;
  all<T>(sql: string, params: (string | number | null)[]): Promise<T[]>;
}

export type QueueStatus = 'pending' | 'rejected' | 'accepted';
export interface QueuedCommand {
  commandId: string;
  command: CommandBody;
  summary: string;
  createdAt: string;
  status: QueueStatus;
  /** Motivo del rechazo, tal como lo explicó el servidor. */
  problem: string | null;
}
export type SyncOutcome = 'synced' | 'offline' | 'signed_out' | 'no_access';
export interface StockLine {
  warehouseId: string;
  itemId: string;
  /** Lo que el servidor confirmó. */
  confirmed: number;
  /** Lo que este teléfono cargó y todavía no se confirmó. */
  pending: number;
  lastMovementOn: string | null;
}

interface Row {
  command_id: string;
  envelope: string;
  summary: string;
  created_at: string;
  status: QueueStatus;
  problem: string | null;
}

/**
 * Cola y copia local de una persona en una organización.
 * Envía comandos, no tablas: el servidor vuelve a validar todo al recibirlos.
 */
export class OfflineStore {
  readonly #db: SqlDriver;
  readonly #api: Pick<ApiClient, 'sync' | 'command'>;
  readonly #scope: [string, string];
  readonly #orgId: string;
  readonly #newId: () => string;
  #running: Promise<SyncOutcome> | null = null;

  constructor(options: {
    db: SqlDriver;
    api: Pick<ApiClient, 'sync' | 'command'>;
    userId: string;
    orgId: string;
    newId: () => string;
  }) {
    this.#db = options.db;
    this.#api = options.api;
    this.#orgId = options.orgId;
    this.#scope = [options.userId, options.orgId];
    this.#newId = options.newId;
  }

  async open(): Promise<void> {
    await this.#db.exec(`
      create table if not exists snapshot (user_id text, org_id text, revision text not null, data text not null, saved_at text not null,
        primary key (user_id, org_id));
      create table if not exists queue (position integer primary key autoincrement, command_id text not null unique, user_id text not null,
        org_id text not null, envelope text not null, summary text not null, created_at text not null,
        status text not null default 'pending', problem text);`);
  }

  async snapshot(): Promise<{ data: Snapshot; savedAt: string } | null> {
    const [row] = await this.#db.all<{ data: string; saved_at: string }>(
      'select data, saved_at from snapshot where user_id = ? and org_id = ?',
      this.#scope,
    );
    if (!row) return null;
    // Una copia guardada por una versión anterior de la aplicación se descarta y se baja de nuevo.
    // La cola no se toca: ahí está lo que la persona cargó.
    const parsed = snapshotSchema.safeParse(JSON.parse(row.data));
    if (parsed.success) return { data: parsed.data, savedAt: row.saved_at };
    await this.#db.run('delete from snapshot where user_id = ? and org_id = ?', this.#scope);
    return null;
  }

  async queue(): Promise<QueuedCommand[]> {
    const rows = await this.#db.all<Row>(
      'select * from queue where user_id = ? and org_id = ? order by position',
      this.#scope,
    );
    return rows.map((r) => ({
      commandId: r.command_id,
      command: (JSON.parse(r.envelope) as CommandEnvelope).command,
      summary: r.summary,
      createdAt: r.created_at,
      status: r.status,
      problem: r.problem,
    }));
  }

  /** Cuando esta promesa se resuelve, la carga ya sobrevive al cierre de la aplicación. */
  async enqueue(
    command: CommandBody,
    summary: string,
    channel: Channel = 'mobile',
  ): Promise<string> {
    const commandId = this.#newId();
    const envelope: CommandEnvelope = { commandId, channel, command };
    await this.#db.run(
      'insert into queue (command_id, user_id, org_id, envelope, summary, created_at) values (?, ?, ?, ?, ?, ?)',
      [commandId, ...this.#scope, JSON.stringify(envelope), summary, new Date().toISOString()],
    );
    return commandId;
  }

  /** Vuelve a intentar algo rechazado. El servidor no lo había registrado, así que conserva su identificador. */
  retry = (commandId: string) =>
    this.#db.run(
      "update queue set status = 'pending', problem = null where command_id = ? and status = 'rejected'",
      [commandId],
    );

  /** Solo se descarta lo rechazado: lo pendiente pudo haber llegado al servidor sin que lo sepamos. */
  discard = (commandId: string) =>
    this.#db.run("delete from queue where command_id = ? and status = 'rejected'", [commandId]);

  /** Envía lo pendiente en orden y después baja los cambios. Dos llamadas a la vez comparten la misma corrida. */
  sync(): Promise<SyncOutcome> {
    this.#running ??= this.#sync().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #sync(): Promise<SyncOutcome> {
    const pending = await this.#db.all<Row>(
      "select * from queue where user_id = ? and org_id = ? and status = 'pending' order by position",
      this.#scope,
    );
    for (const row of pending) {
      try {
        await this.#api.command(this.#orgId, JSON.parse(row.envelope) as CommandEnvelope);
        // Queda como aceptado hasta bajar el saldo nuevo, para que la cantidad no parpadee.
        await this.#db.run("update queue set status = 'accepted' where command_id = ?", [
          row.command_id,
        ]);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status >= 500 || error.status === 429)
          return 'offline';
        if (error.status === 401) return 'signed_out';
        await this.#db.run(
          "update queue set status = 'rejected', problem = ? where command_id = ?",
          [error.message, row.command_id],
        );
      }
    }
    const accepted = await this.#db.all<Row>(
      "select * from queue where user_id = ? and org_id = ? and status = 'accepted'",
      this.#scope,
    );
    try {
      const [current] = await this.#db.all<{ revision: string }>(
        'select revision from snapshot where user_id = ? and org_id = ?',
        this.#scope,
      );
      const r = await this.#api.sync(this.#orgId, current?.revision);
      if (r.snapshot)
        await this.#db.run(
          'insert or replace into snapshot (user_id, org_id, revision, data, saved_at) values (?, ?, ?, ?, ?)',
          [...this.#scope, r.revision, JSON.stringify(r.snapshot), new Date().toISOString()],
        );
      else
        await this.#db.run('update snapshot set saved_at = ? where user_id = ? and org_id = ?', [
          new Date().toISOString(),
          ...this.#scope,
        ]);
      for (const row of accepted)
        await this.#db.run('delete from queue where command_id = ?', [row.command_id]);
      return 'synced';
    } catch (error) {
      if (!(error instanceof ApiError)) return 'offline';
      if (error.status === 401) return 'signed_out';
      if (error.status === 403) {
        // Acceso revocado: los datos de la organización no quedan en el teléfono.
        await this.#db.run('delete from snapshot where user_id = ? and org_id = ?', this.#scope);
        return 'no_access';
      }
      return 'offline';
    }
  }

  async stock(): Promise<StockLine[]> {
    const lines = new Map<string, StockLine>();
    const snapshot = await this.snapshot();
    for (const s of (snapshot?.data.stock ?? []).filter((x) => x.batchId === null))
      lines.set(`${s.warehouseId}:${s.itemId}`, {
        warehouseId: s.warehouseId,
        itemId: s.itemId,
        confirmed: Number(s.quantity),
        pending: 0,
        lastMovementOn: s.lastMovementOn,
      });
    for (const q of await this.queue()) {
      if (q.status === 'rejected') continue;
      if (q.command.type !== 'forage.receive' && q.command.type !== 'forage.consume') continue;
      const { warehouseId, itemId, quantity } = q.command.payload;
      const key = `${warehouseId}:${itemId}`;
      const line = lines.get(key) ?? {
        warehouseId,
        itemId,
        confirmed: 0,
        pending: 0,
        lastMovementOn: null,
      };
      line.pending += q.command.type === 'forage.receive' ? Number(quantity) : -Number(quantity);
      lines.set(key, line);
    }
    return [...lines.values()];
  }

  /** La copia local con lo pendiente ya aplicado: es lo que se muestra y lo que usa el asistente. */
  async projected(): Promise<Snapshot | null> {
    const snapshot = await this.snapshot();
    if (!snapshot) return null;
    const queue = await this.queue();
    return project(
      snapshot.data,
      queue.filter((q) => q.status !== 'rejected'),
    );
  }

  /** Al cerrar sesión. Quien llama avisa antes si queda algo sin enviar. */
  async purge(): Promise<void> {
    await this.#db.run('delete from snapshot where user_id = ?', [this.#scope[0]]);
    await this.#db.run('delete from queue where user_id = ?', [this.#scope[0]]);
  }
}
export { planReminders, type Reminder } from './reminders.ts';
