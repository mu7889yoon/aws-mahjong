'use strict';

const Majiang = require('@kobalab/majiang-core');
const { addedTile, decodeKan, isClosedKan } = Majiang.AWS;
const { xiangting } = Majiang.Util;

function isOpenKan(meld) {
    return decodeKan(meld)?.kind === 'open' || /^[mpsz]\d{4}/.test(meld);
}

class CpuPlayer extends Majiang.Player {
    action_kaiju() { this._callback(); }
    action_qipai() { this._callback(); }
    action_hule() { this._callback(); }
    action_pingju() { this._callback(); }
    action_jieju() { this._callback(); }

    bestDiscard(hand) {
        let choice = { shanten: Infinity };
        for (const tile of this.get_dapai(hand)) {
            const shanten = xiangting(hand.clone().dapai(tile));
            if (shanten < choice.shanten) choice = { tile, shanten };
        }
        return choice;
    }

    action_zimo(draw, afterKan) {
        if (draw.l !== this._menfeng) return this._callback();
        if (this.allow_hule(this.shoupai, null, afterKan)) return this._callback({ hule: '-' });

        const { tile, shanten } = this.bestDiscard(this.shoupai);
        const kan = this.get_gang_mianzi(this.shoupai).find((meld) => (
            xiangting(this.shoupai.clone().gang(meld)) <= shanten
        ));
        if (kan) return this._callback({ gang: kan });

        const riichi = this.allow_lizhi(this.shoupai, tile);
        return this._callback({ dapai: tile + (riichi ? '*' : '') });
    }

    action_dapai(discard) {
        if (discard.l === this._menfeng) return this._callback();
        const tile = this.calledTile(discard.p.slice(0, 2), discard.l);
        if (this.allow_hule(this.shoupai, tile)) return this._callback({ hule: '-' });

        const shanten = xiangting(this.shoupai);
        const melds = [
            ...this.get_gang_mianzi(this.shoupai, tile),
            ...this.get_peng_mianzi(this.shoupai, tile),
            ...this.get_chi_mianzi(this.shoupai, tile),
        ];
        for (const meld of melds) {
            const hand = this.shoupai.clone().fulou(meld);
            const nextShanten = isOpenKan(meld) ? xiangting(hand) : this.bestDiscard(hand).shanten;
            if (nextShanten < shanten) return this._callback({ fulou: meld });
        }
        return this._callback();
    }

    action_fulou({ l, m }) {
        if (l !== this._menfeng || isOpenKan(m)) return this._callback();
        return this._callback({ dapai: this.bestDiscard(this.shoupai).tile });
    }

    action_gang({ l, m }) {
        if (l === this._menfeng || isClosedKan(m)) return this._callback();
        const tile = this.calledTile(addedTile(m), l);
        return this._callback(this.allow_hule(this.shoupai, tile, true) ? { hule: '-' } : undefined);
    }

    calledTile(tile, seat) {
        return tile + ['', '+', '=', '-'][(seat + 4 - this._menfeng) % 4];
    }
}

class CpuSeat {
    constructor(number) {
        this.request = { user: { uid: 'cpu-' + number, name: 'CPU ' + number } };
        this.player = new CpuPlayer();
    }

    // The network game uses this interface to send decisions to each seat and receive replies.
    emit(event, message) {
        if (event !== 'GAME') return;
        if (message.kaigang) {
            this.player.action(message);
            return;
        }
        if (!message.seq) return;

        const seq = message.seq;
        this.player.action(message, (decision) => {
            // Let the network game finish dispatching this event to the other seats first.
            setImmediate(() => this.reply?.({ ...decision, seq }));
        });
    }

    on(event, listener) {
        if (event === 'GAME') this.reply = listener;
    }

    removeAllListeners(event) {
        if (event === 'GAME') delete this.reply;
    }
}

module.exports = { CpuSeat };
