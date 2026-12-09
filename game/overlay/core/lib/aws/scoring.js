"use strict";

const { roles, baseIds, honorIds, kanBySignature, pressoSignature, signature, replaces } = require('./catalog');
const { tilesOf } = require('./tiles');

// Child ron / child tsumo (non-dealer and dealer) / dealer ron / dealer tsumo.
const points = [
    [0, 0, 0, 0, 0],
    [1000, 500, 500, 1500, 1000],
    [2000, 1000, 1000, 3000, 1500],
    [3000, 1000, 2000, 5000, 2000],
    [4000, 1500, 3000, 8000, 3000],
    [8000, 2000, 4000, 12000, 4000],
    [12000, 3000, 6000, 18000, 6000],
    [16000, 4000, 8000, 24000, 8000],
    [24000, 6000, 12000, 36000, 12000],
    [32000, 8000, 16000, 48000, 18000],
];

const green = new Set(['s1','s2','s3','s4','s5','s6','z6']);
const drPatterns = [
    ['p5','p3','m2','s7','s3'],
    ['p5','p3','m3','s7','s2'],
];

const signatureToRole = new Map(baseIds.flatMap(id =>
    roles[id].patterns.map(tiles => [signature(tiles), id])));

function award(id, closed, count = 1) {
    const yaku = roles[id];
    const han = closed || yaku.openHan == null ? yaku.han : yaku.openHan;
    return { id, name: yaku.name, fanshu: yaku.han === 13 ? '*' : han * count };
}

function awsRoles(melds, closed) {
    const groups = melds.map(tilesOf);
    const all = groups.flat();
    if (groups.length === 7 && closed) {
        const pairs = groups.map(group => group[0]);
        const winds = new Set(pairs.filter(tile => /^z[1-4]$/.test(tile)));
        if (winds.size === 2 && drPatterns.some(pattern => pattern.every(tile => pairs.includes(tile)))) {
            return [award('dr-architecture', closed)];
        }
    }
    if ((groups.length === 5 || groups.length === 7) && all.every(tile => green.has(tile))) {
        return [award('aws-all-green', closed)];
    }
    if (groups.length !== 5) return [];

    const counts = new Map();
    const result = [];
    function increment(id) {
        counts.set(id, (counts.get(id) || 0) + 1);
    }

    for (const group of groups.slice(1)) {
        let id = signatureToRole.get(signature(group));
        if (!id && group.length === 4) {
            // An ordinary kan still counts for the corresponding triplet role.
            if (group.every(tile => tile === group[0])) id = signatureToRole.get(signature(group.slice(1)));
            else id = kanBySignature.get(signature(group));
        }
        if (!id) {
            id = honorIds.find(id => group.length >= 3 && group.every(tile => tile === roles[id].patterns[0][0]));
        }
        if (id) increment(id);
    }
    if (closed && counts.has('serverless-api') && groups.some(group => signature(group) === pressoSignature)) {
        result.push(award('serverlesspresso', closed));
    }
    for (const [id, count] of counts) {
        if (id === 'blue-green-deploy-kan' && !closed) continue;
        result.push(award(id, closed, count));
    }
    if (closed && [...counts].some(([id, count]) => baseIds.includes(id) && count >= 3)) {
        result.push(award('aws-three-concealed-triples1', closed));
    }
    else if (closed && [...counts].some(([id, count]) => baseIds.includes(id) && count >= 2)) {
        result.push(award('redundancy', closed));
    }
    return result;
}

function combine(ordinary, aws) {
    if (aws.some(role => role.fanshu === '*')) {
        return [...ordinary.filter(role => typeof role.fanshu === 'string'), ...aws.filter(role => role.fanshu === '*')];
    }
    if (ordinary.some(role => typeof role.fanshu === 'string')) return ordinary;
    const suppressed = new Set(aws.flatMap(role => replaces[role.id] || []));
    return [...ordinary, ...aws].filter(role => !suppressed.has(role.id ?? role.name));
}

function settle(hupai, rongpai, param) {
    const { menfeng, rule } = param;
    const { changbang, lizhibang } = param.jicun;
    const fenpei = [0, 0, 0, 0];
    const yakuman = hupai.filter(role => typeof role.fanshu === 'string');
    const damanguan = yakuman.length
        ? rule['役満の複合あり'] ? yakuman.reduce((sum, role) => sum + role.fanshu.length, 0) : 1
        : 0;
    const fanshu = damanguan ? undefined : hupai.reduce((sum, role) => sum + role.fanshu, 0);
    if (!damanguan && !hupai.some(role => role.id)) {
        return { hupai, fanshu, defen: 0, fenpei, awsMahjong: true, zeroPointWin: true };
    }

    const row = damanguan || fanshu >= 13 ? 9
              : fanshu >= 11 ? 8 : fanshu >= 8 ? 7 : fanshu >= 6 ? 6 : fanshu;
    const multiplier = damanguan || 1;
    const [childRon, childShare, childDealerShare, dealerRon, dealerShare] = points[row];
    const payer = rongpai ? (menfeng + { '+': 1, '=': 2, '-': 3 }[rongpai[2]]) % 4 : null;
    const liable = rule['役満パオあり'] ? yakuman.find(role => role.baojia) : null;
    let liability = 0;
    if (liable) {
        const seat = (menfeng + { '+': 1, '=': 2, '-': 3 }[liable.baojia]) % 4;
        const covered = Math.min(liable.fanshu.length, multiplier);
        const fullPayment = payer == null
            ? (menfeng === 0 ? dealerShare * 3 : childShare * 2 + childDealerShare)
            : (menfeng === 0 ? dealerRon : childRon);
        liability = payer != null && seat !== payer ? fullPayment * covered / 2 : fullPayment * covered;
        fenpei[seat] -= liability;
        if (payer == null) {
            for (let seat = 0; seat < 4; seat++) {
                if (seat !== menfeng) {
                    fenpei[seat] -= (menfeng === 0 ? dealerShare : seat === 0 ? childDealerShare : childShare)
                        * (multiplier - covered);
                }
            }
            fenpei[seat] -= changbang * 300;
        }
    }
    if (payer != null) fenpei[payer] -= (menfeng === 0 ? dealerRon : childRon) * multiplier - liability + changbang * 300;
    else if (!liable) {
        for (let seat = 0; seat < 4; seat++) {
            if (seat !== menfeng) {
                fenpei[seat] -= (menfeng === 0 ? dealerShare : seat === 0 ? childDealerShare : childShare)
                    * multiplier + changbang * 100;
            }
        }
    }
    const defen = -fenpei.reduce((sum, amount) => sum + amount, 0) - changbang * 300;
    fenpei[menfeng] = defen + changbang * 300 + lizhibang * 1000;
    return { hupai, fanshu, damanguan: damanguan || undefined, defen, fenpei, awsMahjong: true };
}

module.exports = { awsRoles, combine, settle };
