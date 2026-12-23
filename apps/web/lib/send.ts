'use client';
import { useRef } from 'react';
import type { CommandResult } from '@estancia/domain';
import { api } from './api';
import { useOrg } from './org';

/** Envía una operación sin diálogo. Reintentar lo mismo usa el mismo identificador: no duplica. */
export function useSend() {
  const { orgId, refresh } = useOrg();
  const attempt = useRef<{ id: string; body: string } | null>(null);
  return async (command: Parameters<typeof api.command>[1]['command']): Promise<CommandResult> => {
    const body = JSON.stringify(command);
    if (attempt.current?.body !== body) attempt.current = { id: crypto.randomUUID(), body };
    const r = await api.command(orgId, { commandId: attempt.current.id, channel: 'web', command });
    attempt.current = null;
    await refresh();
    return r;
  };
}
