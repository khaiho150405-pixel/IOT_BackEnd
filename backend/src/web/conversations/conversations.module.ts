import { Module } from '@nestjs/common';
import { ConversationsController } from './conversations.controller';

/** HT: conversation log on SQLite with per-stage latency (HistoryStore), read by GET /conversations. */
@Module({ controllers: [ConversationsController] })
export class ConversationsModule {}
