export type ModelRoute =
  | { screen: "profile"; handle: string }
  | { screen: "admin" | "creator" | "home" };

export function modelProfilePath(handle: string): string;
export function miniAppModelProfilePath(handle: string): string;
export function miniAppModelRouteFromLocation(pathname: string, search?: string): ModelRoute;
export function canonicalModelProfileUrl(handle: string): string;
export function modelHandleFromStartParam(value?: string | null): string | null;
export function telegramModelStartParam(): string | null;
export function modelStartParamFromUrl(search: string, hash: string): string | null;
export function modelRouteFromLocation(pathname: string, startParam?: string | null): ModelRoute;
export function shouldRetryModelProfileQuery(failureCount: number, error: unknown): boolean;
