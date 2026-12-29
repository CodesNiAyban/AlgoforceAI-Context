export type Role = "system" | "watchdog" | "assistant";

export type SystemFeedLineDTO = {
  level: string;
  text: string;
  ts: number; // ms epoch
  role?: Role;
};

export type SystemFeedPersistDTO = {
  lines: SystemFeedLineDTO[];
};

export type ErrorInfoDTO = {
  type?: string;
  accounts?: string[];
  severity?: "info" | "warn" | "error" | "crit";
};

export type ErrorLogsPersistDTO = {
  errors: ErrorInfoDTO[];
  ts?: number; // ms epoch
  meta?: unknown;
};
