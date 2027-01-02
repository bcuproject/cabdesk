'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isGroup, tidyGroups } = require('../groups.cjs');

test('knows a group from a person', () => {
  assert.ok(isGroup('120363012345678901@g.us'));
  assert.ok(isGroup('447700900001-1500000000@g.us'));   // older groups
  for (const x of ['447700900001', '447700900001@c.us', 'x@g.us', '120363012345678901@g.us x', '', null]) assert.ok(!isGroup(x), String(x));
});

test('lists named groups once, by name', () => {
  assert.deepStrictEqual(tidyGroups([{ id: '120363000000000002@g.us', name: 'Night  drivers' }, { id: '120363000000000001@g.us', name: 'Day drivers' },
    { id: '120363000000000001@g.us', name: 'Day drivers' }, { id: '120363000000000003@g.us', name: ' ' }, { id: '447700900001@c.us', name: 'Alan' }, null]),
  [{ id: '120363000000000001@g.us', name: 'Day drivers' }, { id: '120363000000000002@g.us', name: 'Night drivers' }]);
  assert.deepStrictEqual(tidyGroups(undefined), []);
});
