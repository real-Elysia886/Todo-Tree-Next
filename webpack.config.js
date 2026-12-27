'use strict';

const path = require('path');

/** @type {import('webpack').Configuration} */
const config = {
    target: 'node',
    externalsPresets: {
        node: true,
    },
    entry: { extension: './src/extension.ts', markWorker: './src/markWorker.ts' },
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: '[name].js',
        libraryTarget: 'commonjs2',
        devtoolModuleFilenameTemplate: '../[resource-path]',
    },
    devtool: 'source-map',
    externals: {
        vscode: 'commonjs vscode',
    },
    resolve: {
        extensions: ['.ts', '.js'],
        extensionAlias: { '.js': ['.ts', '.js'] },
    },
    module: {
        rules: [
            {
                test: /\.ts$/,
                exclude: /node_modules/,
                use: [
                    {
                        loader: 'ts-loader',
                    },
                ],
            },
        ],
    },
};

const dashboard = {
    ...config,
    target: 'web',
    externalsPresets: { web: true },
    externals: {},
    entry: './webview/inbox.ts',
    output: { path: config.output.path, filename: 'dashboard.js' },
    module: {
        rules: [
            {
                test: /\.ts$/,
                loader: 'ts-loader',
                options: { instance: 'inbox', configFile: path.resolve(__dirname, 'tsconfig.webview.json') },
            },
        ],
    },
};

module.exports = [config, dashboard];
