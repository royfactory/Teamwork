import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { PasswordLoginService } from './password-login.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';
import { MeController } from '../users/me.controller.js';

@Global()
@Module({
  controllers: [AuthController, MeController],
  providers: [TokenService, SessionService, PasswordLoginService],
  exports: [TokenService, SessionService, PasswordLoginService],
})
export class AuthModule {}
