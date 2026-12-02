import { Injectable } from '@nestjs/common';

export interface LogoutContext {
  userId: string;
  /** Refresh token family of the sign-in that ended. */
  familyId: string;
  /** Push endpoint of this browser, when the client sent it (PS removes that subscription). */
  pushEndpoint?: string;
}

/**
 * Work to do when a web session logs out. Package PS registers the removal of the browser's
 * Push subscription here (stub until then). A failing hook never blocks the logout.
 */
@Injectable()
export class LogoutHooks {
  private hooks = new Set<(context: LogoutContext) => Promise<void> | void>();

  register(hook: (context: LogoutContext) => Promise<void> | void): () => void {
    this.hooks.add(hook);
    return () => { this.hooks.delete(hook); };
  }

  async run(context: LogoutContext) {
    for (const hook of this.hooks) {
      try { await hook(context); } catch (error) { console.warn(`[Session] logout hook failed: ${(error as Error).message}`); }
    }
  }
}
