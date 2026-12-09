"use strict";

const { yakus } = require('./yaku.json');

function parseTiles(text) {
    return [...text.matchAll(/([1-9]+)([mpsz])/g)]
        .flatMap(([, ranks, suit]) => [...ranks].map(rank => suit + rank));
}

const roles = Object.fromEntries(yakus.map(yaku => [yaku.id, {
    id: yaku.id,
    name: yaku.name,
    han: yaku.han,
    openHan: yaku.hanOpen,
    pon: yaku.isPonAllowed,
    chi: yaku.isChiAllowed,
    patterns: yaku.sampleMpszList.map(parseTiles),
}]));

function signature(tiles) {
    return [...tiles].sort().join('');
}

// Families that change the hand decomposition, and those that only score it.
const cdpIds = [
    'static-site-hosting', 'serverless-api', 'event-driven-architecture',
    'web-application', 'in-memory-cache', 'batch', 'migration', 'job-observer',
];
const baseIds = [...cdpIds, 'cicd-pipeline', 'rag-agent', 'master-replica'];
const kanIds = ['cicd-pipeline-kan', 'web-application-kan', 'blue-green-deploy-kan'];
const honorIds = ['kiro', 'cost-explorer', 'iam'];
const mixedGroups = cdpIds.flatMap(id => roles[id].patterns.map(tiles => ({
    tiles, signature: signature(tiles), id,
})));
const mixedBySignature = new Map(mixedGroups.map(group => [group.signature, group.id]));
const kanBySignature = new Map(kanIds.flatMap(id =>
    roles[id].patterns.map(tiles => [signature(tiles), id])));

const pressoComplement = roles.serverlesspresso.patterns[0].slice(3);
const pressoSignature = signature(pressoComplement);

// The catalog describes non-combination for specific roles in prose. The
// legacy precedences fill in the pairs that the public descriptions omit.
const replaces = {
    kiro: ['翻牌 白'],
    'cost-explorer': ['翻牌 發'],
    iam: ['翻牌 中'],
    'cicd-pipeline-kan': ['cicd-pipeline'],
    'web-application-kan': ['web-application'],
    redundancy: ['一盃口'],
    'aws-three-concealed-triples1': ['三暗刻', 'redundancy'],
    serverlesspresso: ['serverless-api'],
};

module.exports = {
    roles, signature, cdpIds, baseIds, kanIds, honorIds, mixedGroups,
    mixedBySignature, kanBySignature, pressoComplement, pressoSignature, replaces,
};
