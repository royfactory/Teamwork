import type { Config } from '../config.js';
import type { Connections } from '../common/infra/connections.js';
import type { Logger } from '../common/infra/logger.js';

export interface RoleContext {
  config: Config;
  connections: Connections;
  version: string;
  logger: Logger;
}
export type Stop = () => Promise<void>;
