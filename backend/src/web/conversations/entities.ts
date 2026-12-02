import { chatLogEntity } from '../../aiot/entities/chat-log.entity';

/** SQLite only: on PostgreSQL the chat log keeps HistoryStore's own DataSource and migrations. */
export function entities(postgres: boolean) {
  return postgres ? [] : [chatLogEntity(false)];
}
