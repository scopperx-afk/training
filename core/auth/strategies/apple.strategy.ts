import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-custom';
import { Request } from 'express';
import { AppleAuthService } from '../services/apple-auth.service';
import { IAppleUser } from '../interfaces/auth.interface';
import { InvalidAppleTokenException } from '../auth.errors';


@Injectable()
export class AppleStrategy extends PassportStrategy(Strategy, 'apple') {
  constructor(private readonly appleAuth: AppleAuthService) {
    super();
  }

  async validate(req: Request): Promise<IAppleUser> {
    const { identityToken } = req.body as { identityToken?: string };

    if (!identityToken) throw new InvalidAppleTokenException();

    return this.appleAuth.verifyIdentityToken(identityToken);
  }
}
