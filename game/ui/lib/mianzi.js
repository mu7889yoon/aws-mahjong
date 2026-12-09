/*
 *  Majiang.UI.mianzi
 */
"use strict";

const $ = require('jquery');
const { AWS } = require('@kobalab/majiang-core');

module.exports = function(pai) {

    return function(m) {

        let mianzi = $('<span class="mianzi">');
        const kan = AWS.decodeKan(m);
        if (kan) {
            mianzi.attr("aria-label", kan.name);
            if (kan.kind === "closed") {
                return mianzi.append(kan.tiles.map(pai));
            }
            const fromHand = kan.kind === "added" ? kan.tiles.slice(0, 2) : kan.tiles.slice(0, 3);
            const claimed = kan.kind === "added" ? kan.tiles.slice(2) : kan.tiles.slice(3);
            const rotated = $("<span class=\"rotate\">").append(claimed.map(pai));
            const position = kan.direction === "-" ? 0 : kan.direction === "=" ? 1 : fromHand.length;
            return mianzi.append(fromHand.slice(0, position).map(pai), rotated, fromHand.slice(position).map(pai));
        }
        let s = m[0];
        if (m.replace(/0/g,'5').match(/^[mpsz](\d)\1\1\1$/)) {
            let nn = m.match(/\d/g);
            mianzi.attr('aria-label','アンカン')
                  .append(pai('_'))
                  .append(pai(s+nn[2]))
                  .append(pai(s+nn[3]))
                  .append(pai('_'));
        }
        else if (m.replace(/0/g,'5').match(/^[mpsz](\d)\1\1/)) {
            let jiagang = m.match(/[\+\=\-]\d$/);
            let d       = m.match(/[\+\=\-]/);
            let nn      = m.match(/\d/g);
            let pai_s   = pai(s+nn[0]);
            let pai_r   = $('<span class="rotate">')
                            .append(jiagang ? nn.slice(-2).map(n=>pai(s+n))
                                            : nn.slice(-1).map(n=>pai(s+n)));
            let pai_l   = (! jiagang && nn.length == 4)
                                            ? nn.slice(1, 3).map(n=>pai(s+n))
                                            : nn.slice(1, 2).map(n=>pai(s+n));
            let label   = (  d == '+' ? 'シモチャから'
                           : d == '=' ? 'トイメンから'
                           :            'カミチャから' )
                        + (  jiagang        ? 'カカン'
                           : nn.length == 4 ? 'カン'
                           :                  'ポン' );
            mianzi.attr('aria-label', label);
            if (d == '+') mianzi.append(pai_s).append(pai_l).append(pai_r);
            if (d == '=') mianzi.append(pai_s).append(pai_r).append(pai_l);
            if (d == '-') mianzi.append(pai_r).append(pai_s).append(pai_l);
        }
        else {
            let nn = m.match(/\d(?=\-)/).concat(m.match(/\d(?!\-)/g));
            mianzi.attr('aria-label','チー')
                  .append($('<span class="rotate">')
                            .append(pai(s+nn[0])))
                  .append(pai(s+nn [1]))
                  .append(pai(s+nn [2]));
        }
        return mianzi;
    }
}
