/*
 *  Majiang.He
 */
"use strict";

const { decodeKan } = require("./aws/tiles");

const Majiang = { Shoupai: require('./shoupai') };

module.exports = class He {

    constructor() {
        this._pai  = [];
        this._find = {};
    }

    dapai(p) {
        if (! Majiang.Shoupai.valid_pai(p))         throw new Error(p);
        this._pai.push(p.replace(/[\+\=\-]$/,''));
        this._find[p[0]+(+p[1]||5)] = true;
        return this;
    }

    fulou(m) {
        if (! Majiang.Shoupai.valid_mianzi(m))      throw new Error(m);
        const special = decodeKan(m);
        let p = special ? special.tiles[3] : m[0] + m.match(/\d(?=[\+\=\-])/);
        let d = m.match(/[\+\=\-]/);
        if (! d)                                    throw new Error(m);
        if (this._pai[this._pai.length - 1].slice(0,2) != p)
                                                    throw new Error(m);
        this._pai[this._pai.length - 1] += d;
        return this;
    }

    find(p) {
        return this._find[p[0]+(+p[1]||5)];
    }
}
