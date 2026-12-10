"use strict";

// Preload only when running the four-seat browser check. It uses the real
// server and rules with a repeatable, physically valid 136-tile wall.
const assert = require('node:assert/strict');
const { AWS, Game, Shan } = require('@kobalab/majiang-core');

const qipai = Game.prototype.qipai;
const kaiju = Game.prototype.kaiju;
const others = [
    'm1 m1 m4 m5 m8 m9 p1 p1 p3 p4 p7 s2 z4',
    'm2 m4 m5 m7 p2 p3 p6 p8 p9 s1 s2 s3 z7',
    'm3 m5 m6 m9 p2 p4 p5 p7 p8 s4 s5 z4 z5',
];

function fixture(rule, round) {
    const east = round === 0
        ? 'm1 m2 m3 m4 m5 m6 p7 p8 p9 s3 s3 z1 z1'
        : 'm1 m2 m3 m4 m6 m7 m8 p2 p4 p5 p6 z1 z1';
    const south = round === 1 ? 'm1 m2 m4 m5 m6 p3 s1 s2 s3 s7 z2 z2 z2' : others[0];
    const deals = [east, south, ...others.slice(1)].flatMap(hand => hand.split(' '));
    // East 4 draws a second six pin so the browser can distinguish both discards.
    const draws = [['p6'], ['s9'], ['z3', 's8'], ['p6', 's8']][round];
    const dead = [round === 0 ? 's3' : round === 1 ? 'm1' : 'z2'];
    const indicators = ['z6', 'p3'];
    const available = AWS.tiles.flatMap(tile => Array(4).fill(tile));
    for (const tile of [...deals, ...draws, ...dead, ...indicators]) {
        const index = available.indexOf(tile);
        assert.notEqual(index, -1, 'Fixture has more than four copies of ' + tile);
        available.splice(index, 1);
    }
    while (dead.length < 14) {
        if (dead.length === 4) dead.push(indicators[0]);
        else if (dead.length === 9) dead.push(indicators[1]);
        else dead.push(available.shift());
    }
    const shan = new Shan(rule);
    shan._pai = dead.concat(available, [...deals, ...draws].reverse());
    assert.equal(shan._pai.length, 136);
    shan._baopai = [shan._pai[4]];
    shan._fubaopai = rule['裏ドラあり'] ? [shan._pai[9]] : null;
    return shan;
}

Game.prototype.kaiju = function (dealer) {
    return kaiju.call(this, AWS.enabled(this._rule) ? 0 : dealer);
};
Game.prototype.qipai = function (shan) {
    return qipai.call(this, AWS.enabled(this._rule) && !shan
        ? fixture(this._rule, this.model.jushu)
        : shan);
};
