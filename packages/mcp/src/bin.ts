#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { startMcpServer } from './index.js';
const { values } = parseArgs({ options: { cwd: { type: 'string' } } });
await startMcpServer(values.cwd);
