import { EntitySchema } from 'typeorm';

/** Một dòng duy nhất (id 'main'): giá trị cài đặt trợ lý dạng JSON, phiên bản, giờ sửa. */
export interface AssistantSettingsRow {
  id: string;
  version: number;
  /** JSON của AssistantValues (settings.ts); không có trường bí mật. */
  settings: string;
  updatedAt: Date;
  updatedBy: string | null;
}

export function entities(postgres: boolean) {
  return [
    new EntitySchema<AssistantSettingsRow>({
      name: 'WebAssistantSettings', tableName: 'web_assistant_settings',
      columns: {
        id: { type: String, length: 16, primary: true },
        version: { type: Number },
        settings: { type: 'text' },
        updatedAt: { type: postgres ? 'timestamptz' : 'datetime' },
        updatedBy: { type: String, length: 64, nullable: true },
      },
    }),
  ];
}
