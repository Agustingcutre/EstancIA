export const ERROR_CODES = [
  'unauthenticated',
  'forbidden',
  'not_found',
  'validation',
  'insufficient_stock',
  'stale_count',
  'wrong_item_kind',
  'already_reversed',
  'not_reversible',
  'command_id_reused',
  'proposal_expired',
  'proposal_closed',
  'duplicate',
  'farm_archived',
  'insufficient_heads',
  'protocol_not_validated',
  'batch_expired',
  'withdrawal_active',
  'reserved',
  'needs_record',
  'provider_not_configured',
  'provider_failed',
  'too_large',
  'plan_limit',
  'rate_limited',
  'internal',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

const HTTP_STATUS: Record<
  ErrorCode,
  400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 500 | 502 | 503
> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation: 400,
  insufficient_stock: 409,
  stale_count: 409,
  wrong_item_kind: 422,
  already_reversed: 409,
  not_reversible: 422,
  command_id_reused: 409,
  proposal_expired: 410,
  proposal_closed: 409,
  duplicate: 409,
  farm_archived: 409,
  insufficient_heads: 409,
  protocol_not_validated: 409,
  batch_expired: 409,
  withdrawal_active: 409,
  reserved: 409,
  needs_record: 409,
  provider_not_configured: 503,
  provider_failed: 502,
  too_large: 413,
  plan_limit: 409,
  rate_limited: 429,
  internal: 500,
};

/** Error con mensaje pensado para la persona que usa la aplicación. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
  get status() {
    return HTTP_STATUS[this.code];
  }
}
