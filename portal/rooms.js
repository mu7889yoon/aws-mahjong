'use strict';

const roomPath = /^\/r\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/;
const statuses = new Map([
    ['starting', '部屋を準備しています…'],
    ['ready', '参加できます。ホストは空席にCPUを入れて対局を始められます。'],
    ['playing', '対局中です。参加済みの方は卓に戻れます。'],
    ['finished', '対局は終了しました。'],
    ['failed', '部屋を起動できませんでした。トップから作り直してください。'],
]);

const get = (id) => document.getElementById(id);
const match = roomPath.exec(window.location.pathname);

if (match) showRoom(match[1]);
else get('home').hidden = false;

let creationKey;
get('create').addEventListener('click', async () => {
    const button = get('create');
    if (button.disabled) return;

    button.disabled = true;
    get('create-message').textContent = '部屋を作成しています…';
    try {
        creationKey ??= crypto.randomUUID();
        const response = await fetch('/api/rooms', {
            method: 'POST',
            headers: { Accept: 'application/json', 'Idempotency-Key': creationKey },
            signal: AbortSignal.timeout(30_000),
        });
        if (response.status === 429) {
            get('create-message').textContent = '作成上限に達しました。時間をおいてお試しください。';
            return;
        }
        if (!response.ok) throw new Error('Room creation failed');
        const { id } = await response.json();
        const path = '/r/' + id;
        if (!roomPath.test(path)) throw new Error('Invalid room ID');
        window.location.assign(path);
    } catch {
        get('create-message').textContent = '部屋の作成を確認できませんでした。もう一度お試しください。';
    } finally {
        button.disabled = false;
    }
});

function showRoom(id) {
    const path = '/r/' + id;
    const invite = get('invite');
    const join = get('join');
    const table = get('table');

    get('room').hidden = false;
    invite.value = new URL(path, window.location.origin).href;
    get('join-message').hidden = new URLSearchParams(window.location.search).get('join') !== 'full';
    join.action = path + '/server/auth/';
    table.href = path + '/netplay.html';

    get('copy').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(invite.value);
            get('copy-message').textContent = '招待URLをコピーしました。';
        } catch {
            invite.focus();
            invite.select();
            get('copy-message').textContent = '選択したURLをコピーしてください。';
        }
    });

    async function refresh() {
        let delay = 5000;
        try {
            const response = await fetch('/api/rooms/' + id, {
                cache: 'no-store',
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(10_000),
            });
            if (response.status === 404 || response.status === 410) {
                get('room-status').textContent = '部屋が見つからないか、有効期限が切れました。';
                get('share').hidden = join.hidden = table.hidden = true;
                return;
            }
            if (!response.ok) throw new Error('Room lookup failed');

            const { status } = await response.json();
            if (!statuses.has(status)) throw new Error('Invalid room status');

            get('room-status').textContent = statuses.get(status);
            get('share').hidden = status === 'finished' || status === 'failed';
            join.hidden = status !== 'ready';
            table.hidden = status !== 'ready' && status !== 'playing' && status !== 'finished';
            table.textContent = status === 'finished' ? '牌譜を開く' : '卓に戻る';
            if (status === 'finished' || status === 'failed') return;
            if (status === 'starting') delay = 2000;
        } catch {
            get('room-status').textContent = '部屋の状態を確認できませんでした。接続を確認しています…';
        }
        window.setTimeout(refresh, delay);
    }

    refresh();
}
