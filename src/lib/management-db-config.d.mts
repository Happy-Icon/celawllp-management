export declare const MANAGEMENT_STAGING_PROJECT_REF: "aasqioldkarkxwkbxeft";
export declare const MANAGEMENT_STAGING_SUPABASE_URL: "https://aasqioldkarkxwkbxeft.supabase.co";
export declare const MANAGEMENT_STAGING_DATABASE_HOST: "db.aasqioldkarkxwkbxeft.supabase.co";
export declare const MANAGEMENT_PRODUCTION_PROJECT_REF: "rjfrsssybrntbqndoerr";
export declare const MANAGEMENT_PRODUCTION_SUPABASE_URL: "https://rjfrsssybrntbqndoerr.supabase.co";
export declare const MANAGEMENT_PRODUCTION_DATABASE_HOST: "db.rjfrsssybrntbqndoerr.supabase.co";
export declare const MANAGEMENT_LOCAL_SUPABASE_URL: "http://127.0.0.1:54321";

export declare function assertManagementStagingSupabaseUrl(value: string): void;
export declare function assertManagementWorkspaceSupabaseUrl(
  value: string,
  options?: { localRehearsal?: boolean; productionCutover?: boolean; nodeEnv?: string },
): "local" | "production" | "staging";

export declare function parseManagementDatabaseUrl(
  value: string,
  options?: { localRehearsal?: boolean; productionCutover?: boolean; nodeEnv?: string },
): {
  connectionString: string;
  host: string;
  username: string;
  environment: "local" | "production" | "staging";
  sslMode: "disable" | "require" | "verify-full";
};
