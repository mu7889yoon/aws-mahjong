"use strict";

const assert = require('node:assert/strict');
const Majiang = require('../');
const { settle } = require('../lib/aws/scoring');
const published = require('../../../../site/src/content/versions/v2.0.1/yaku.json');

const rule = Majiang.rule({ awsMahjong: '2.0.1' });
const fillers = ['123m', '123p', '456s'];
const exposed = {
    kiro: 'z555+',
    'cost-explorer': 'z666+',
    iam: 'z777+',
    'cicd-pipeline': 'p7-89',
    'rag-agent': 's3-45',
    'master-replica': 's777+',
    'cicd-pipeline-kan': '@p8p9p7-p6',
    'web-application-kan': '@p3m2s7s9-',
};
const api = '2p1m8s';
const web = '3p2m7s';

function parse(notation) {
    return Array.from(notation.matchAll(/([1-9]+)([mpsz])/g),
        ([, ranks, suit]) => [...ranks].map(rank => suit + rank)).flat();
}

function hand(groups, calls = []) {
    const concealed = new Majiang.Shoupai(groups.flatMap(parse), true);
    return Majiang.Shoupai.fromString([concealed.toString(), ...calls].join(','), true);
}

function score(groups, calls = [], tile = 'z2+') {
    const cards = hand(groups, calls);
    return Majiang.Util.hule(cards, tile, Majiang.Util.hule_param({ rule }));
}

const publishedById = new Map(published.yakus.map(yaku => [yaku.id, yaku]));

function role(result, id, han, copies = 1) {
    assert.ok(result, 'Expected a completed hand');
    const awarded = result.hupai.find(item => item.id === id);
    assert.equal(awarded?.fanshu, han === 13 ? '*' : han * copies, JSON.stringify(result.hupai));
    assert.equal(awarded.name, publishedById.get(id).name);
    assert.equal(result.fu, undefined);
}

function positiveCases(yaku) {
    const { id, sampleMpszList: samples } = yaku;
    if (id.endsWith('-kan')) return samples.map(kan => ({
        groups: [...fillers, '2z'],
        calls: ['@' + parse(kan).join('')],
    }));
    switch (id) {
        case 'redundancy':
            return [{ groups: [web, web, ...fillers.slice(0, 2), '2z'], copies: { 'web-application': 2 } }];
        case 'aws-three-concealed-triples1':
            return samples.map(sample => ({
                groups: [...sample.split('-'), fillers[0], '2z'],
                copies: { 'web-application': 3 },
            }));
        case 'serverlesspresso':
            return [{ groups: [...samples[0].split('-'), ...fillers.slice(0, 2), '2z'] }];
        case 'dr-architecture':
            return [
                { groups: ['55p','11z','2z','33p','22m','77s','33s'] },
                { groups: ['55p','3z','44z','33p','33m','77s','22s'], tile: 'z3+' },
                { groups: ['55p','11z','4z','33p','33m','77s','22s'], tile: 'z4+' },
            ];
        case 'aws-all-green':
            return [
                { groups: ['123s','123s','444s','666s','6z'], tile: 'z6+' },
                { groups: ['11s','22s','33s','44s','55s','66s','6z'], tile: 'z6+' },
                { groups: ['123s','444s','666s','6z'], calls: ['s1-23'], tile: 'z6+' },
            ];
        default:
            return samples.map(group => ({ groups: [group, ...fillers, '2z'] }));
    }
}

suite('AWS麻雀 v2.0.1 scoring', () => {
    test('the bundled yaku data matches the published v2.0.1 catalog', () => {
        assert.equal(published.yakus.length, 22);
        assert.deepEqual(require('../lib/aws/yaku.json'), published);
    });

    for (const yaku of published.yakus) {
        const { id, han, hanOpen } = yaku;
        test(id + ' recognizes the published combinations', () => {
            for (const { groups, calls, tile, copies } of positiveCases(yaku)) {
                const result = score(groups, calls, tile);
                role(result, id, han);
                for (const [extraId, count] of Object.entries(copies || {})) {
                    role(result, extraId, 1, count);
                }
            }
        });
        if (exposed[id]) {
            test(id + ' uses the published open value', () => {
                const result = score([...fillers, '2z'], [exposed[id]]);
                role(result, id, hanOpen);
            });
        }
        // A complete hand must break the role when a required group is replaced.
        if (!id.endsWith('-kan') && !['dr-architecture','aws-all-green'].includes(id)) {
            test(id + ' does not score when a required group is missing', () => {
                const example = positiveCases(yaku)[0];
                // Replace the first component of the role with an unrelated triplet.
                const result = score(['444z', ...example.groups.slice(1)], example.calls, example.tile);
                const ids = result?.hupai.map(yaku => yaku.id) || [];
                assert.ok(!ids.includes(id), JSON.stringify(result?.hupai));
            });
        }
    }

    test('CDP remains concealed when an unrelated ordinary meld was called', () => {
        const result = score([api, '123p', '456s', '2z'], ['m1-23']);
        role(result, 'serverless-api', 1);
    });

    test('counts honors once while allowing unrelated ordinary roles', () => {
        const result = score(['555z', '123m', '123p', '123s', '2z']);
        role(result, 'kiro', 1);
        assert.ok(!result.hupai.some(item => item.name === '翻牌 白'));
        assert.ok(result.hupai.some(item => item.name === '三色同順'));
    });

    test('does not count ordinary 一盃口 together with AWS一盃口', () => {
        const result = score([web, web, '123m', '123m', '2z']);
        role(result, 'redundancy', 3);
        role(result, 'web-application', 1, 2);
        assert.equal(result.fanshu, 5);
        assert.ok(!result.hupai.some(item => item.name === '一盃口'));
    });

    test('the equivalent AWS placement scores 3AZ and its three CDPs without redundancy', () => {
        const result = score(['333p', '222m', '777s', '123m', '2z']);
        role(result, 'aws-three-concealed-triples1', 3);
        role(result, 'web-application', 1, 3);
        assert.equal(result.fanshu, 6);
        assert.ok(!result.hupai.some(item => item.id === 'redundancy' || item.name === '三暗刻'));
    });

    test('Serverlesspresso takes precedence over Serverless API', () => {
        const result = score([api, '8m7m1m', api, '123m', '2z']);
        role(result, 'serverlesspresso', 3);
        assert.ok(!result.hupai.some(item => item.id === 'serverless-api'));
    });

    test('a declared kan takes precedence over its base named role', () => {
        const cicd = score(['789p', '123m', '456s', '2z'], ['@p6p7p8p9']);
        role(cicd, 'cicd-pipeline-kan', 3);
        assert.ok(!cicd.hupai.some(item => item.id === 'cicd-pipeline'));

        const webKan = score([web, '3m7s9s', '123m', '2z'], ['@p3m2s7s9']);
        role(webKan, 'web-application-kan', 3);
        role(webKan, 'in-memory-cache', 1);
        assert.ok(!webKan.hupai.some(item => item.id === 'web-application'));
    });

    test('the ordinary kan of an honor or Master Replica remains a qualifying triplet', () => {
        role(score([...fillers, '2z'], ['z5555']), 'kiro', 1);
        role(score([...fillers, '2z'], ['s7777+']), 'master-replica', 1);
    });

    test('AWS repetition modifiers require a closed hand', () => {
        const result = score([web, web, '3p3m7s', '2z'], ['m4-56']);
        role(result, 'web-application', 1, 3);
        assert.ok(!result.hupai.some(item => item.id === 'redundancy'
            || item.id === 'aws-three-concealed-triples1'));
    });

    test('the ordinary green-tile recipe cannot replace AWS green-tile rules', () => {
        const result = score(['234s','234s','666s','888s','6z'], [], 'z6+');
        assert.ok(result);
        assert.ok(!result.hupai.some(item => item.name === '緑一色' || item.id === 'aws-all-green'));
        assert.equal(result.defen, 0);
    });

    test('a well-formed hand using only six of the AWS green kinds still qualifies', () => {
        role(score(['234s','234s','555s','666s','6z'], [], 'z6+'), 'aws-all-green', 13);
    });

    test('a non-matching mixed kan cannot masquerade as a valid meld', () => {
        assert.equal(Majiang.Shoupai.valid_mianzi('@p3m2s7s8'), undefined);
        assert.equal(Majiang.Shoupai.valid_mianzi('@m2p3s7s9-'), '@m2p3s7s9-');
    });

    test('DR requires all five architecture pairs and two distinct wind pairs', () => {
        const result = score(['55p','11z','2z','33p','22m','77s','66s']);
        assert.ok(result);
        assert.ok(!result.hupai.some(item => item.id === 'dr-architecture'));
    });

    test('declared CI/CD kan and separately incomplete pseudo-kan are distinct', () => {
        const result = score(['6789p','156m','149s','2z']);
        assert.equal(result, undefined);
        role(score([...fillers, '2z'], ['@p6p7p8p9']), 'cicd-pipeline-kan', 3);
    });

    test('Blue/Green is not awarded if the overall hand is open', () => {
        const result = score(['123p', '456s', '2z'], ['@p3m3m6s7', 'm1-23']);
        assert.ok(result);
        assert.ok(!result.hupai.some(item => item.id === 'blue-green-deploy-kan'));
    });

    test('a standard role without an AWS role wins for zero points', () => {
        const result = score(['123m', '123p', '123s', '789s', '2z']);
        assert.ok(result.hupai.some(item => item.name === '三色同順'));
        assert.equal(result.zeroPointWin, true);
        assert.equal(result.defen, 0);
        assert.deepEqual(result.fenpei, [0, 0, 0, 0]);
    });

    test('regular yakuman is exempt from the AWS yaku requirement', () => {
        const result = score(['19m', '19p', '19s', '1234567z'], [], 'm1+');
        assert.equal(result.damanguan, 2);
        assert.equal(result.defen, 64000);
        assert.notEqual(result.zeroPointWin, true);
    });

    test('honba and riichi deposits are reflected in the payout rather than the hand value', () => {
        const result = settle(
            [{ id: 'serverless-api', name: 'AWS role', fanshu: 3 }],
            null, Majiang.Util.hule_param({ rule, menfeng: 1, changbang: 2, lizhibang: 1 }),
        );
        assert.equal(result.defen, 4000);
        assert.deepEqual(result.fenpei, [-2200, 5600, -1200, -1200]);
    });

    test('liable player and discarder split yakuman ron under pao', () => {
        const result = settle(
            [{ name: '大三元', fanshu: '*', baojia: '+' }],
            'z5-', Majiang.Util.hule_param({ rule, menfeng: 1, changbang: 1, lizhibang: 1 }),
        );
        assert.equal(result.defen, 32000);
        assert.deepEqual(result.fenpei, [-16300, 33300, -16000, 0]);
    });

    for (const [han, childRon, childShare, dealerChild, dealerRon, dealerShare] of [
        [1, 1000, 500, 500, 1500, 1000], [2, 2000, 1000, 1000, 3000, 1500],
        [3, 3000, 1000, 2000, 5000, 2000], [4, 4000, 1500, 3000, 8000, 3000],
        [5, 8000, 2000, 4000, 12000, 4000], [6, 12000, 3000, 6000, 18000, 6000],
        [7, 12000, 3000, 6000, 18000, 6000], [8, 16000, 4000, 8000, 24000, 8000],
        [9, 16000, 4000, 8000, 24000, 8000], [10, 16000, 4000, 8000, 24000, 8000],
        [11, 24000, 6000, 12000, 36000, 12000], [12, 24000, 6000, 12000, 36000, 12000],
        [13, 32000, 8000, 16000, 48000, 18000],
    ]) {
        test(han + ' han settles using the published table for all four win types', () => {
            const scored = [{ id: 'serverless-api', name: 'AWS role', fanshu: han }];
            function points(menfeng, tile) {
                const result = settle(scored, tile, Majiang.Util.hule_param({ rule, menfeng }));
                assert.equal(result.fenpei[menfeng], result.defen);
                assert.equal(result.fu, undefined);
                return result.fenpei;
            }
            assert.deepEqual(points(1, 'z2+'), [0, childRon, -childRon, 0]);
            assert.deepEqual(points(1, null), [-dealerChild, dealerChild + 2 * childShare, -childShare, -childShare]);
            assert.deepEqual(points(0, 'z2+'), [dealerRon, -dealerRon, 0, 0]);
            assert.deepEqual(points(0, null), [3 * dealerShare, -dealerShare, -dealerShare, -dealerShare]);
        });
    }
});
