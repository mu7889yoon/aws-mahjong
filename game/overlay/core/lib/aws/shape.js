"use strict";

const { mixedGroups, pressoComplement, signature } = require('./catalog');
const { tiles, tileIndex, countHand, tilesOf } = require('./tiles');

const blocks = [];
for (const tile of tiles) {
    blocks.push({ notation: tile + tile[1] + tile[1], tiles: [tile, tile, tile] });
    if (tile[0] !== 'z' && +tile[1] <= 7) {
        const [suit, rank] = [tile[0], +tile[1]];
        blocks.push({
            notation: suit + rank + (rank + 1) + (rank + 2),
            tiles: [tile, suit + (rank + 1), suit + (rank + 2)],
        });
    }
}
for (const group of mixedGroups) {
    blocks.push({ notation: '#' + group.signature, tiles: group.tiles, id: group.id });
}
blocks.push({ notation: '#' + signature(pressoComplement), tiles: pressoComplement, id: 'presso-complement' });

const byTile = tiles.map(() => []);
const partialByTile = tiles.map(() => []);
for (const block of blocks) {
    block.indices = block.tiles.map(tile => tileIndex.get(tile)).sort((a, b) => a - b);
    byTile[block.indices[0]].push(block);
    for (let skip = 0; skip < 3; skip++) {
        const indices = block.indices.filter((_, index) => index !== skip);
        const group = partialByTile[indices[0]];
        const id = block.id === 'presso-complement' || block.id === 'serverless-api' ? block.id : null;
        if (!group.some(part => part.indices[1] === indices[1] && part.id === id)) group.push({ indices, id });
    }
}

function consume(counts, indices) {
    let used = 0;
    while (used < indices.length && counts[indices[used]] > 0) counts[indices[used++]]--;
    if (used === indices.length) return true;
    while (used) counts[indices[--used]]++;
    return false;
}

function restore(counts, indices) {
    for (const index of indices) counts[index]++;
}

// Enumerate each complete partition without spending the same copy twice.
function layouts(shoupai) {
    const counts = countHand(shoupai);
    const open = shoupai._fulou.map(meld => meld.replace(/0/g, '5'));
    const menqian = shoupai.menqian;
    if (shoupai._bingpai._ || counts.reduce((a, b) => a + b, 0) !== 14 - 3 * open.length) return [];
    const result = [];
    function walk(pair, melds, balance) {
        const index = counts.findIndex(count => count > 0);
        if (index < 0) {
            if (pair && balance >= 0 && melds.length + open.length === 4) {
                result.push([pair, ...melds, ...open]);
            }
            return;
        }
        if (!pair && counts[index] >= 2) {
            counts[index] -= 2;
            walk(tiles[index] + tiles[index][1], melds, balance);
            counts[index] += 2;
        }
        if (melds.length + open.length >= 4) return;
        for (const block of byTile[index]) {
            if ((!menqian && block.id === "presso-complement") || !consume(counts, block.indices)) continue;
            const change = block.id === 'serverless-api' ? 1 : block.id === 'presso-complement' ? -1 : 0;
            walk(pair, [...melds, block.notation], balance + change);
            restore(counts, block.indices);
        }
    }
    walk(null, [], 0);
    return result;
}

const cache = new Map();

function shanten(shoupai) {
    if (shoupai._bingpai._) return Infinity;
    const counts = countHand(shoupai);
    const fixed = shoupai._fulou.length;
    const menqian = shoupai.menqian;
    const key = Number(menqian) + ":" + fixed + ':' + counts.join('');
    if (cache.has(key)) return shoupai._zimo?.length > 2 ? Math.max(0, cache.get(key)) : cache.get(key);
    let best = 13;
    const visited = new Set();

    function walk(melds, partials, head, balance, singles) {
        if (best === -1) return;
        const index = counts.findIndex(count => count > 0);
        if (index < 0) {
            if (balance >= 0) {
                const usable = Math.min(singles, 5 - melds - partials - head);
                best = Math.min(best, 13 - 3 * melds - 2 * (partials + head) - usable);
            }
            return;
        }
        const state = counts.join('') + ':' + [melds, partials, head, balance, singles].join(',');
        if (visited.has(state)) return;
        visited.add(state);

        if (melds + partials < 4) {
            for (const block of byTile[index]) {
                if ((!menqian && block.id === "presso-complement") || !consume(counts, block.indices)) continue;
                const change = block.id === 'serverless-api' ? 1 : block.id === 'presso-complement' ? -1 : 0;
                walk(melds + 1, partials, head, balance + change, singles);
                restore(counts, block.indices);
            }
            for (const part of partialByTile[index]) {
                if ((!menqian && part.id === "presso-complement") || !consume(counts, part.indices)) continue;
                const change = part.id === 'serverless-api' ? 1 : part.id === 'presso-complement' ? -1 : 0;
                walk(melds, partials + 1, head, balance + change, singles);
                restore(counts, part.indices);
            }
        }
        if (!head && counts[index] >= 2) {
            counts[index] -= 2;
            walk(melds, partials, 1, balance, singles);
            counts[index] += 2;
        }
        counts[index]--;
        walk(melds, partials, head, balance, Math.min(singles + 1, 5));
        counts[index]++;
    }

    walk(fixed, 0, 0, 0, 0);
    if (cache.size >= 4096) cache.delete(cache.keys().next().value);
    cache.set(key, best);
    return shoupai._zimo?.length > 2 ? Math.max(0, best) : best;
}

function markWinningTile(meld, tile, direction) {
    if (!meld.startsWith('#') || !tilesOf(meld).includes(tile)) return null;
    return meld.replace(tile, tile + direction + '!');
}

module.exports = { layouts, shanten, markWinningTile };
