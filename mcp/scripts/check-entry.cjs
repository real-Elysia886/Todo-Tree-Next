const { existsSync } = require('node:fs');
const { join } = require('node:path');
const pkg = require('../package.json');
if (existsSync(join(__dirname, '..', 'dist', 'index.js'))) {
    console.warn(
        'Todo Tree MCP ' +
            pkg.version +
            ' · Old mcp/dist/index.js detected. Update the client command to mcp/' +
            pkg.bin['todo-tree-mcp'] +
            ' and restart the client. The old entry was left untouched.'
    );
}
