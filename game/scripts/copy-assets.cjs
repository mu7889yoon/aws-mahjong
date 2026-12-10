"use strict";

const { cpSync, mkdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');
const destination = path.join(root, '.build', 'web', 'dist');
const serverRequire = createRequire(require.resolve('@kobalab/majiang-server/package.json'));
const socketIo = path.dirname(serverRequire.resolve('socket.io'));
cpSync(path.resolve(socketIo, '../client-dist/socket.io.min.js'), path.join(destination, 'js', 'socket.io.min.js'));

const notices = path.join(destination, 'licenses');
mkdirSync(notices, { recursive: true });
for (const component of ['core', 'ui', 'web']) {
    cpSync(path.join(root, 'upstream', component, 'LICENSE'), path.join(notices, component + '.txt'));
}
cpSync(require.resolve('@kobalab/majiang-server/LICENSE'), path.join(notices, 'server.txt'));

const tileDirectory = path.resolve(root, '../output/denshi');
const filenames = ['m', 'p', 's', 'z'].flatMap(suit =>
    Array.from({ length: suit === 'z' ? 7 : 9 }, (_, rank) => `${suit}${rank + 1}.gif`));
const images = filenames.map(filename => ({ filename, width: 160, height: 224 }));
images.push({ filename: 'pai.gif', width: 80, height: 112 });

for (const { filename, width, height } of images) {
    const gif = readFileSync(path.join(tileDirectory, filename));
    if (gif.length < 13 || !/^GIF8[79]a$/.test(gif.toString('ascii', 0, 6))
            || gif.readUInt16LE(6) !== width || gif.readUInt16LE(8) !== height) {
        throw new Error(`Expected a ${width}×${height} GIF: ${filename}`);
    }
}

for (const { filename } of images) {
    cpSync(path.join(tileDirectory, filename), path.join(destination, 'img', filename));
}
cpSync(path.join(tileDirectory, 'Majiang-LICENSE.txt'), path.join(notices, 'Majiang-tiles.txt'));
