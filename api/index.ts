import { createApp } from '../server';

// Vercel serverless entry point wrapping the existing Express API app.
// Standalone listener inside server.ts is automatically skipped when process.env.VERCEL is set.
const app = createApp();

export default app;
