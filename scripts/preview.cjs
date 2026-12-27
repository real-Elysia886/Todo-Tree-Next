const fs = require('node:fs');
const path = require('node:path');
const webpack = require('webpack');
const [, config] = require('../webpack.config');
const output = path.resolve(__dirname, '../output/playwright');
webpack(
    {
        ...config,
        entry: ['./scripts/preview.ts', './webview/inbox.ts'],
        mode: 'production',
        devtool: false,
        output: { path: output, filename: 'preview.js' },
    },
    (error, stats) => {
        if (error || stats.hasErrors()) throw error || new Error(stats.toString({ all: false, errors: true }));
        const template = fs
            .readFileSync('webview/dashboard.html', 'utf8')
            .replace(/<meta\s+http-equiv=[^>]*>/, '<link rel="icon" href="data:,">')
            .replace(
                /<link\s+rel="stylesheet"[^>]*>/,
                () =>
                    '<style>' +
                    fs.readFileSync('webview/dashboard.css', 'utf8') +
                    fs.readFileSync('scripts/preview.css', 'utf8') +
                    '</style>'
            )
            .replace(
                /<script\s+nonce=[^>]*><\/script>/,
                () =>
                    '<script>' +
                    fs.readFileSync(path.join(output, 'preview.js'), 'utf8').replaceAll('</script>', '<\\/script>') +
                    '</script>'
            );
        for (const [name, language, theme] of [
            ['demo', 'zh-CN', 'dark'],
            ['demo-light', 'en', 'light'],
        ]) {
            const file = path.join(output, name + '.html');
            fs.writeFileSync(
                file,
                template.replace('{{lang}}', language).replace('<body>', '<body class="vscode-' + theme + '">')
            );
            console.log(file);
        }
    }
);
