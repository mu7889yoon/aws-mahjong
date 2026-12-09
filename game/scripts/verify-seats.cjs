async page => {
    // Executed by playwright-cli run-code --filename, against the real server.
    const url = new URL('/netplay.html', page.url()).href;
    const browser = page.context().browser();
    const contexts = [];
    const seats = [];
    const timeout = 10000;
    const errors = [];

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

    try {
        for (let seat = 0; seat < 4; seat++) {
            const context = await browser.newContext({ viewport: { width: 1024, height: 800 } });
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
            if (round === 0) {
                await click(dealer, '#board .player-button .gang');
                await Promise.all(seats.map(async ({ tab }, seat) => {
                    await firstEvent(seat, 'gang', data => data.m.startsWith('@') && /p6/.test(data.m));
                    const meld = tab.locator('#board > .board > .shoupai .fulou .mianzi[aria-label="CI/CDカン"]');
                    await meld.waitFor({ timeout });
                    const tiles = await meld.locator('.pai:visible').all();
                    const ids = await Promise.all(tiles.map(tile => tile.getAttribute('data-pai')));
                    assert(ids.sort().join(',') === 'p6,p7,p8,p9',
                        `Seat ${seat + 1} did not display all four CI/CD kan tiles: ${ids}`);
                }));
                await click(dealer, '#board .player-button .zimo');
            }
            else {
                await discardDraw(dealer, 'z3');
                await skipOptionalCalls([]);
                await discardDraw(south, 's8');
                await seats[dealer].tab.locator('#board .player-button .rong').waitFor({ timeout });
                await skipOptionalCalls([dealer]);
                await click(dealer, '#board .player-button .rong');
            }

            const dealerPage = seats[dealer].tab;
            const result = dealerPage.locator('#board .hule-dialog .hupai');
            await result.getByText(round === 0 ? 'CI/CDカン' : 'サーバレスAPI', { exact: true })
                .waitFor({ timeout });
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
        assert(errors.length === 0, errors.join('\n'));
        return { browserSeats: 4, rounds: completed[0].log.length, results, finalPoints: completed[0].defen };
    }
    finally {
        await Promise.all(contexts.map(context => context.close()));
    }
}
