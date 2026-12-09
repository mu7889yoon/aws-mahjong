"use strict";

const { cpSync, mkdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { tiles } = require('../../tile-config.json');

const tileDirectory = join(__dirname, '../assets/tiles');
const filenames = tiles.map(({ id }) => id[1] + id[0] + '.gif');

function copyTileFaces(source, destination) {
    if (filenames.length !== 34 || new Set(filenames).size !== 34) {
        throw new Error('Expected 34 distinct AWS tile faces.');
    }
    for (const filename of filenames) {
        const gif = readFileSync(join(source, filename));
        if (gif.length < 13 || !/^GIF8[79]a$/.test(gif.toString('ascii', 0, 6))
                || gif.readUInt16LE(6) !== 80 || gif.readUInt16LE(8) !== 112) {
            throw new Error('Expected an 80×112 GIF: ' + filename);
        }
    }
    mkdirSync(destination, { recursive: true });
    for (const filename of filenames) {
        cpSync(join(source, filename), join(destination, filename));
    }
}

module.exports = { copyTileFaces, tileDirectory };
