import { Module } from '@nestjs/common';
import { AppShellController } from './app-shell.controller';

@Module({ controllers: [AppShellController] })
export class AppShellModule {}
