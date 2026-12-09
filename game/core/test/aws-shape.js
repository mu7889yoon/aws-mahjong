"use strict";

const assert = require('node:assert/strict');
const Majiang = require('..');

suite('AWS Mahjong v2.0.1 hand shape', () => {
    const awsHand = text => Majiang.Shoupai.fromString(text, true);

    test('recognizes a cross-suit CDP as a block, including all missing-tile waits', () => {
        // One pin and one sou of Serverless API, three complete triplets and a pair.
        const hand = awsHand('m222p2333s8444z11');
        assert.equal(Majiang.Util.xiangting(hand), 0);
        assert.deepEqual(Majiang.Util.tingpai(hand), ['m1']);
        assert.equal(Majiang.Util.xiangting(hand.clone().zimo('m1')), -1);
        assert.ok(Majiang.Util.hule_mianzi(hand, 'm1+').length);
        assert.equal(Majiang.Util.xiangting(Majiang.Shoupai.fromString(hand.toString())), 1);
    });

    test('does not borrow one tile for two overlapping AWS blocks', () => {
        // A valid partition needs two m1, one for each block of Serverlesspresso.
        const complete = awsHand('m123478p2555s8z117');
        assert.ok(Majiang.Util.xiangting(complete) >= 0);
        assert.deepEqual(Majiang.Util.hule_mianzi(complete), []);
    });

    test('only allows the extra Serverlesspresso block in a closed hand', () => {
        const hand = awsHand('m1123478p2s8z11177');
        assert.ok(Majiang.Util.hule_mianzi(hand).length);
        const open = awsHand('m1178p2s8z11177,p345-');
        assert.deepEqual(Majiang.Util.hule_mianzi(open), []);
    });

    test('returns the number of needed tiles for incomplete hands', () => {
        assert.equal(Majiang.Util.xiangting(awsHand('')), 13);
        assert.equal(Majiang.Util.xiangting(awsHand('m1p2')), 11);
    });
});
