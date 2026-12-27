require('ts-node/register/transpile-only');
const manifest = require('../package.json');
const english = require('../package.nls.json');
const chinese = require('../package.nls.zh-cn.json');
const { defaultRegex } = require('../core/pattern.ts');

QUnit.module('Distribution manifest');
QUnit.test('every localized string resolves in both languages', (assert) => {
    const keys = Object.keys(english).sort();
    assert.deepEqual(Object.keys(chinese).sort(), keys);
    const referenced = new Set();
    JSON.stringify(manifest, (_, value) => {
        if (typeof value === 'string' && /^%todo-tree\.[^%]+%$/.test(value)) referenced.add(value.slice(1, -1));
        return value;
    });
    assert.true(referenced.size > 100);
    for (const name of referenced) assert.ok(english[name]?.trim() && chinese[name]?.trim(), name);
});

QUnit.test('the editor, CLI and MCP share the default task syntax and policy', (assert) => {
    const settings = Object.assign({}, ...manifest.contributes.configuration.map((group) => group.properties));
    assert.equal(settings['todo-tree.regex.regex'].default, defaultRegex);
    assert.equal(settings['todo-tree.review.query'].default, require('../core/policy.ts').defaultRule);
    assert.equal(settings['todo-tree.review.max'].default, 0);
    assert.equal(
        new Set(manifest.contributes.commands.map((c) => c.command)).size,
        manifest.contributes.commands.length
    );
});
