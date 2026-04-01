import { Injectable, Inject } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { LoggerService } from '../../../infrastructures/logger';
import { authConfig } from '../auth.config';
import { IAppleUser } from '../interfaces/auth.interface';
import { AppleTokenClaims } from '../auth.types';
import { InvalidAppleTokenException } from '../auth.errors';
import * as jwt from 'jsonwebtoken';
import * as jwksClient from 'jwks-rsa';

const APPLE_JWKS_URI = 'https://appleid.apple.com/auth/keys';
const APPLE_ISSUER = 'https://appleid.apple.com';

@Injectable()
export class AppleAuthService {
  private readonly log: ReturnType<LoggerService['child']>;
  private readonly jwksClient: jwksClient.JwksClient;

  constructor(
    private readonly logger: LoggerService,

    @Inject(authConfig.KEY)
    private readonly config: ConfigType<typeof authConfig>,
  ) {
    this.log = logger.child('AppleAuthService');

    this.jwksClient = jwksClient.default({
      jwksUri: APPLE_JWKS_URI,
      cache: true,
      cacheMaxAge: 600_000, // 10 min
      rateLimit: true,
      jwksRequestsPerMinute: 5,
    });
  }

  // ─── Verify Apple identity_token ─────────────────────────────────────────

  async verifyIdentityToken(identityToken: string): Promise<IAppleUser> {
    try {
      const decoded = jwt.decode(identityToken, { complete: true });
      if (!decoded || typeof decoded === 'string')
        throw new InvalidAppleTokenException();

      const kid = decoded.header.kid;
      if (!kid) throw new InvalidAppleTokenException();

      const signingKey = await this.getSigningKey(kid);
      const publicKey = signingKey.getPublicKey();

      const claims = jwt.verify(identityToken, publicKey, {
        algorithms: ['RS256'],
        issuer: APPLE_ISSUER,
        audience: this.config.appleClientId || undefined,
      }) as AppleTokenClaims;

      if (!claims.sub) throw new InvalidAppleTokenException();

      this.log.debug('Apple token verified', { sub: claims.sub });

      return {
        appleId: claims.sub,
        email: claims.email,
        emailVerified: claims.email_verified,
        isPrivateEmail: claims.is_private_email,
      };
    } catch (err) {
      if (err instanceof InvalidAppleTokenException) throw err;
      this.log.warn('Apple token verification failed', { error: String(err) });
      throw new InvalidAppleTokenException();
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private getSigningKey(kid: string): Promise<jwksClient.SigningKey> {
    return new Promise((resolve, reject) => {
      this.jwksClient.getSigningKey(kid, (err, key) => {
        if (err || !key) reject(new InvalidAppleTokenException());
        else resolve(key);
      });
    });
  }
}
