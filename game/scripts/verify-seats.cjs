async page => {
    // Executed by playwright-cli run-code --filename, against the real server.
    const url = new URL('/netplay.html', page.url()).href;
    const browser = page.context().browser();
    const contexts = [];
    const seats = [];
    const timeout = 10000;
    const errors = [];
    const board = '#board > .board';
    const hand = board + ' > .shoupai.main .bingpai';

    function assert(condition, message) {
        if (!condition) throw new Error(message);
    }

    function listen(seat, tab) {
        tab.on('pageerror', error => errors.push(`seat ${seat + 1}: ${error.message}`));
        tab.on('websocket', socket => {
            socket.on('framereceived', ({ payload }) => {
                if (typeof payload !== 'string' || !payload.startsWith('42[')) return;
                const [channel, data] = JSON.parse(payload.slice(2));
                if (channel === 'GAME') seats[seat].messages.push(data);
                if (channel === 'END') seats[seat].messages.push({ end: data });
            });
        });
    }

    async function firstEvent(seat, key, condition = () => true) {
        for (let tries = 0; tries < 125; tries++) {
            const found = seats[seat].messages.find(item => item[key] && condition(item[key]));
            if (found) return found[key];
            await new Promise(resolve => setTimeout(resolve, 80));
        }
        throw new Error(`Timed out waiting for ${key} at seat ${seat + 1}; last messages: `
            + JSON.stringify(seats[seat].messages.slice(-6)));
    }

    function click(seat, selector) {
        return seats[seat].tab.locator(selector).click({ timeout });
    }

    async function discardDraw(seat, tile) {
        const tab = seats[seat].tab;
        const pass = tab.locator('#board .player-button .cansel:visible');
        const discard = tab.locator(`#board .shoupai.main .zimo .pai[data-pai="${tile}"][tabindex]`);
        await discard.or(pass).first().waitFor({ timeout });
        if (await pass.isVisible()) await pass.click();
        await discard.click({ timeout });
    }

    async function moveTile(tab, source, target, { touch, before = false, cancel = false } = {}) {
        const from = await source.boundingBox();
        const to = await target.boundingBox();
        assert(from && to, 'Cannot drag tiles that are outside the hand');
        const x = from.x + from.width / 2;
        const y = from.y + from.height / 2;
        const targetX = to.x + to.width * (before ? 0.25 : 0.75);

        if (touch) {
            await touch.send('Input.dispatchTouchEvent', {
                type: 'touchStart', touchPoints: [{ x, y }],
            });
            for (let step = 1; step <= 8; step++) {
                await touch.send('Input.dispatchTouchEvent', {
                    type: 'touchMove', touchPoints: [{ x: x + (targetX - x) * step / 8, y }],
                });
            }
            await touch.send('Input.dispatchTouchEvent', {
                type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [],
            });
        }
        else {
            await tab.mouse.move(x, y);
            await tab.mouse.down();
            await tab.mouse.move(targetX, y, { steps: 8 });
            await tab.mouse.up();
        }
    }

    function handTiles(tab) {
        return tab.locator(hand + ' .pai').evaluateAll(tiles => tiles.map(tile => tile.dataset.pai));
    }

    async function skipOptionalCalls(excluded) {
        for (let attempt = 0; attempt < 10; attempt++) {
            const active = await Promise.all(seats.map(async ({ tab }, seat) => {
                if (excluded.includes(seat)) return false;
                const button = tab.locator('#board .player-button .cansel:visible');
                if (!await button.isVisible()) return false;
                await button.click();
                return true;
            }));
            if (active.every(value => !value) && attempt > 2) return;
            await new Promise(resolve => setTimeout(resolve, 120));
        }
    }

    async function checkTiles(tiles) {
        await tiles.first().waitFor({ timeout });
        await tiles.evaluateAll(async imgs => {
            for (const img of imgs) {
                await img.decode();
                const tile = img.dataset.pai;
                const file = tile === '_' ? 'pai' : tile;
                const scale = tile === '_' || /^[mps]0$/.test(tile) ? 1 : 2;
                if (!img.src.endsWith('/img/' + file + '.gif')
                    || img.naturalWidth !== 80 * scale || img.naturalHeight !== 112 * scale) {
                    throw new Error('Wrong image for ' + tile + ': ' + img.src);
                }
            }
        });
    }

    async function checkMeld(tab, label, expected, rotated) {
        const meld = tab.locator(`${board} > .shoupai .fulou .mianzi[aria-label="${label}"]`);
        await meld.waitFor({ timeout });
        const ids = await meld.locator('.pai').evaluateAll(images => images.map(img => img.dataset.pai));
        assert(ids.sort().join(',') === expected, `Wrong tiles for ${label}: ${ids}`);
        await checkTiles(meld.locator('.pai'));
        if (rotated) {
            assert(await meld.locator('.rotate .pai').getAttribute('data-pai') === rotated,
                `Wrong sideways tile for ${label}`);
            const transform = await meld.locator('.rotate').evaluate(node => getComputedStyle(node).transform);
            assert(transform !== 'none', `No rotation applied for ${label}`);
        }
    }

    async function checkReplay(tab, record) {
        // Observe the real viewer opened from the saved game.
        await tab.evaluate(() => {
            const start = Majiang.UI.Paipu.prototype.start;
            Majiang.UI.Paipu.prototype.start = function (...args) {
                window.phase3Viewer = this;
                return start.apply(this, args);
            };
        });
        await tab.locator('#file .replay:visible').first().click({ timeout });
        await tab.keyboard.press('ArrowDown'); // Deal East 1.
        await tab.keyboard.press('i');
        assert(await tab.evaluate(() => phase3Viewer._analyzer._rule.awsMahjong) === '2.0.1',
            'Replay analyzer did not load the saved AWS rule');
        const runs = [
            { round: 0, event: 'gang', label: 'CI/CDカン', expected: 'p6,p7,p8,p9',
                observed: 'p6,p7,p8,p9' },
            { round: 1, event: 'fulou', label: 'Webアプリケーション カン', expected: 'm2,p3,s7,s9',
                observed: 'm2,p3,s7', rotated: 's9' },
        ];
        for (const run of runs) {
            const index = record.log[run.round].findIndex(entry => entry[run.event]?.m.startsWith('@'));
            assert(index > 0, `Missing ${run.label} in saved record`);
            const deltas = await tab.evaluate(({ run, index }) => {
                const viewer = phase3Viewer;
                const tiles = run.expected.split(',');
                function count(viewpoint) {
                    viewer.viewpoint(viewpoint);
                    viewer.seek(run.round, index - 1);
                    const read = () => tiles.map(([s, n]) => viewer._analyzer._suanpai._paishu[s][n]);
                    const before = read();
                    // Play through both the call announcement and the tile reveal.
                    viewer.next();
                    const speaker = document.querySelector('#board .board .say:not(.hide)');
                    if (!speaker?.textContent.includes('カン')) throw new Error('Expected a kan announcement');
                    viewer.next();
                    return before.map((num, i) => num - read()[i]);
                }
                const caller = (viewer._paipu.qijia + run.round
                    + viewer._paipu.log[run.round][index][run.event].l) % 4;
                return { other: count((caller + 1) % 4), own: count(caller) };
            }, { run, index });
            const expected = run.expected.split(',').map(tile => Number(run.observed.split(',').includes(tile)));
            assert(deltas.other.join(',') === expected.join(',') && deltas.own.every(num => num === 0),
                `Wrong visible tile counts for ${run.label}: ${JSON.stringify(deltas)}`);
            await checkMeld(tab, run.label, run.expected, run.rotated);
        }
    }

    async function checkLegacyReplay(tab) {
        const record = await tab.evaluate(() => {
            const players = Array.from({ length: 4 }, () => ({ action() {} }));
            const game = new Majiang.Game(players, null, Majiang.rule(), '標準ルールの牌譜');
            game._sync = true;
            game.kaiju(0);
            game.qipai();
            game.zimo();
            return game._paipu;
        });
        assert(!record.rule, 'Expected an upstream record without a rule field');
        const legacy = await tab.context().newPage();
        legacy.on('pageerror', error => errors.push('legacy replay: ' + error.message));
        await legacy.addInitScript(record => {
            localStorage.setItem('Majiang.paipu', JSON.stringify([record]));
        }, record);
        await legacy.goto(new URL('/paipu.html', url).href);
        await legacy.locator('#file .replay:visible').first().click({ timeout });
        await legacy.keyboard.press('ArrowDown'); // Deal.
        await legacy.keyboard.press('i');
        await legacy.locator('#board > .analyzer .shoupai .row').first().waitFor({ timeout });
        await legacy.keyboard.press('ArrowDown'); // First draw.
        await legacy.locator(`${board} > .shoupai .zimo .pai:visible`).first().waitFor({ timeout });
        assert(await legacy.locator(hand + ' .hand-reorderable').count() === 0,
            'Replay tiles should keep their original controls');
        await legacy.close();
    }

    try {
        for (let seat = 0; seat < 4; seat++) {
            const context = await browser.newContext({
                viewport: { width: 1024, height: 800 }, hasTouch: true,
            });
            contexts.push(context);
            const tab = await context.newPage();
            seats.push({ tab, messages: [] });
            listen(seat, tab);
        }
        await Promise.all(seats.map(async ({ tab }, seat) => {
            await tab.goto(url);
            await tab.locator('#title form.local input[name=name]').fill(`検証席${seat + 1}`, { timeout });
            await tab.locator('#title form.local input[type=submit]').click({ timeout });
            await tab.locator('#file .netplay form.room').last().waitFor({ timeout });
        }));

        await click(0, '#file input[value=ルーム作成]');
        const room = seats[0].tab.locator('#room input[name=room_no]');
        await room.waitFor({ timeout });
        const code = await room.inputValue();
        assert(code, 'A room code was not assigned');
        for (let seat = 1; seat < 4; seat++) {
            await seats[seat].tab.locator('#file input[name=room_no]').fill(code, { timeout });
            await click(seat, '#file input[value=入室]');
            await seats[0].tab.locator('#room ul.room li.user').nth(seat).waitFor({ timeout });
        }
        const host = seats[0].tab;
        assert(await host.locator('#room select[name=rule]').inputValue() === 'AWS麻雀 v2.0.1',
            'AWS Mahjong was not the default preset');
        await click(0, '#room input[value=対局開始]');
        const starters = await Promise.all(seats.map((_, seat) => firstEvent(seat, 'kaiju')));
        assert(new Set(starters.map(data => data.id)).size === 4, 'Four distinct player IDs are required');
        assert(starters.every(data => data.rule.awsMahjong === '2.0.1'), 'Incorrect preset on the wire');
        await Promise.all(seats.map((_, seat) => click(seat, '#board .kaiju')));

        const results = [];
        for (let round = 0; round < 4; round++) {
            const hands = await Promise.all(seats.map((_, seat) =>
                firstEvent(seat, 'qipai', data => data.zhuangfeng === 0 && data.jushu === round)));
            assert(hands.every(data => data.shoupai.filter(Boolean).length === 1), 'Private hands leaked to another seat');

            const initialDealer = starters[0].qijia ?? 0;
            const dealer = starters.findIndex(data => data.id === (initialDealer + round) % 4);
            const south = starters.findIndex(data => data.id === (initialDealer + round + 1) % 4);
            const winner = round === 1 ? south : dealer;
            if (round === 0) {
                const tab = seats[dealer].tab;
                const tiles = tab.locator(hand + ' .pai');
                await checkTiles(tiles);
                await checkTiles(tab.locator(`${board} > .score .shan .pai`));
                await moveTile(tab, tiles.first(), tiles.nth(3));
                assert((await handTiles(tab)).slice(0, 4).join(',') === 'm2,m3,m4,m1',
                    'A desktop drag should move the tile without clicking another action');
                await click(dealer, '#board .player-button .gang');
                await Promise.all(seats.map(async ({ tab }, seat) => {
                    await firstEvent(seat, 'gang', data => data.m.startsWith('@') && /p6/.test(data.m));
                    await checkMeld(tab, 'CI/CDカン', 'p6,p7,p8,p9');
                }));
                await firstEvent(dealer, 'gangzimo', data => data.l === 0);
                assert((await handTiles(tab)).slice(0, 4).join(',') === 'm2,m3,m4,m1',
                    'The manual order should survive a concealed kan and its replacement draw');
                await click(dealer, '#board .player-button .zimo');
            }
            else if (round === 1) {
                const tab = seats[dealer].tab;
                const mobile = await tab.context().newCDPSession(tab);
                await mobile.send('Emulation.setDeviceMetricsOverride', {
                    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
                });
                const drawn = tab.locator(hand + ' .zimo .pai[data-pai="s9"][tabindex]');
                const pass = tab.locator('#board .player-button .cansel:visible');
                await drawn.or(pass).first().waitFor({ timeout });
                if (await pass.isVisible()) await pass.click();
                const first = tab.locator(hand + ' > .pai').first();
                const original = await handTiles(tab);
                await moveTile(tab, drawn, first, { touch: mobile, before: true, cancel: true });
                assert((await handTiles(tab)).join(',') === original.join(','),
                    'A cancelled touch should restore the hand order');
                await drawn.tap({ timeout });
                assert(await drawn.evaluate(tile => document.activeElement === tile),
                    'A tap should focus the drawn tile before dragging it');
                await moveTile(tab, drawn, first, { touch: mobile, before: true });
                assert((await handTiles(tab))[0] === 's9',
                    'A touch drag should move the drawn tile without discarding it');

                await drawn.tap({ timeout });
                assert(await drawn.count() === 1, 'The first tap should select the tile');
                await drawn.tap({ timeout });
                await firstEvent(dealer, 'dapai', data => data.l === 0 && data.p === 's9_');
                await mobile.send('Emulation.clearDeviceMetricsOverride');
                await mobile.detach();
                await checkTiles(seats[dealer].tab.locator(`${board} > .he.main .pai[data-pai="s9"]`));
                await click(south, '#board .player-button .gang');
                await Promise.all(seats.map(async ({ tab }, seat) => {
                    await firstEvent(seat, 'fulou', data => /^@.*s9[-+=]$/.test(data.m));
                    await firstEvent(seat, 'gangzimo', data => data.l === 1);
                    await checkMeld(tab, 'Webアプリケーション カン', 'm2,p3,s7,s9', 's9');
                }));
                const draw = await firstEvent(south, 'gangzimo', data => data.l === 1);
                assert(draw.p === 'm1', 'The kan caller did not receive the expected replacement tile');
                await click(south, '#board .player-button .zimo');
            }
            else {
                if (round === 2) await discardDraw(dealer, 'z3');
                else {
                    const tab = seats[dealer].tab;
                    const drawn = tab.locator(hand + ' .zimo .pai[data-pai="p6"][tabindex]');
                    const pass = tab.locator('#board .player-button .cansel:visible');
                    await drawn.or(pass).first().waitFor({ timeout });
                    if (await pass.isVisible()) await pass.click();
                    const first = tab.locator(hand + ' > .pai').first();
                    await moveTile(tab, drawn, first, { before: true });
                    assert((await handTiles(tab))[0] === 'p6', 'The drawn tile should be first');
                    await drawn.focus();
                    await tab.keyboard.press('ArrowRight');
                    assert(await tab.locator(hand + ' .pai:focus').getAttribute('data-pai') === 'm1',
                        'Keyboard selection should follow the visible order');

                    await tab.locator(hand + ' > .pai[data-pai="p6"]').click({ timeout });
                    await firstEvent(dealer, 'dapai', data => data.l === 0 && data.p === 'p6');
                    await firstEvent(dealer, 'zimo', data => data.l === 1);
                    assert((await handTiles(tab))[0] === 'p6'
                        && await tab.locator(hand + ' .zimo').count() === 0,
                        'The moved draw should keep its position after discarding the other copy');
                }
                await skipOptionalCalls([]);
                await discardDraw(south, 's8');
                await seats[dealer].tab.locator('#board .player-button .rong').waitFor({ timeout });
                await skipOptionalCalls([dealer]);
                await click(dealer, '#board .player-button .rong');
            }

            const result = seats[winner].tab.locator('#board .hule-dialog .hupai');
            const expectedYaku = ['CI/CDカン', 'Webアプリケーション カン'][round] || 'サーバレスAPI';
            await result.getByText(expectedYaku, { exact: true })
                .waitFor({ timeout });
            await checkTiles(seats[winner].tab.locator(`${board} .hule-dialog .shoupai .pai`));
            const resultText = await result.locator('.r_defen .defen').textContent();
            assert(resultText.includes('点') && !resultText.includes('符'), `Unexpected score: ${resultText}`);
            results.push(resultText.trim());
            await Promise.all(seats.map((_, seat) => click(seat, '#board .hule-dialog')));
        }

        const completed = await Promise.all(seats.map((_, seat) => firstEvent(seat, 'jieju')));
        assert(completed.every(result => result.log.length === 4), 'Expected four completed East rounds');
        const summary = '#board > .board > .summary';
        await Promise.all(seats.map(async ({ tab }, seat) => {
            await tab.locator(summary).waitFor({ timeout });
            assert(await tab.locator(summary + ' .body .r_diff').count() === 4,
                'The final summary does not show four rounds');
            await click(seat, summary);
            await tab.locator('body.file').waitFor({ timeout, state: 'attached' });
        }));
        const end = await Promise.all(seats.map((_, seat) => firstEvent(seat, 'end')));
        assert(end.every(result => result.log.length === 4), 'A browser seat did not receive the final log');
        await checkReplay(host, completed[0]);
        await checkLegacyReplay(host);
        assert(errors.length === 0, errors.join('\n'));
        return { browserSeats: 4, rounds: completed[0].log.length, results, finalPoints: completed[0].defen };
    }
    finally {
        await Promise.all(contexts.map(context => context.close()));
    }
}
