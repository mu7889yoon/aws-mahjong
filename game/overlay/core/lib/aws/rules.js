"use strict";

const VERSION = '2.0.1';

function enabled(rule) {
    return rule?.awsMahjong === VERSION;
}

function preset(rule) {
    return Object.assign(rule, {
        '配給原点': 25000,
        '場数': 1,
        '連荘方式': 0,
        '延長戦方式': 0,
        'オーラス止めあり': false,
        '赤牌': { m: 0, p: 0, s: 0 },
    });
}

module.exports = { VERSION, enabled, preset };
