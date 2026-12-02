import { Inject, Injectable } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { AuthService } from '../../auth/auth.service';

/**
 * The one DataSource of the backend (accounts, sensor history and every web store). Never open
 * a second sql.js connection on the same file: two auto-saving copies overwrite each other.
 */
@Injectable()
export class DatabaseService {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async dataSource(): Promise<DataSource> { return (await this.auth.storage()).db; }

  /** Folder of the SQLite file (alert-settings.json, VAPID keys...); undefined in memory/PostgreSQL. */
  async dataDir(): Promise<string | undefined> { return (await this.auth.storage()).dir; }

  async dialect(): Promise<'sqlite' | 'postgres'> {
    return (await this.dataSource()).options.type === 'postgres' ? 'postgres' : 'sqlite';
  }

  /** Migration ids recorded in web_migrations (SQLite); empty on PostgreSQL. */
  async appliedMigrations(): Promise<string[]> {
    if (await this.dialect() === 'postgres') return [];
    const rows: { id: string }[] = await (await this.dataSource()).query('SELECT "id" FROM "web_migrations" ORDER BY "id"');
    return rows.map(row => row.id);
  }
}
