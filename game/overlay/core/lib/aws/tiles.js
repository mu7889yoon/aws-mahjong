"use strict";

const { roles, signature, kanBySignature } = require('./catalog');

const tiles = ['m','p','s','z'].flatMap(suit =>
    Array.from({ length: suit === 'z' ? 7 : 9 }, (_, index) => suit + (index + 1)));
const tileIndex = new Map(tiles.map((tile, index) => [tile, index]));

function countHand(shoupai) {
    return tiles.map(([suit, rank]) => shoupai._bingpai[suit][rank]);
}

// @ marks an AWS kan in a hand, the river, and existing gang/fulou events.
// The marked tile was called; a tile after that mark is the added kan tile.
function decodeKan(meld) {
    if (!(typeof meld === 'string' && meld.startsWith('@'))) return null;
    const added = /^@((?:[mps][1-9]){3})([+=-])([mps][1-9])$/.exec(meld);
    const plain = /^@((?:[mps][1-9]){4})([+=-]?)$/.exec(meld);
    if (!added && !plain) return null;

    const split = text => text.match(/../g);
    const parts = added ? [...split(added[1]), added[3]] : split(plain[1]);
    const id = kanBySignature.get(signature(parts));
    if (!id) return null;
    const direction = added ? added[2] : plain[2];
    if (added && (id !== 'cicd-pipeline-kan' || added[3] !== 'p6'
            || direction !== '-')) return null;
    if (!added && direction && (id !== 'web-application-kan' || parts[3] !== 's9')) return null;
    return { tiles: parts, id, name: roles[id].name, direction, kind: added ? 'added' : direction ? 'open' : 'closed' };
}

function tilesOf(meld) {
    if (meld.startsWith('@') || meld.startsWith('#')) return meld.match(/[mpsz][0-9]/g) || [];
    return [...meld.matchAll(/[0-9]/g)].map(([rank]) => meld[0] + (rank === '0' ? 5 : rank));
}

function canConsume(hand, parts) {
    const remaining = countHand(hand);
    return parts.every(tile => --remaining[tileIndex.get(tile)] >= 0);
}

function specialKans(hand, discard) {
    if (discard) {
        if (hand.lizhi) return [];
        if (discard[0] + discard[1] !== 's9') return [];
        const direction = discard.slice(-1);
        if (!['+', '=', '-'].includes(direction)) return [];
        return roles['web-application-kan'].patterns.flatMap(parts => {
            const consumed = parts.filter(tile => tile !== 's9');
            return canConsume(hand, consumed) ? ['@' + consumed.join('') + 's9' + direction] : [];
        });
    }
    if (!hand._zimo || hand._zimo.length > 2) return [];

    const choices = [];
    for (const id of ['cicd-pipeline-kan', 'web-application-kan', 'blue-green-deploy-kan']) {
        for (const parts of roles[id].patterns) {
            if ((!hand.lizhi || parts.includes(hand._zimo)) && canConsume(hand, parts)) {
                choices.push('@' + parts.join(''));
            }
        }
    }
    const calledSequence = hand._fulou.find(meld => /^p7-89$|^p78-9$|^p789-$/.test(meld));
    if (!hand.lizhi && calledSequence && hand._bingpai.p[6]) {
        // Store the called tile last among the three original tiles.
        const taken = calledSequence.match(/([789])-/)[1];
        const fromHand = [...'789'].filter(rank => rank !== taken);
        choices.push('@' + [...fromHand, taken].map(rank => 'p' + rank).join('') + '-p6');
    }
    return choices;
}

function previousChi(parts) {
    return 'p' + parts.tiles.slice(0, 3).map((tile, index) => tile[1] + (index === 2 ? '-' : ''))
        .sort((a, b) => a[0] - b[0]).join('');
}

function isClosedKan(meld) {
    return decodeKan(meld)?.kind === 'closed' || /^[mpsz]\d{4}$/.test(meld);
}

function addedTile(meld) {
    const kan = decodeKan(meld);
    return kan ? kan.tiles[3] : meld[0] + meld.slice(-1);
}

module.exports = {
    tiles, tileIndex, countHand, tilesOf, decodeKan, canConsume, specialKans, previousChi, isClosedKan, addedTile,
};
