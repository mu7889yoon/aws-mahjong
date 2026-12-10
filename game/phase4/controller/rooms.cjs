'use strict';

const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { isIP } = require('node:net');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
    DynamoDBDocumentClient, GetCommand, TransactWriteCommand, UpdateCommand,
} = require('@aws-sdk/lib-dynamodb');
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
const {
    LambdaMicrovmsClient, RunMicrovmCommand, GetMicrovmCommand,
    CreateMicrovmAuthTokenCommand, TerminateMicrovmCommand,
} = require('@aws-sdk/client-lambda-microvms');

const env = process.env;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ maxAttempts: 2 }), {
    marshallOptions: { removeUndefinedValues: true },
});
const ssm = new SSMClient({ maxAttempts: 2 });
const microvms = new LambdaMicrovmsClient({ maxAttempts: 1 });
const table = env.ROOMS_TABLE;
const lifetime = Number(env.MAX_LIFETIME_SECONDS);
const idleWait = Number(env.WAIT_SECONDS);
const finishGrace = Number(env.FINISH_GRACE_SECONDS);
const ipWindow = Number(env.IP_WINDOW_SECONDS);
const slots = Array.from({ length: Number(env.MAX_ACTIVE_ROOMS) }, (_, index) => 'SLOT#' + index);
const roomId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: env.CREATION_TIME_ZONE, dateStyle: 'short' });
const archivePeriod = 86400 * 2;
const seconds = () => Math.floor(Date.now() / 1000);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const signed = (value) => createHmac('sha256', env.API_ORIGIN_SECRET).update(value).digest('hex');

function response(statusCode, body, cookies) {
    return {
        statusCode,
        headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
        body: JSON.stringify(body),
        cookies,
    };
}

async function get(pk) {
    const { Item } = await db.send(new GetCommand({ TableName: table, Key: { pk }, ConsistentRead: true }));
    return Item;
}

function put(item, condition = {}) {
    return { Put: { TableName: table, Item: item, ...condition } };
}

function remove(pk, condition = {}) {
    return { Delete: { TableName: table, Key: { pk }, ...condition } };
}

function transaction(items) {
    return db.send(new TransactWriteCommand({ TransactItems: items }));
}

const absent = { ConditionExpression: 'attribute_not_exists(pk)' };
const isConflict = (error) => error.name === 'ConditionalCheckFailedException'
    || error.name === 'TransactionCanceledException' && error.CancellationReasons?.some(
        (reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict',
    );

async function reserve(key, ip, imageVersion) {
    const requestKey = 'REQUEST#' + hash(key);
    const ipKey = 'IP#' + signed('ip:' + ip);
    const id = randomUUID();
    const hostToken = signed('host:' + key + ':' + id);

    for (let attempt = 0; attempt < 5; attempt++) {
        const time = seconds();
        const dayKey = 'DAY#' + calendar.format(time * 1000);
        const [previous, daily, recent, ...active] = await Promise.all([
            get(requestKey), get(dayKey), get(ipKey), ...slots.map(get),
        ]);
        if (previous) return get('ROOM#' + previous.id);

        const freeSlot = slots.find((_, index) => !active[index]);
        const attempts = recent?.attempts.filter((timeOfAttempt) => timeOfAttempt > time - ipWindow) ?? [];
        if (!freeSlot || daily?.count >= Number(env.MAX_DAILY_ROOMS)
            || attempts.length >= Number(env.MAX_CREATIONS_PER_IP)) {
            return undefined;
        }

        const room = {
            pk: 'ROOM#' + id, id, slot: freeSlot, imageVersion,
            status: 'starting', hostHash: hash(hostToken),
            launchBy: time + 120, waitUntil: time + idleWait, hardUntil: time + lifetime,
        };
        try {
            await transaction([
                put(room, absent),
                put({ pk: freeSlot, id }, absent),
                put({ pk: requestKey, id, ttl: time + archivePeriod }, absent),
                put(
                    { pk: ipKey, attempts: [...attempts, time], revision: (recent?.revision ?? 0) + 1, ttl: time + ipWindow },
                    recent ? { ConditionExpression: 'revision = :revision', ExpressionAttributeValues: { ':revision': recent.revision } } : absent,
                ),
                { Update: {
                    TableName: table,
                    Key: { pk: dayKey },
                    UpdateExpression: 'SET #ttl = :ttl ADD #count :one',
                    ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
                    ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
                    ExpressionAttributeValues: { ':one': 1, ':limit': Number(env.MAX_DAILY_ROOMS), ':ttl': time + archivePeriod },
                } },
            ]);
            return room;
        } catch (error) {
            if (!isConflict(error)) throw error;
        }
    }
    throw new Error('Room reservation contention');
}

function ownership(room) {
    return {
        ConditionExpression: 'worker = :worker',
        ExpressionAttributeValues: { ':worker': room.worker },
    };
}

function routeKey(room) {
    return 'ROUTE#' + room.id;
}

async function saveRoom(room, routing) {
    await transaction([put(room, ownership(room)), ...(routing ? [routing] : [])]);
}

async function releaseRoom(room) {
    const stoppedAt = seconds();
    const stopped = { ...room, stoppedAt, ttl: stoppedAt + archivePeriod };
    delete stopped.originToken;
    await transaction([
        put(stopped, ownership(room)),
        remove(routeKey(room)),
        remove(room.slot, {
            ConditionExpression: 'id = :id',
            ExpressionAttributeValues: { ':id': room.id },
        }),
    ]);
    return stopped;
}

function microvm(Command, input) {
    return microvms.send(new Command(input), { abortSignal: AbortSignal.timeout(4500) });
}

function endpointHost(endpoint) {
    const host = String(endpoint ?? '').replace(/^https:\/\//, '');
    const suffix = '.lambda-microvm.' + env.AWS_REGION + '.on.aws';
    if (!host.endsWith(suffix) || !/^(?:mvm-|microvm-)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(host.slice(0, -suffix.length))) {
        throw new Error('Unexpected MicroVM endpoint');
    }
    return host;
}

async function launch(room) {
    const time = seconds();
    if (time >= room.launchBy && !room.runAttempted) {
        return releaseRoom({ ...room, status: 'failed' });
    }
    const priorAttempt = room.runAttempted;
    room.runAttempted = true;
    if (time >= room.launchBy) room.status = 'failed';
    await saveRoom(room);

    let result;
    try {
        result = await microvm(RunMicrovmCommand, {
            imageIdentifier: env.MICROVM_IMAGE_ARN,
            imageVersion: room.imageVersion,
            clientToken: room.id,
            maximumDurationInSeconds: lifetime,
            ingressNetworkConnectors: [env.HTTP_INGRESS_ARN],
            executionRoleArn: env.MICROVM_RUNTIME_ROLE_ARN,
            logging: { cloudWatch: { logGroup: env.MICROVM_RUNTIME_LOG_GROUP } },
            runHookPayload: JSON.stringify({ id: room.id, hostHash: room.hostHash, waitUntil: room.waitUntil }),
        });
    } catch (error) {
        if (!priorAttempt && ['ValidationException', 'ResourceNotFoundException', 'AccessDeniedException', 'ServiceQuotaExceededException'].includes(error.name)) {
            return releaseRoom({ ...room, status: 'failed' });
        }
        // Recover an ambiguous response by replaying exactly the same launch request.
        // Keep the slot until a MicroVM ID is known and any resulting VM has terminated.
        throw error;
    }
    room.microvmId = result.microvmId;
    await saveRoom(room);
    return room;
}

async function stop(room, status) {
    room.status = status;
    room.stopRequested = true;
    await saveRoom(room, remove(routeKey(room)));

    if (!room.stopSentAt || seconds() - room.stopSentAt >= 60) {
        try {
            await microvm(TerminateMicrovmCommand, { microvmIdentifier: room.microvmId });
            room.stopSentAt = seconds();
            await saveRoom(room);
        } catch (error) {
            if (error.name !== 'ResourceNotFoundException') throw error;
        }
    }
    return room;
}

async function observe(room) {
    if (!room.microvmId) return launch(room);

    const time = seconds();
    let vm;
    try {
        vm = await microvm(GetMicrovmCommand, { microvmIdentifier: room.microvmId });
    } catch (error) {
        if (error.name !== 'ResourceNotFoundException') throw error;
        if (room.stopSentAt && time >= room.stopSentAt + 30) return releaseRoom(room);
        return room;
    }
    if (vm.state === 'TERMINATED') {
        return releaseRoom({ ...room, status: room.status === 'starting' ? 'failed' : finishStatus(room) });
    }
    if (vm.state === 'TERMINATING') return room;
    if (room.stopRequested || time >= room.hardUntil) return stop(room, finishStatus(room));
    if (room.status === 'starting' && time >= room.launchBy) return stop(room, 'failed');
    if (room.status === 'failed') return stop(room, 'failed');
    if (vm.state !== 'RUNNING') return room;

    if (!room.originToken) {
        room.domainName = endpointHost(vm.endpoint);
        const { authToken } = await microvm(CreateMicrovmAuthTokenCommand, {
            microvmIdentifier: room.microvmId,
            expirationInMinutes: 60,
            allowedPorts: [{ port: Number(env.ROOM_PORT) }],
        });
        room.originToken = authToken['X-aws-proxy-auth'];
        await saveRoom(room);
    }

    const health = await fetch('https://' + room.domainName + '/internal/room', {
        headers: { 'X-aws-proxy-auth': room.originToken },
        redirect: 'error',
        signal: AbortSignal.timeout(4500),
    });
    if (!health.ok) throw new Error('MicroVM health check failed');
    const { status, finishedAt } = await health.json();
    if (status === 'starting') return room;
    if (status === 'failed') return stop(room, 'failed');
    if (!['ready', 'playing', 'finished'].includes(status)) throw new Error('Unexpected MicroVM state');

    const serveUntil = status === 'finished' ? Math.min(room.hardUntil, finishedAt + finishGrace) : room.hardUntil;
    if (!Number.isSafeInteger(serveUntil)) throw new Error('Invalid match timestamp');
    if (time >= serveUntil || (status === 'ready' && time >= room.waitUntil)) return stop(room, 'finished');

    room.status = status;
    await saveRoom(room, put({
        pk: routeKey(room), domainName: room.domainName, originToken: room.originToken, serveUntil, ttl: serveUntil,
    }));
    return room;
}

function finishStatus(room) {
    return room.status === 'failed' || room.status === 'starting' ? 'failed' : 'finished';
}

async function advance(room) {
    if (room.stoppedAt) return room;

    const worker = randomUUID();
    let leased;
    try {
        ({ Attributes: leased } = await db.send(new UpdateCommand({
            TableName: table,
            Key: { pk: room.pk },
            UpdateExpression: 'SET worker = :worker, leaseUntil = :lease',
            ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(stoppedAt) AND (attribute_not_exists(leaseUntil) OR leaseUntil < :now)',
            ExpressionAttributeValues: { ':worker': worker, ':lease': seconds() + 35, ':now': seconds() },
            ReturnValues: 'ALL_NEW',
        })));
    } catch (error) {
        if (isConflict(error)) return room;
        throw error;
    }

    try {
        return await observe(leased);
    } catch (error) {
        console.error('Room reconciliation deferred', room.id, error.name);
        return leased;
    } finally {
        await db.send(new UpdateCommand({
            TableName: table,
            Key: { pk: room.pk },
            UpdateExpression: 'REMOVE worker, leaseUntil',
            ...ownership(leased),
        }));
    }
}

async function sweep() {
    const active = await Promise.all(slots.map(get));
    await Promise.all(active.filter(Boolean).map(async ({ id }) => {
        const room = await get('ROOM#' + id);
        if (room) await advance(room);
    }));
}

function viewerIp(address) {
    const pos = address?.lastIndexOf(':');
    if (!Number.isInteger(pos) || pos <= 0) return undefined;
    const addressPart = address.slice(0, pos).replace(/^\[|\]$/g, '');
    return isIP(addressPart) ? addressPart : undefined;
}

function authorized(value) {
    const expected = Buffer.from(env.API_ORIGIN_SECRET);
    const actual = Buffer.from(value ?? '');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function publicRoom(room) {
    return { id: room.id, status: room.status };
}

async function createRoom(headers) {
    const key = headers['idempotency-key'] ?? randomUUID();
    const clientIp = viewerIp(headers['cloudfront-viewer-address']);
    if (!clientIp || !/^[A-Za-z0-9_-]{16,128}$/.test(key)) return response(400, { error: 'invalid-request' });

    const prior = await get('REQUEST#' + hash(key));
    let room;
    if (prior) {
        room = await get('ROOM#' + prior.id);
        if (!room) return response(410, { error: 'room-expired' });
    } else {
        const { Parameter } = await ssm.send(new GetParameterCommand({ Name: env.RELEASE_PARAMETER }));
        const release = JSON.parse(Parameter.Value).current;
        if (!/^\d+\.\d+$/.test(release?.imageVersion ?? '')) return response(503, { error: 'release-unavailable' });
        room = await reserve(key, clientIp, release.imageVersion);
        if (!room) return response(429, { error: 'creation-limit' });
    }
    room = await advance(room);
    const token = signed('host:' + key + ':' + room.id);
    return response(202, publicRoom(room), [
        'mahjong-host=' + token + '; Path=/r/' + room.id + '/; Max-Age=' + lifetime + '; HttpOnly; Secure; SameSite=Lax',
    ]);
}

exports.handler = async (event) => {
    if (event.source === 'aws.events' && event['detail-type'] === 'Scheduled Event') {
        await sweep();
        return;
    }

    const headers = event.headers ?? {};
    if (!authorized(headers['x-mahjong-api-origin'])) return response(403, { error: 'forbidden' });
    if (event.routeKey === 'POST /api/rooms') {
        if (headers.origin !== env.PUBLIC_ORIGIN) return response(403, { error: 'forbidden' });
        return createRoom(headers);
    }
    const id = event.pathParameters?.id;
    if (event.routeKey !== 'GET /api/rooms/{id}' || !roomId.test(id ?? '')) return response(404, { error: 'room-not-found' });
    const room = await get('ROOM#' + id);
    if (!room) return response(404, { error: 'room-not-found' });
    return response(200, publicRoom(await advance(room)));
};
