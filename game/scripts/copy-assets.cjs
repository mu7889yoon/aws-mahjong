"use strict";

const { cpSync, mkdirSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const destination = path.join(root, 'web', 'dist');
cpSync(path.join(root, 'web', 'public'), destination, { recursive: true });
const notices = path.join(destination, 'licenses');
mkdirSync(notices, { recursive: true });
for (const component of ['core', 'ui', 'web']) {
    cpSync(path.join(root, component, 'LICENSE'), path.join(notices, component + '.txt'));
}
cpSync(require.resolve('@kobalab/majiang-server/LICENSE'), path.join(notices, 'server.txt'));
