import { Module } from '@nestjs/common';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';
import { NotificationService } from './notification.service';

/** CB: the in-app alert box (sensor limits and ESP32 offline) and NotificationService for later packages (PS, LU). */
@Module({ controllers: [AlertsController], providers: [AlertsService, NotificationService], exports: [AlertsService, NotificationService] })
export class AlertsModule {}
