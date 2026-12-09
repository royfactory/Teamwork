import type { WebSecurityHeaderOptions } from '@weave/shared';

type Env = Record<string, string | undefined>;
export function headerOptionsFromEnv(
  env: Env,
  o?: { https?: boolean; dev?: boolean },
): WebSecurityHeaderOptions;
export function securityHeaders(
  env: Env,
  o?: { https?: boolean; dev?: boolean; frameSources?: string[] },
): Record<string, string>;
export function withFrameSources(
  headers: Record<string, string>,
  sources: string[] | undefined,
): Record<string, string>;
export function nginxSnippet(headers: Record<string, string>): string;
