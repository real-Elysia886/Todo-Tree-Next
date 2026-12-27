require('ts-node/register/transpile-only');
const { lineEdits } = require('../src/taskEdits.ts');

QUnit.module('Editor refactorings');
QUnit.test('changes a priority or shorthand without rewriting task content', (assert) => {
    for (const [before, after] of [
        ['🦀 // TODO work @bob', '🦀 // TODO P1 work @bob'],
        ['// TODO! fix now', '// TODO P1 fix now'],
        ['// TODO: update docs', '// TODO: P1 update docs'],
        ['// TODO:P2 login', '// TODO:P1 login'],
        ['// TODO   p0 slow', '// TODO   P1 slow'],
        ['// TODO', '// TODO P1'],
    ]) {
        const { start, end, replacement } = lineEdits(before, before.indexOf('TODO'), 'TODO').find(
            (c) => c.priority === 'P1'
        );
        assert.equal(before.slice(0, start) + replacement + before.slice(end), after);
    }
    assert.deepEqual(lineEdits('// TODO_CODE', 3, 'TODO'), []);
    assert.deepEqual(lineEdits('// TODO handle P0 later', 3, 'TODO'), []);
    assert.deepEqual(lineEdits('// TODO', 3, 'HACK'), []);
    assert.deepEqual(lineEdits('// TODO', -1, 'TODO'), []);
    assert.false(lineEdits('TODO?', 0, 'TODO').some((c) => c.priority === 'P2'));
});

QUnit.test('only edits one checkbox character, including uppercase X', (assert) => {
    for (const tag of ['[X]', '[x]', '[ ]']) {
        const [edit] = lineEdits('  1. ' + tag + ' done @dev', 5, tag);
        assert.equal(edit.start, 6);
        assert.equal(edit.end, 7);
        assert.equal(edit.replacement, tag === '[ ]' ? 'x' : ' ');
    }
});
