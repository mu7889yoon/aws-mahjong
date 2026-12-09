"use strict";

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { copyTileFaces, tileDirectory } = require('./tile-assets.cjs');

const repo = resolve(__dirname, '../..');
const { tiles } = require('../../tile-config.json');
const archiveName = 'Icon-package_01302026.31b40d126ed27079b708594940ad577a86150582';
const archiveUrl = 'https://d1.awsstatic.com/onedam/marketing-channels/website/aws/en_US/architecture/approved/architecture-icons/'
    + archiveName + '.zip';
const archiveHash = '9a2e0ae9ba10b785cfb080913ecf66eee293d614b4556723d5640f36cd5e08df';

function prepareIcons(scratch) {
    const missing = [...new Set(tiles.map(tile => tile.awsService.iconPath))]
        .filter(icon => !existsSync(join(repo, icon)));
    if (!missing.length) return;

    const iconDirectory = join('assets', archiveName);
    const prefix = iconDirectory + '/';
    if (missing.some(icon => !icon.startsWith(prefix))) {
        throw new Error('Missing local icons outside the AWS archive: '
            + missing.filter(icon => !icon.startsWith(prefix)).join(', '));
    }

    const archive = join(scratch, archiveName + '.zip');
    execFileSync('curl', ['--fail', '--silent', '--show-error', '--location',
        '--retry', '2', '--max-time', '60', '--output', archive, archiveUrl], { stdio: 'inherit' });
    if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== archiveHash) {
        throw new Error('The AWS Architecture Icons archive does not match the pinned SHA-256.');
    }
    // Extract only the files the generator needs into the ignored archive directory.
    execFileSync('unzip', ['-q', '-n', archive, ...missing.map(icon => icon.slice(prefix.length)),
        '-d', join(repo, iconDirectory)], { stdio: 'inherit' });
}

const scratch = mkdtempSync(join(tmpdir(), 'aws-mahjong-tiles-'));
try {
    prepareIcons(scratch);
    execFileSync('npm', ['run', 'generate', '--', '--denshi', '--output', scratch],
        { cwd: repo, stdio: 'inherit' });
    copyTileFaces(scratch, tileDirectory);
}
finally {
    rmSync(scratch, { recursive: true, force: true });
}
