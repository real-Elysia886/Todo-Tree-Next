const { execFileSync } = require('node:child_process');
const path = require('node:path');
const code = process.env.VSCODE_EXECUTABLE;
if (!code)
    throw new Error('Set VSCODE_EXECUTABLE for all twelve P1 cases. Build the scanner, MCP and extension first.');
execFileSync(
    process.execPath,
    [path.join(__dirname, 'p1-regression.mjs'), '--project', path.resolve(__dirname, '..'), '--code', code],
    { stdio: 'inherit', windowsHide: true }
);
