export type { ArchivePlayerSummary, ArchiveSummary } from "@molf/engine";

export interface Env {
  readonly VILLAGE_DO: DurableObjectNamespace;
  readonly DB: D1Database;
  readonly ARCHIVES?: R2Bucket | undefined;
  readonly CORS_ORIGIN?: string | undefined;
  readonly UI_ORIGIN?: string | undefined;
  readonly DISCORD_CLIENT_ID?: string | undefined;
  readonly DISCORD_CLIENT_SECRET?: string | undefined;
  readonly DISCORD_REDIRECT_URI?: string | undefined;
  readonly DISCORD_API_BASE_URL?: string | undefined;
  readonly DISCORD_AUTHORIZE_URL?: string | undefined;
  readonly API_VERSION_OVERRIDE?: string | undefined;
  readonly ARCHIVE_ADMIN_DISCORD_USER_ID?: string | undefined;
}

export const DEFAULT_EPILOGUE_DURATION_MS = 24 * 60 * 60 * 1000;
