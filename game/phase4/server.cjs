'use strict';

const { createServer } = require('node:http');
const { createRequire } = require('node:module');
const { createHash, randomBytes } = require('node:crypto');

const upstream = createRequire(require.resolve('@kobalab/majiang-server/package.json'));
const express = upstream('express');
const session = upstream('express-session');
const { Server } = upstream('socket.io');
const UpstreamGame = upstream('./lib/game');
const Majiang = upstream('@kobalab/majiang-core');
const presets = require('../.build/web/src/js/conf/rule.json');
const { CpuSeat } = require('./cpu-seat.cjs');

const ROOM_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const HOOK_PATH = '/aws/lambda-microvms/runtime/v1';
const digest = (value) => createHash('sha256').update(value).digest('hex');

class ReconnectableGame extends UpstreamGame {
    stop() {
        // Upstream pauses the game when its last socket leaves.
        super.stop();
    }

    disconnect(socket) {
        super.disconnect(socket);
        if (!this._players.some((seat) => seat && !(seat instanceof CpuSeat))) {
            this.stop();
        }
    }

    connect(socket) {
        super.connect(socket);
        if (this._stop) {
            this._stop = null;
            this.start();
        }
    }
}

function roomServer({ secure = true } = {}) {
    const app = express();
    const http = createServer(app);
    const io = new Server(http, { path: '/server/socket.io/' });
    const hooks = express();
    const players = new Map();
    let config;
    let sessionMiddleware;
    let match;
    let replay;
    let finishedAt;
    let state = 'starting';

    function configure(settings) {
        if (!ROOM_ID.test(settings.id) || !/^[0-9a-f]{64}$/.test(settings.hostHash)
            || !Number.isSafeInteger(settings.waitUntil)) {
            throw new Error('Invalid room configuration');
        }
        if (config) {
            if (config.id !== settings.id) throw new Error('A room is already configured');
            return;
        }
        config = settings;
        sessionMiddleware = session({
            name: 'mahjong-player',
            secret: randomBytes(32).toString('hex'),
            resave: false,
            saveUninitialized: false,
            proxy: secure,
            cookie: { path: '/r/' + config.id + '/', httpOnly: true, sameSite: 'lax', secure },
        });
        state = 'ready';
    }

    function host(request) {
        const cookie = /(?:^|;\s*)mahjong-host=([^;]+)/.exec(request.headers.cookie ?? '');
        return cookie !== null && digest(cookie[1]) === config.hostHash;
    }

    function broadcastRoom() {
        const seated = Array.from(players.values());
        const owner = seated.find((entry) => entry.host);
        const data = {
            room_no: config.id,
            hostUid: owner?.user.uid,
            allowCpu: true,
            user: seated.map(({ user, socket }) => ({ ...user, offline: !socket })),
        };
        for (const entry of seated) entry.socket?.emit('ROOM', data);
    }

    function start(socket, withCpu) {
        if (!host(socket.request) || state !== 'ready' || Date.now() >= config.waitUntil * 1000) {
            socket.emit('ERROR', 'この部屋では対局を開始できません');
            return;
        }

        const sockets = Array.from(players.values(), (entry) => entry.socket);
        if (sockets.some((entry) => !entry) || (!withCpu && sockets.length !== 4)) {
            socket.emit('ERROR', '入室済みのプレーヤーがそろってから開始してください');
            return;
        }

        const cpuSeats = Array.from({ length: 4 - sockets.length }, (_, index) => new CpuSeat(index + 1));
        const rule = Majiang.rule(presets['AWS麻雀 v2.0.1']);
        state = 'playing';
        match = new ReconnectableGame([...sockets, ...cpuSeats], (paipu) => {
            replay = paipu;
            finishedAt = Math.floor(Date.now() / 1000);
            state = paipu ? 'finished' : 'failed';
        }, rule, null, [5, 10, 5]);
        match.kaiju();
    }

    function loadSession(req, res, next) {
        if (!sessionMiddleware) return res.writeHead(503).end();
        // CloudFront strips the room prefix before forwarding the request.
        // Express session checks the original URL against the cookie path.
        req.originalUrl = '/r/' + config.id + req.url;
        if (secure) req.headers['x-forwarded-proto'] = 'https';
        return sessionMiddleware(req, res, next);
    }

    hooks.use(express.json({ limit: '16kb' }));
    hooks.post(HOOK_PATH + '/run', (req, res) => {
        try {
            configure(JSON.parse(req.body.runHookPayload));
            res.sendStatus(200);
        } catch {
            res.sendStatus(400);
        }
    });
    hooks.post(HOOK_PATH + '/ready', (_req, res) => res.sendStatus(200));
    app.get('/internal/room', (_req, res) => res.json({ status: state, finishedAt }));

    app.post('/server/auth/', loadSession, express.urlencoded({ extended: false, limit: '2kb' }), (req, res, next) => {
        const room = '/r/' + config.id;
        if (req.session.user) return res.redirect(303, room + '/netplay.html');
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (state !== 'ready' || name.length === 0 || name.length > 24 || Date.now() >= config.waitUntil * 1000) {
            return res.redirect(303, room);
        }

        const owner = host(req);
        const ownerSeated = Array.from(players.values()).some((entry) => entry.host);
        const capacity = owner || ownerSeated ? 4 : 3;
        if (players.size >= capacity || (owner && ownerSeated)) {
            return res.redirect(303, room + '?join=full');
        }

        const user = { name, uid: digest(req.sessionID).slice(0, 32) };
        players.set(user.uid, { user, host: owner });
        req.session.user = user;
        req.session.save((error) => {
            if (error) {
                players.delete(user.uid);
                return next(error);
            }
            return res.redirect(303, room + '/netplay.html');
        });
    });

    app.post('/server/logout', loadSession, (req, res, next) => {
        if (state === 'playing') return res.sendStatus(409);
        const player = players.get(req.session.user?.uid);
        if (player) {
            player.socket?.disconnect(true);
            players.delete(player.user.uid);
            if (state === 'ready') broadcastRoom();
        }
        req.session.destroy((error) => {
            if (error) return next(error);
            res.clearCookie('mahjong-player', { path: '/r/' + config.id + '/', secure, httpOnly: true, sameSite: 'lax' });
            return res.redirect(303, '/r/' + config.id);
        });
    });

    io.engine.use(loadSession);
    io.on('connection', (socket) => {
        const user = socket.request.session.user;
        socket.request.user = user;
        socket.emit('HELLO', user);
        if (!user) return socket.disconnect(true);

        const entry = players.get(user.uid);
        if (!entry) return socket.disconnect(true);

        // A new connection from the same session replaces a stale socket.
        if (entry.socket) entry.socket.disconnect(true);
        entry.socket = socket;

        if (state === 'playing') match.connect(socket);
        if (state === 'ready') broadcastRoom();
        if (state === 'finished') socket.emit('END', replay);

        socket.on('START', (withCpu) => start(socket, withCpu === true));
        socket.on('disconnect', () => {
            if (entry.socket !== socket) return;
            delete entry.socket;
            if (state === 'playing') match.disconnect(socket);
            if (state === 'ready') broadcastRoom();
        });
    });

    return { configure, http, hooks };
}

module.exports = { roomServer };

if (require.main === module) {
    const { http, hooks } = roomServer();
    http.listen(8080, '0.0.0.0');
    hooks.listen(9000, '0.0.0.0');
}
