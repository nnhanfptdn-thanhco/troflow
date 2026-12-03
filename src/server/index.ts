import { serve } from '@hono/node-server';
import { createTroFlowApp } from './app.ts';
import { TroFlowStore } from './db.ts';

const port = Number(process.env.PORT || 8787);
const dbPath = process.env.TROFLOW_DB_PATH || 'troflow.db';

const store = new TroFlowStore(dbPath);
const app = createTroFlowApp(store);

console.log(`TroFlow API listening on http://127.0.0.1:${port} (SQLite: ${dbPath})`);

serve({
  fetch: app.fetch,
  port,
});
