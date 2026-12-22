// Starts Electron on this project. Clears ELECTRON_RUN_AS_NODE, which editors such as VS Code
// set for their own processes and which would make Electron run as plain Node (no window).
import { spawn } from 'node:child_process';
import electronPath from 'electron';

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronPath, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 0));
