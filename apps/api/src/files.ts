import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DomainError, type FileType } from '@estancia/domain';
import type { Config } from './config.ts';

/** Depósito privado de archivos. Nadie llega a él sin pasar por la API. */
export interface FileStore {
  readonly configured: boolean;
  /** Repetir una subida deja lo mismo en el mismo lugar. */
  put(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    type: FileType | 'application/octet-stream',
  ): Promise<void>;
  /** Si ya no está, no falla. */
  remove(path: string): Promise<void>;
  get(path: string): Promise<Uint8Array<ArrayBuffer>>;
}
const failed = () =>
  new DomainError('provider_failed', 'No pude guardar o abrir el archivo. Probá de nuevo.');

/** Carpeta del servidor: trabajo local, o un servidor propio con disco persistente. */
function folder(root: string): FileStore {
  const at = (path: string) => resolve(root, path);
  return {
    configured: true,
    async put(path, bytes) {
      await mkdir(dirname(at(path)), { recursive: true });
      // Un corte a mitad de camino no deja un archivo incompleto con el nombre bueno.
      const draft = `${at(path)}.${randomUUID()}`;
      await writeFile(draft, bytes, { flag: 'wx', mode: 0o600 });
      await rename(draft, at(path));
    },
    remove: (path) => rm(at(path), { force: true }),
    get: async (path) => {
      try {
        return new Uint8Array(await readFile(at(path)));
      } catch {
        throw failed();
      }
    },
  };
}

/** Supabase Storage, con un balde privado. La clave de servicio no sale de la API. */
function supabase(url: string, key: string, bucket: string): FileStore {
  const call = async (path: string, init: RequestInit) => {
    try {
      const r = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, {
        ...init,
        headers: { authorization: `Bearer ${key}`, apikey: key, ...init.headers },
        signal: AbortSignal.timeout(30_000),
      });
      if (r.ok) return r;
    } catch {
      // El motivo queda en el proveedor; a la persona le alcanza con saber que no se guardó.
    }
    throw failed();
  };
  return {
    configured: true,
    async put(path, bytes, type) {
      await call(path, {
        method: 'POST',
        headers: { 'content-type': type, 'x-upsert': 'true' },
        body: bytes,
      });
    },
    async remove(path) {
      await call(path, { method: 'DELETE' });
    },
    get: async (path) => new Uint8Array(await (await call(path, {})).arrayBuffer()),
  };
}

export function createFileStore(
  config: Pick<Config, 'FILES_DIR' | 'FILES_BUCKET' | 'SUPABASE_URL' | 'SUPABASE_SERVICE_KEY'>,
): FileStore {
  const { FILES_DIR, FILES_BUCKET, SUPABASE_URL, SUPABASE_SERVICE_KEY } = config;
  if (FILES_BUCKET && SUPABASE_URL && SUPABASE_SERVICE_KEY)
    return supabase(SUPABASE_URL, SUPABASE_SERVICE_KEY, FILES_BUCKET);
  if (FILES_DIR) return folder(FILES_DIR);
  const missing = () =>
    Promise.reject(
      new DomainError(
        'provider_not_configured',
        'Guardar archivos está pendiente de configurar en este servidor.',
      ),
    );
  return { configured: false, put: missing, get: missing, remove: missing };
}
