"use strict";

const { execFileSync } = require('node:child_process');
const { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } = require('node:fs');
const path = require('node:path');

const game = path.resolve(__dirname, '..');
const root = path.dirname(game);
const components = ['core', 'ui', 'web'];

function git(cwd, args) {
    return execFileSync('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 });
}

function pinnedComponent(component) {
    const relative = 'game/upstream/' + component;
    const checkout = path.join(root, relative);
    const pin = /^160000 ([0-9a-f]+) 0\s/.exec(git(root, ['ls-files', '--stage', '--', relative]).toString());
    if (!pin || !existsSync(path.join(checkout, '.git'))
        || git(checkout, ['rev-parse', 'HEAD']).toString().trim() !== pin[1]) {
        throw new Error('Run git submodule update --init --recursive to check out ' + relative);
    }
    return { component, checkout, pin: pin[1] };
}

function prepare() {
    const sources = components.map(pinnedComponent);
    const target = path.join(game, '.build');
    const staging = mkdtempSync(path.join(game, '.upstream-build-'));
    try {
        for (const { component, checkout, pin } of sources) {
            const output = path.join(staging, component);
            mkdirSync(output);
            const archive = git(checkout, ['archive', '--format=tar', pin]);
            execFileSync('tar', ['-xf', '-', '-C', output], { input: archive });
        }

        const prefix = '--directory=' + path.relative(root, staging);
        for (const name of ['aws-mahjong.patch', 'phase4.patch', 'hand-order.patch']) {
            const patch = path.join(game, 'patches', name);
            git(root, ['apply', '--check', prefix, patch]);
            git(root, ['apply', prefix, patch]);
        }
        cpSync(path.join(game, 'overlay'), staging, { recursive: true });
        const catalog = path.join(root, 'site', 'src', 'content', 'versions', 'v2.0.1', 'yaku.json');
        cpSync(catalog, path.join(staging, 'core', 'lib', 'aws', 'yaku.json'));

        // Only replace the generated workspaces after extraction and patching succeed.
        rmSync(target, { recursive: true, force: true });
        renameSync(staging, target);
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
}

try {
    prepare();
    console.log('Prepared game/.build from the pinned submodules and the AWS Mahjong changes.');
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
