import { jwtVerify, SignJWT } from 'jose';
import type { AccessToken, TokenService } from '../../../application/ports.js';

export interface JwtOptions {
  /** HMAC key, at least 32 bytes. */
  readonly secret: string;
  readonly issuer: string;
  readonly audience: string;
  readonly ttlSeconds: number;
}

/** Short-lived HS256 JWTs whose subject is the client id. */
export class JwtTokenService implements TokenService {
  private readonly key: Uint8Array;

  constructor(private readonly options: JwtOptions) {
    this.key = new TextEncoder().encode(options.secret);
  }

  async issue(clientId: string): Promise<AccessToken> {
    const value = await new SignJWT()
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(clientId)
      .setIssuer(this.options.issuer)
      .setAudience(this.options.audience)
      .setIssuedAt()
      .setExpirationTime(`${String(this.options.ttlSeconds)}s`)
      .sign(this.key);
    return { value, expiresInSeconds: this.options.ttlSeconds };
  }

  async verify(token: string): Promise<string | undefined> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: this.options.issuer,
        audience: this.options.audience,
      });
      return payload.sub;
    } catch {
      return undefined;
    }
  }
}
