"use strict";

const { cpSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { copyTileFaces, tileDirectory } = require('./tile-assets.cjs');

const root = path.resolve(__dirname, '..');
const destination = path.join(root, '.build', 'web', 'dist');
const notices = path.join(destination, 'licenses');
mkdirSync(notices, { recursive: true });
for (const component of ['core', 'ui', 'web']) {
    cpSync(path.join(root, 'upstream', component, 'LICENSE'), path.join(notices, component + '.txt'));
}
cpSync(require.resolve('@kobalab/majiang-server/LICENSE'), path.join(notices, 'server.txt'));

copyTileFaces(tileDirectory, path.join(destination, 'img'));
