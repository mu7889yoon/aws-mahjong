'use strict';

const assert = require('node:assert/strict');
const Majiang = require('../');

const AWS_RULE = Majiang.rule({ awsMahjong: '2.0.1' });

const serverlessWait = 'm1 m2 m3 m4 m5 m6 m1 p2 s5 s6 s7 z4 z4';
const regularWait = 'm1 m2 m3 p4 p5 p6 s2 s3 s4 m6 m7 z7 z7';
const kanWait = 'm1 m2 m3 m4 m5 m6 s3 s3 z1 z1';

function tiles(text) {
    return text.split(' ').filter(Boolean);
}

/** Give the real Shan a reproducible arrangement of 136 distinct physical copies. */
function fixedWall(rule, { hands = [], draws = '', rinshan = 'z5' } = {}) {
    const shan = new Majiang.Shan(rule);
    const available = [...Majiang.AWS.tiles].flatMap(tile => Array(4).fill(tile));
    const prescribed = [...hands.map(hand => tiles(hand || '')), tiles(draws), tiles(rinshan)];
    const take = tile => {
        const index = available.indexOf(tile);
        assert.notEqual(index, -1, `wall fixture uses a fifth ${tile}`);
        return available.splice(index, 1)[0];
    };
    for (const part of prescribed) for (const tile of part) take(tile);

    const seatHands = Array.from({ length: 4 }, (_, seat) => [...tiles(hands[seat] || '')]);
    // Spread unprescribed tiles among seats instead of dealing grouped quads.
    for (let position = 0; position < 13; position++) {
        for (const hand of seatHands) {
            if (hand.length <= position) hand.push(available.shift());
        }
    }
    assert.ok(seatHands.every(hand => hand.length === 13));

    const deadWall = tiles(rinshan);
    while (deadWall.length < 14) deadWall.push(available.pop());
    const turnDraws = tiles(draws);
    shan._pai = [...deadWall, ...available.reverse(), ...turnDraws.reverse(), ...seatHands.flat().reverse()];
    shan._baopai = [deadWall[4]];
    shan._fubaopai = [deadWall[9]];
    assert.equal(shan._pai.length, 136);
    return shan;
}

class RecordingPlayer extends Majiang.Player {
    action(message, callback) {
        this.message = message;
        super.action(message);
        if (callback) callback();
    }
}

class Match extends Majiang.Game {
    constructor(...fixtures) {
        super(Array.from({ length: 4 }, () => new RecordingPlayer()), null, AWS_RULE);
        this._sync = true;
        this.fixtures = fixtures;
        this.kaiju(0);
        this.next();
        this.next();
    }

    qipai() {
        super.qipai(fixedWall(this._rule, this.fixtures[this.model.jushu]));
    }

    advance(expected, replies = {}) {
        for (const [seat, reply] of Object.entries(replies)) this.reply(this.model.player_id[seat], reply);
        this.next();
        assert.equal(this._status, expected);
        return this._paipu.log.at(-1).at(-1);
    }

    skipTurns(count) {
        for (let turn = 0; turn < count; turn++) {
            this.advance('dapai');
            this.advance('zimo');
        }
    }

    seat(seat) {
        return this._players[this.model.player_id[seat]];
    }
}

const ciClosed = { hands: [kanWait + ' p7 p8 p9'], draws: 'p6' };
const ciAdded = {
    hands: [kanWait + ' p8 p9 z5'],
    draws: 'z7 z2 z3 p7 z2 z3 z4 p6 s3',
    rinshan: 'z6',
};
const webClosed = { hands: [kanWait + ' p3 m2 s7'], draws: 's9' };
const webOpen = { hands: [kanWait + ' p3 m2 s7'], draws: 'z7 s9' };
const blueClosed = { hands: [kanWait + ' p3 m3 m6'], draws: 's7' };
const blueOpen = { hands: [kanWait + ' p3 m3 m6'], draws: 'z7 s7' };

function kanOption(options, id, kind, expectedTiles) {
    const matches = options.filter(notation => {
        const kan = Majiang.AWS.decodeKan(notation);
        return kan?.id === id && kan.kind === kind
            && (!expectedTiles || kan.tiles.toSorted().join() === expectedTiles.toSorted().join());
    });
    assert.equal(matches.length, 1, `expected one ${kind} ${id} from ${options}`);
    return matches[0];
}

function replacementDraw(game, tile) {
    game.advance('gangzimo');
    // Revealing kan dora may append a kaigang entry after the draw in the same step.
    const record = game._paipu.log.at(-1).findLast(event => event.gangzimo);
    assert.equal(record.gangzimo.p, tile);
    assert.equal(game.seat(0).shoupai._zimo, tile);
    assert.equal(game.seat(1).model.shoupai[0]._zimo, '_');
}

function declareClosed(fixture, id, expectedTiles) {
    const game = new Match(fixture);
    const option = kanOption(game.get_gang_mianzi(), id, 'closed', expectedTiles);
    assert.ok(game.seat(0).get_gang_mianzi(game.seat(0).shoupai).includes(option));
    assert.deepEqual(game.advance('gang', { 0: { gang: option } }).gang, { l: 0, m: option });
    assert.deepEqual(Majiang.AWS.decodeKan(option).tiles.toSorted(), expectedTiles.toSorted());
    assert.equal(game.seat(0).shoupai.menqian, true);
    assert.deepEqual(game.seat(0).shoupai._fulou, [option]);
    replacementDraw(game, 'z5');
}

function reachCicdUpgrade(game) {
    game.skipTurns(3);
    assert.deepEqual(game.advance('dapai').dapai, { l: 3, p: 'p7_' });

    const chi = game.get_chi_mianzi(0).find(meld => meld === 'p7-89');
    assert.equal(chi, 'p7-89');
    assert.equal(game.advance('fulou', { 0: { fulou: chi } }).fulou.m, chi);
    game.advance('dapai', { 0: { dapai: 'z5' } });
    game.advance('zimo');
    game.skipTurns(3);
    assert.equal(game.seat(0).shoupai._zimo, 'p6');
    return kanOption(game.get_gang_mianzi(), 'cicd-pipeline-kan', 'added');
}

function ronNextSeat(game, discard) {
    game.skipTurns(1);
    assert.deepEqual(game.advance('dapai').dapai, { l: 1, p: discard + '_' });
    assert.equal(game.allow_hule(0), true);
    assert.equal(game.seat(0).allow_hule(game.seat(0).shoupai, discard + '+'), true);
    return game.advance('hule', { 0: { hule: '-' } }).hule;
}

suite('AWS Mahjong: fixed wall game', () => {
    test('declares a closed CI/CD kan and deals the replacement tile', () => {
        declareClosed(ciClosed, 'cicd-pipeline-kan', ['p6', 'p7', 'p8', 'p9']);
    });

    test('upgrades 789p chi to CI/CD kakan over the original call and wins', () => {
        const game = new Match(ciAdded);
        const option = reachCicdUpgrade(game);
        assert.ok(game.seat(0).get_gang_mianzi(game.seat(0).shoupai).includes(option));
        assert.deepEqual(game.advance('gang', { 0: { gang: option } }).gang, { l: 0, m: option });
        assert.deepEqual(game.seat(0).shoupai._fulou, [option]);
        assert.equal(game.seat(0).shoupai.menqian, false);

        game.advance('gangzimo');
        game.advance('dapai');
        game.advance('zimo');
        assert.deepEqual(game.advance('dapai').dapai, { l: 1, p: 's3_' });
        const result = game.advance('hule', { 0: { hule: '-' } }).hule;
        assert.ok(result.hupai.some(yaku => yaku.id === 'cicd-pipeline-kan' && yaku.fanshu === 2));
        assert.ok(!result.hupai.some(yaku => yaku.id === 'cicd-pipeline'));
        assert.equal(result.fu, undefined);
    });

    test('uses 6p as the robbed tile when another player wins on CI/CD kakan', () => {
        const game = new Match({
            ...ciAdded,
            hands: [ciAdded.hands[0], 'm2 m3 m4 m5 m6 m7 s2 s3 s4 z7 z7 p4 p5'],
        });
        const option = reachCicdUpgrade(game);
        game.advance('gang', { 0: { gang: option } });
        assert.equal(game.seat(1).allow_hule(game.seat(1).shoupai, 'p6-', true), true);
        const result = game.advance('hule', { 1: { hule: '-' } }).hule;
        assert.equal(result.l, 1);
        assert.equal(result.baojia, 0);
        assert.ok(result.hupai.some(yaku => yaku.name === '槍槓'));
        assert.equal(result.shoupai.slice(-2), 'p6');
    });

    test('declares closed Web Application kan', () => {
        declareClosed(webClosed, 'web-application-kan', ['m2', 'p3', 's7', 's9']);
    });

    test('claims s9 from another player for Web Application daiminkan', () => {
        const game = new Match(webOpen);
        game.skipTurns(1);
        assert.deepEqual(game.advance('dapai').dapai, { l: 1, p: 's9_' });
        const option = kanOption(game.get_gang_mianzi(0), 'web-application-kan', 'open', ['m2', 'p3', 's7', 's9']);
        assert.ok(game.seat(0).get_gang_mianzi(game.seat(0).shoupai, 's9+').includes(option));
        assert.deepEqual(game.advance('fulou', { 0: { fulou: option } }).fulou, { l: 0, m: option });
        assert.equal(game.model.lunban, 0);
        assert.equal(game.seat(0).shoupai.menqian, false);
        assert.match(game.model.he[1]._pai.at(-1), /^s9_?[+=-]$/);
        replacementDraw(game, 'z5');
    });

    test('declares Blue/Green Deploy kan only from a closed hand', () => {
        declareClosed(blueClosed, 'blue-green-deploy-kan', ['m3', 'm6', 'p3', 's7']);
        const game = new Match(blueOpen);
        game.skipTurns(1);
        assert.deepEqual(game.advance('dapai').dapai, { l: 1, p: 's7_' });
        assert.ok(!game.get_gang_mianzi(0).some(option => Majiang.AWS.decodeKan(option)?.id === 'blue-green-deploy-kan'));
        game.advance('zimo', { 0: { fulou: '@p3m3m6s7+' } });
        assert.equal(game.model.lunban, 2);
        assert.deepEqual(game.seat(0).shoupai._fulou, []);
    });

    test('recognizes an AWS meld in tenpai and settles its dealer ron without fu', () => {
        const fixture = { hands: [serverlessWait], draws: 'z7 s8' };
        const game = new Match(fixture);
        assert.deepEqual(game.seat(0).hulepai, []);
        game.advance('dapai');
        assert.ok(game.seat(0).hulepai.includes('s8'));
        assert.ok(!game.seat(0).hulepai.includes('s9'));
        assert.equal(game.seat(0).allow_hule(game.seat(0).shoupai, 's9+'), false);
        assert.equal(Majiang.Util.xiangting(game.seat(0).shoupai), 0);
        game.advance('zimo');
        game.advance('dapai');
        const result = game.advance('hule', { 0: { hule: '-' } }).hule;
        assert.ok(result.hupai.some(yaku => yaku.id === 'serverless-api'));
        assert.equal(result.defen, 1500);
        assert.deepEqual(result.fenpei, [1500, -1500, 0, 0]);
        assert.equal(result.fu, undefined);
        assert.equal(game.advance('qipai').qipai.jushu, 1);
    });

    test('treats a legal no-yaku hand as a zero-point win and advances', () => {
        const game = new Match({ hands: [regularWait], draws: 'z2 m8' });
        const result = ronNextSeat(game, 'm8');
        assert.equal(result.zeroPointWin, true);
        assert.equal(result.defen, 0);
        assert.deepEqual(result.hupai, []);
        assert.deepEqual(result.fenpei, [0, 0, 0, 0]);
        assert.equal(game.advance('qipai').qipai.jushu, 1);
        assert.deepEqual(game.model.defen, [25000, 25000, 25000, 25000]);
    });

    test('advances after an exhaustive draw even when the dealer is tenpai', () => {
        const game = new Match({ hands: [serverlessWait], draws: 'p1 p2 p3 p4' });
        for (let turn = 0; turn < 70; turn++) {
            game.advance('dapai');
            if (!game.model.shan.paishu) break;
            game.advance('zimo');
        }
        const result = game.advance('pingju').pingju;
        assert.equal(result.name, '荒牌平局');
        assert.ok(result.shoupai[0], 'dealer tenpai is revealed');
        assert.ok(result.fenpei[0] > 0);
        assert.equal(game.advance('qipai').qipai.jushu, 1);
    });

    test('advances after the supported four identical wind discards abortive draw', () => {
        const game = new Match({ hands: [serverlessWait], draws: 'z2 z2 z2 z2' });
        game.skipTurns(3);
        game.advance('dapai');
        assert.equal(game.advance('pingju').pingju.name, '四風連打');
        assert.equal(game.advance('qipai').qipai.jushu, 1);
    });

    test('rejects nine terminals and honours as an abortive draw', () => {
        const hand = 'm1 m9 p1 p9 s1 s9 z1 z2 z3 m2 p2 s2 s6';
        const game = new Match({ hands: [hand], draws: 'z4' });
        assert.equal(Majiang.Game.allow_pingju(Majiang.rule(), game.model.shoupai[0], true), true);
        assert.equal(game.allow_pingju(), false);
        assert.equal(game.seat(0).allow_pingju(game.seat(0).shoupai), false);
        assert.equal(game.advance('dapai', { 0: { daopai: '-' } }).dapai.p, 'z4_');
    });

    test('ends the match after four dealer wins without a repeat or extension', () => {
        const fixture = { hands: [serverlessWait], draws: 'z7 s8' };
        const game = new Match(fixture, fixture, fixture, fixture);
        for (let round = 0; round < 4; round++) {
            assert.equal(game.model.zhuangfeng, 0);
            assert.equal(game.model.jushu, round);
            assert.equal(ronNextSeat(game, 's8').defen, 1500);
            if (round < 3) {
                assert.equal(game.advance('qipai').qipai.jushu, round + 1);
                game.advance('zimo');
            }
        }
        game.advance('jieju');
        assert.equal(game._paipu.log.length, 4);
        assert.deepEqual(game._paipu.log.map(round => round[0].qipai.jushu), [0, 1, 2, 3]);
        assert.deepEqual(game.model.defen, [25000, 25000, 25000, 25000]);
        assert.deepEqual(game.seat(0)._paipu.rank, [1, 2, 3, 4]);

        const paipu = JSON.parse(JSON.stringify(game.seat(0)._paipu));
        assert.deepEqual(paipu.rule, AWS_RULE);
        const replay = new Majiang.Board(paipu);
        replay.qipai(paipu.log[0][0].qipai);
        assert.equal(Majiang.Util.xiangting(replay.shoupai[0]), 0);
        assert.deepEqual(Majiang.Util.tingpai(replay.shoupai[0]), ['s8']);
    });
});
