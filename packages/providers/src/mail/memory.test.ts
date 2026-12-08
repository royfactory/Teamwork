import { mailProviderContract } from './contract.js';
import { createMemoryMailProvider } from './memory.js';

mailProviderContract('memory', async () => {
  const provider = createMemoryMailProvider();
  return { provider, inbox: async () => provider.sent };
});
