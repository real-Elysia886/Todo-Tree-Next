const fs = require('node:fs');
const path = require('node:path');

// The same bytes on every machine. Every tenth file contains exactly one task.
function generate(root, count = 5000) {
    for (let i = 0; i < count; i++) {
        const dir = path.join(root, 'src', 'mod' + Math.floor(i / 100));
        if (i % 100 === 0) fs.mkdirSync(dir, { recursive: true });
        const lines = Array.from(
            { length: 100 + (i % 50) },
            (_, j) => 'function fn_' + i + '_' + j + '() { return ' + j + '; }'
        );
        if (i % 10 === 0) {
            const tag = ['TODO', 'FIXME', 'BUG', 'HACK'][(i / 10) % 4];
            lines[i % 100] = '// ' + tag + ' P1 benchmark item ' + i + ' @dev #bench';
        }
        fs.writeFileSync(path.join(dir, 'file_' + i + '.js'), lines.join('\n'));
    }
}

module.exports = generate;
