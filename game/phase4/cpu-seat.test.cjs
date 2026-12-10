'use strict';

const assert = require('node:assert/strict');
const { once, EventEmitter } = require('node:events');
const { test } = require('node:test');
const Majiang = require('@kobalab/majiang-core');
const { CpuSeat } = require('./cpu-seat.cjs');

async function seatedCpu(hand) {
    const cpu = new CpuSeat(1);
    const replies = new EventEmitter();
    cpu.on('GAME', (reply) => replies.emit('reply', reply));
    let seq = 0;

    async function turn(message) {
        const pending = once(replies, 'reply', { signal: AbortSignal.timeout(4000) });
        cpu.emit('GAME', { ...message, seq: ++seq });
        const [reply] = await pending;
        assert.equal(reply.seq, seq);
        return reply;
    }

    await turn({ kaiju: {
        id: 0, title: 'CPU test', player: ['CPU 1', '東側の参加者', '参加者3', '参加者4'],
        qijia: 0, rule: Majiang.rule({ awsMahjong: '2.0.1' }),
    } });
    await turn({ qipai: {
        zhuangfeng: 0, jushu: 0, changbang: 0, lizhibang: 0,
        baopai: 'z6', defen: [25000, 25000, 25000, 25000], shoupai: [hand, '', '', ''],
    } });
    return turn;
}

test('CPU responds to a draw after observing another seat make an AWS concealed kan', async () => {
    const turn = await seatedCpu('m123456p789s33z11');
    await turn({ zimo: { l: 1, p: '' } });
    const closedKan = await turn({ gang: { l: 1, m: '@p6p7p8p9' } });
    assert.equal(closedKan.hule, undefined);
    await turn({ gangzimo: { l: 1, p: '' } });
    await turn({ dapai: { l: 1, p: 'z3_' } });
    const decision = await turn({ zimo: { l: 0, p: 's3' } });
    assert(decision.dapai || decision.gang || decision.hule);
});

test('CPU waits for the replacement draw after its own AWS open kan', async () => {
    const turn = await seatedCpu('m11223p123s1127z1');
    await turn({ zimo: { l: 3, p: '' } });
    await turn({ dapai: { l: 3, p: 's9_' } });
    const kan = await turn({ fulou: { l: 0, m: '@p3m2s7s9-' } });
    assert.equal(kan.dapai, undefined);
    const decision = await turn({ gangzimo: { l: 0, p: 'z2' } });
    assert(decision.dapai || decision.gang || decision.hule);
});
