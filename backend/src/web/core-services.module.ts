import { Global, Module } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { AiotGateway } from '../aiot/aiot.gateway';
import { AiotService } from '../aiot/aiot.service';
import { DevicesService } from '../aiot/devices.service';
import { HistoryStore } from '../aiot/history';
import { AiotMqttService } from '../aiot/mqtt.service';
import { SensorMonitor } from '../aiot/sensor-monitor';
import { LiveHub } from '../network/live';

const SERVICES = [AuthService, AiotGateway, AiotService, HistoryStore, AiotMqttService, DevicesService, LiveHub, SensorMonitor];

/** The existing backend services, global so web feature modules can inject them. */
@Global()
@Module({ providers: SERVICES, exports: SERVICES })
export class CoreServicesModule {}
