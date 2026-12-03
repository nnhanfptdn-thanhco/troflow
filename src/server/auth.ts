import crypto from 'node:crypto';
import type { UserRole } from '../core/types.ts';

export interface AuthClaims {
  sub: string;
  role: UserRole;
  roomId?: string;
  exp: number;
}

function getSecret(): string {
  return process.env.TROFLOW_AUTH_SECRET || 'troflow-local-dev-hmac-secret-key';
}

export function signAuthToken(claims: Omit<AuthClaims, 'exp'>, ttlSeconds = 3600 * 12): string {
  const fullClaims: AuthClaims = {
    ...claims,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullClaims), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token: string): AuthClaims | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url');

  const bufA = Buffer.from(providedSig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthClaims;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (parsed.role !== 'LANDLORD' && parsed.role !== 'TENANT') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
