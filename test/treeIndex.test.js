require('ts-node/register/transpile-only');
const Module = require('node:module');
const path = require('node:path');

function loadTree(settings) {
    const vscode = {
        EventEmitter: class {
            fire() {}
            dispose() {}
        },
        workspace: {
            getConfiguration() {
                return {
                    get(name, fallback) {
                        return settings[name] ?? fallback;
                    },
                };
            },
        },
    };
    const mods = ['config', 'tree', 'attributes', 'utils', 'icons'].map((name) =>
        require.resolve('../src/' + name + '.ts')
    );
    const backup = mods.map((id) => require.cache[id]);
    const load = Module._load;
    try {
        mods.forEach((id) => delete require.cache[id]);
        Module._load = function (id, ...args) {
            return id === 'vscode' ? vscode : load.apply(this, [id, ...args]);
        };
        const [config, tree, attributes, utils] = mods.slice(0, 4).map((id) => require(id));
        const context = {
            workspaceState: {
                get(key, fallback) {
                    return settings[key] ?? fallback;
                },
                update() {},
            },
        };
        config.init(context);
        attributes.init(config);
        utils.init(config);
        return new tree.TreeNodeProvider(context, () => {});
    } finally {
        Module._load = load;
        mods.forEach((id, index) => {
            if (backup[index]) require.cache[id] = backup[index];
            else delete require.cache[id];
        });
    }
}

QUnit.module('Incremental tree updates');
for (const style of [{}, { flat: true }, { tagsOnly: true }]) {
    QUnit.test('preserves grouped siblings and their filters ' + JSON.stringify(style), (assert) => {
        const tree = loadTree({ ...style, groupedByTag: true, tags: ['TODO'], regex: '($TAGS)' });
        const uri = (name) => ({ scheme: 'file', fsPath: path.resolve('sample', name) });
        const a = uri('nested/a.ts'),
            b = uri('nested/b.ts');
        const add = (uri, match) => tree.add({ uri, line: 1, column: 1, match });
        const tasks = () => {
            const visit = (n) => (n.type === 'todo' ? [n] : tree.getChildren(n).flatMap(visit));
            return tree.getChildren().flatMap(visit);
        };
        tree.clear([{ uri: uri(''), name: 'sample' }]);
        add(a, 'TODO P1 @ana');
        add(b, 'TODO P2 @lin');
        tree.removeFile(a, true);
        add(a, 'TODO P0 @lee');
        add(a, 'TODO P0 @lee');
        assert.equal(tasks().length, 2);
        tree.filter('owner:lin');
        assert.deepEqual(
            tasks().map((t) => t.fsPath),
            [b.fsPath]
        );
        let reset = false;
        assert.throws(
            () =>
                tree.replaceSnapshot(
                    [{ uri: uri(''), name: 'sample' }],
                    {
                        addToTree(target) {
                            target.add({ uri: a, line: 4, column: 1, match: 'TODO @partial' });
                            throw new Error('Interrupted tree build');
                        },
                        markAsNotAdded() {
                            reset = true;
                        },
                    },
                    undefined
                ),
            /Interrupted tree build/
        );
        assert.true(reset);
        assert.deepEqual(
            tasks().map((t) => t.assignee),
            ['lin'],
            'previously filtered view survived a partial tree build'
        );
        tree.clearTreeFilter();
        tree.removeFile(b);
        assert.deepEqual(
            tasks().map((t) => t.assignee),
            ['lee']
        );
        tree.removeFile(a);
        assert.equal(tasks().length, 0);
        tree.dispose();
    });
}
for (const style of [{}, { flat: true }, { tagsOnly: true }]) {
    QUnit.test('Notebook fragments and same-line exports ' + JSON.stringify(style), (assert) => {
        const tree = loadTree({ ...style, tags: ['TODO'], regex: '($TAGS)' });
        const uri = { scheme: 'file', fsPath: path.resolve('sample'), authority: '' };
        const cell = (n) => ({
            scheme: 'vscode-notebook-cell',
            fsPath: path.join(uri.fsPath, 'example.ipynb'),
            fragment: 'ch' + n,
            authority: '',
            toString: () => 'vscode-notebook-cell:/sample/example.ipynb#ch' + n,
        });
        const tasks = () => {
            const visit = (n) => (n.type === 'todo' ? [n] : tree.getChildren(n).flatMap(visit));
            return tree.getChildren().flatMap(visit);
        };
        const leaves = (value) => (typeof value === 'string' ? [value] : Object.values(value).flatMap(leaves));
        const first = cell(1),
            second = cell(2);
        tree.clear([{ uri, name: 'sample' }]);
        const put = (uri, who) => tree.add({ uri, line: 1, column: 1, match: 'TODO P1 @' + who });
        put(first, 'ana');
        put(second, 'lin');
        assert.deepEqual(
            tasks()
                .map((t) => t.assignee)
                .sort(),
            ['ana', 'lin']
        );
        assert.equal(leaves(tree.exportTree()).length, 2);
        tree.removeFile(first, true);
        put(first, 'lee');
        assert.deepEqual(
            tasks()
                .map((t) => t.assignee)
                .sort(),
            ['lee', 'lin']
        );
        tree.removeFile(first);
        assert.deepEqual(
            tasks().map((t) => t.uri.fragment),
            ['ch2']
        );
        tree.clear([{ uri, name: 'sample' }]);
        const file = { ...uri, fsPath: path.join(uri.fsPath, 'demo.ts') };
        for (const column of [1, 16])
            tree.add({
                uri: file,
                line: 1,
                column,
                taskEnd: column === 1 ? 15 : undefined,
                match: '// TODO P3 @a  // TODO P0 @b',
            });
        assert.equal(tasks().length, 2);
        const exported = leaves(tree.exportTree());
        assert.equal(exported.length, 2);
        assert.ok(exported.some((v) => v.includes('@a') && !v.includes('@b')));
        assert.ok(exported.some((v) => v.includes('@b') && !v.includes('@a')));
        tree.dispose();
    });
}
