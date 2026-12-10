"use strict";

const hands = new WeakMap();

function tileIn(node) {
    return node.classList.contains('zimo') ? node.firstElementChild : node;
}

class HandOrder {
    constructor(row) {
        this.row = row;
        this.manual = false;
        this.drag = null;
        this.blockClick = false;

        row.addEventListener('pointerdown', event => this.start(event));
        row.addEventListener('pointermove', event => this.move(event));
        row.addEventListener('pointerup', event => this.end(event, false));
        row.addEventListener('pointercancel', event => this.end(event, true));
        row.addEventListener('lostpointercapture', event => {
            if (event.target === row) this.end(event, true);
        });
        row.addEventListener('dragstart', event => {
            if (event.target.classList.contains('hand-reorderable')) event.preventDefault();
        });
        row.addEventListener('click', event => {
            if (!this.blockClick || !event.detail) return;
            this.blockClick = false;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
    }

    tiles() {
        return Array.from(this.row.children).filter(node =>
            tileIn(node)?.matches('.hand-reorderable:not(.deleted)'));
    }

    start(event) {
        if (!event.isPrimary || event.button !== 0 || this.drag) return;
        this.blockClick = false;

        const tile = event.target.closest('.hand-reorderable:not(.deleted)');
        if (!tile) return;
        const node = tile.parentElement.classList.contains('zimo') ? tile.parentElement : tile;
        const others = this.tiles().filter(other => other !== node);
        if (!others.length) return;

        const bounds = tile.getBoundingClientRect();
        const center = rect => rect.left + rect.width / 2;
        this.drag = {
            id: event.pointerId, tile, node, others,
            centers: others.map(other => center(tileIn(other).getBoundingClientRect())),
            next: node.nextElementSibling,
            x: event.clientX, y: event.clientY,
            offset: center(bounds) - event.clientX,
            slotCenter: center(bounds),
            scale: bounds.width / tile.offsetWidth,
            threshold: 6 / (window.visualViewport?.scale || 1),
            translate: 0,
            active: false,
        };
        tile.setPointerCapture(event.pointerId);
    }

    move(event) {
        const drag = this.drag;
        if (!drag || drag.id !== event.pointerId) return;

        if (!drag.active) {
            const dx = Math.abs(event.clientX - drag.x);
            const dy = Math.abs(event.clientY - drag.y);
            if (Math.max(dx, dy) < drag.threshold) return;
            this.blockClick = true;
            if (dx <= dy) return;

            drag.active = true;
            this.row.setPointerCapture(event.pointerId);
            drag.tile.blur();
            drag.tile.classList.add('hand-dragging');
        }

        const center = event.clientX + drag.offset;
        const index = drag.centers.findIndex(x => center < x
            || (center === x && event.clientX < drag.x));
        const next = index === -1 ? null : drag.others[index];
        if (drag.node.nextElementSibling !== next) {
            this.row.insertBefore(drag.node, next);
            const rect = drag.tile.getBoundingClientRect();
            drag.slotCenter = rect.left + rect.width / 2 - drag.translate * drag.scale;
        }

        const min = Math.min(drag.x + drag.offset, drag.centers[0]);
        const max = Math.max(drag.x + drag.offset, drag.centers.at(-1));
        const position = Math.min(max, Math.max(min, center));
        drag.translate = (position - drag.slotCenter) / drag.scale;
        drag.tile.style.setProperty('--hand-drag-x', drag.translate + 'px');
    }

    end(event, cancelled) {
        if (event.pointerId === this.drag?.id) this.finish(cancelled);
    }

    finish(cancelled) {
        const drag = this.drag;
        this.drag = null;
        if (!drag?.active) return;

        drag.tile.classList.remove('hand-dragging');
        drag.tile.style.removeProperty('--hand-drag-x');
        if (drag.node.parentNode !== this.row || drag.node.nextElementSibling === drag.next) return;
        if (cancelled) this.row.insertBefore(drag.node, drag.next);
        else this.manual = true;
    }

    beforeRedraw(zimo) {
        this.finish(true);
        if (!this.manual) return [];

        const drawn = this.row.querySelector('.zimo .pai');
        const sameDraw = drawn?.dataset.pai === zimo && !this.row.querySelector('.deleted');
        return this.tiles().map(node => {
            const tile = tileIn(node);
            // The current draw keeps its separate discard action when moved.
            return sameDraw && tile === drawn ? null : tile.dataset.pai;
        });
    }

    afterRedraw(order) {
        if (!order.length) return;

        const tiles = this.tiles();
        const fragment = this.row.ownerDocument.createDocumentFragment();
        for (const tile of order) {
            const index = tiles.findIndex(node => tile === null
                ? node.classList.contains('zimo')
                : node.matches('.pai') && node.dataset.pai === tile);
            if (index >= 0) fragment.append(tiles.splice(index, 1)[0]);
        }
        fragment.append(...tiles);
        this.row.append(fragment);
    }
}

module.exports = function handOrder(row) {
    if (!hands.has(row)) hands.set(row, new HandOrder(row));
    const hand = hands.get(row);
    hand.finish(true);
    hand.manual = false;
    return hand;
}
