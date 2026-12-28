#!/usr/bin/env node
import { storage, inspect, validate, run, tools } from './local.js';
import { text } from 'node:stream/consumers';

const [, , command, argument] = process.argv;
try {
  if (command === 'mcp') {
    if (!argument) throw Error('Specify a workspace directory');
    const { serve } = await import('./mcp.js');
    await serve(argument);
  } else if (command === 'list') {
    console.log(JSON.stringify(tools));
  } else if (command === 'storage') {
    console.log(JSON.stringify(await storage(JSON.parse(argument ?? '{}'), process.cwd())));
  } else if (command === 'inspect') {
    console.log(JSON.stringify(await inspect(JSON.parse(argument ?? await text(process.stdin)), process.cwd())));
  } else if (command === 'validate') {
    console.log(JSON.stringify(await validate(JSON.parse(argument ?? await text(process.stdin)), process.cwd())));
  } else if (command === 'run') {
    console.log(JSON.stringify(await run(JSON.parse(argument ?? await text(process.stdin)), process.cwd())));
  } else {
    console.error('Usage: pipeline-tools list | storage [JSON] | inspect [JSON] | validate [JSON] | run [JSON] | mcp DIRECTORY');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(JSON.stringify({ error: error.message, step: error.stepId }));
  process.exitCode = 1;
}
