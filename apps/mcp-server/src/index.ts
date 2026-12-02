#!/usr/bin/env node
import { runStdioServer } from './main.js';

runStdioServer().catch((error: unknown) => {
  process.stderr.write(
    `[geovideo-mcp] không khởi động được: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
