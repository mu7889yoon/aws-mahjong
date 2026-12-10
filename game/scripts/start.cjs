"use strict";

const { existsSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const docroot = join(root, '.build', 'web', 'dist');
if (!existsSync(join(docroot, 'netplay.html'))) {
    throw new Error('Run npm run build in game/ before starting the server.');
}
const bin = require.resolve('@kobalab/majiang-server/bin/server.js');
process.argv = [process.execPath, bin, '--docroot', docroot,
    '--callback', '/netplay.html', '--port', process.env.PORT || '4615', ...process.argv.slice(2)];
require(bin);
