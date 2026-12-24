import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { DomainError } from '@estancia/domain';
import type { Config } from './config.ts';

export interface Identity {
  subject: string;
  email: string;
  name: string;
}
export interface Auth {
  verify(token: string): Promise<Identity>;
  /** Solo existe en modo dev. */
  issueDevToken?: (email: string) => Promise<string>;
}

const identity = (p: JWTPayload, prefix: string): Identity => {
  const email = typeof p.email === 'string' ? p.email.toLowerCase() : '';
  if (!p.sub || !email) throw new Error('token sin identidad');
  return { subject: `${prefix}:${p.sub}`, email, name: email.split('@')[0]! };
};

export function createAuth(config: Config): Auth {
  const guard = async (fn: () => Promise<Identity>) => {
    try {
      return await fn();
    } catch {
      throw new DomainError('unauthenticated', 'Tu sesión venció. Volvé a ingresar.');
    }
  };
  if (config.AUTH_MODE === 'supabase') {
    const issuer = `${config.SUPABASE_URL}/auth/v1`;
    const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
    return {
      verify: (token) =>
        guard(async () =>
          identity(
            (
              await jwtVerify(token, keys, {
                issuer,
                audience: 'authenticated',
                algorithms: ['ES256', 'RS256'],
              })
            ).payload,
            'supabase',
          ),
        ),
    };
  }
  const secret = new TextEncoder().encode(config.AUTH_DEV_SECRET);
  const issuer = 'estancia-dev';
  return {
    verify: (token) =>
      guard(async () =>
        identity(
          (await jwtVerify(token, secret, { issuer, algorithms: ['HS256'] })).payload,
          'dev',
        ),
      ),
    issueDevToken: (email) =>
      new SignJWT({ email: email.toLowerCase() })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(email.toLowerCase())
        .setIssuer(issuer)
        .setIssuedAt()
        .setExpirationTime('12h')
        .sign(secret),
  };
}
