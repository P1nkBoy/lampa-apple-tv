/*
 * Apple TV Home for Lampa
 * Version: 0.1.2 (strict card routing)
 * Target: Lampa 3.x plugin API
 *
 * This plugin opens an Apple TV-inspired home screen automatically after
 * Lampa is ready. Built-in screens and playback/source plugins remain intact.
 */
(function () {
    'use strict';

    var PLUGIN_ID = 'lampa_apple_tv_home';
    var COMPONENT_ID = 'lampa_apple_tv_home_screen';
    var VERSION = '0.1.2';
    var STYLE_ID = 'lampa-apple-tv-home-style';
    var initialized = false;

    if (window[PLUGIN_ID + '_loaded']) return;
    window[PLUGIN_ID + '_loaded'] = true;

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[Apple TV Home]');
        try { console.log.apply(console, args); } catch (e) {}
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function titleOf(card) {
        return card && (card.title || card.name || card.original_title || card.original_name) || 'Без названия';
    }

    // Resolve movie/tv only from an explicit type or TMDB's characteristic fields.
    // Do not blindly trust arbitrary `method` values stored by third-party sources.
    function typeOf(card, expectedType) {
        if (expectedType === 'movie' || expectedType === 'tv') return expectedType;
        if (!card) return '';

        if (card.media_type === 'movie' || card.media_type === 'tv') return card.media_type;
        if (card.method === 'movie' || card.method === 'tv') return card.method;

        if (card.first_air_date || card.original_name || (card.name && !card.title)) return 'tv';
        if (card.release_date || card.original_title || card.title) return 'movie';

        return '';
    }

    function normalizeCard(card, expectedType, fromTmdb) {
        if (!card || card.id === undefined || card.id === null || String(card.id).trim() === '') return null;

        var method = typeOf(card, expectedType);
        if (method !== 'movie' && method !== 'tv') return null;

        var source = fromTmdb ? 'tmdb' : card.source;
        // Saved history/favorites may contain IDs from third-party catalogs.
        // Without a source marker, it is unsafe to reinterpret such an ID as TMDB.
        if (!source || typeof source !== 'string') return null;

        var normalized = Object.assign({}, card);
        normalized.media_type = method;
        normalized.__atv_method = method;
        normalized.source = source;
        return normalized;
    }

    function yearOf(card) {
        var date = card && (card.release_date || card.first_air_date || card.release_year);
        return date ? String(date).slice(0, 4) : '';
    }

    function imageOf(path, size) {
        if (!path) return '';
        try {
            if (Lampa.TMDB && typeof Lampa.TMDB.image === 'function') {
                return Lampa.TMDB.image('t/p/' + (size || 'w500') + path);
            }
        } catch (e) {}
        return 'https://image.tmdb.org/t/p/' + (size || 'w500') + path;
    }

    function openCard(card) {
        if (!card || card.id === undefined || card.id === null || String(card.id).trim() === '') {
            Lampa.Noty.show('Не удалось открыть карточку: отсутствует ID');
            return;
        }

        var method = typeOf(card, card.__atv_method);
        var source = card.source;
        var sources = Lampa.Api && Lampa.Api.sources;

        if (method !== 'movie' && method !== 'tv') {
            Lampa.Noty.show('Не удалось определить тип фильма/сериала. Карточка пропущена.');
            log('Skipped card with unknown media type:', titleOf(card), card.id, card);
            return;
        }
        if (!source || !sources || !sources[source] || typeof sources[source].full !== 'function') {
            Lampa.Noty.show('Источник карточки не определён. Чтобы не открыть другой фильм, карточка пропущена.');
            log('Skipped card with unknown source:', titleOf(card), card.id, source, card);
            return;
        }

        var id = String(card.id);
        log('Opening card:', { title: titleOf(card), id: id, method: method, source: source });

        Lampa.Activity.push({
            url: '',
            title: titleOf(card),
            component: 'full',
            id: id,
            method: method,
            source: source,
            card: card,
            movie: card
        });
    }

    function openCategory(method) {
        Lampa.Activity.push({
            url: method === 'tv' ? 'tv/popular' : 'movie/popular',
            title: method === 'tv' ? 'Сериалы' : 'Фильмы',
            component: 'category',
            source: 'tmdb',
            page: 1
        });
    }

    function openFavorites() {
        Lampa.Activity.push({
            url: '',
            title: 'Моя коллекция',
            component: 'favorite',
            type: 'book',
            page: 1
        });
    }

    function openSearch() {
        if (Lampa.Search && typeof Lampa.Search.open === 'function') {
            Lampa.Search.open({});
        } else {
            Lampa.Noty.show('Поиск недоступен в этой версии Lampa');
        }
    }

    function fetchTmdb(path, expectedType) {
        return new Promise(function (resolve) {
            var settled = false;
            var timer = setTimeout(function () {
                if (!settled) {
                    settled = true;
                    resolve([]);
                }
            }, 15000);

            function finish(value) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                var rows = value && Array.isArray(value.results) ? value.results : [];
                resolve(rows.map(function (card) {
                    return normalizeCard(card, expectedType, true);
                }).filter(Boolean));
            }

            try {
                var tmdb = Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;
                if (!tmdb || typeof tmdb.get !== 'function') return finish([]);
                tmdb.get(path, {}, finish, function () { finish([]); });
            } catch (e) {
                log('TMDB request failed:', path, e);
                finish([]);
            }
        });
    }

    function fetchFavorite(type) {
        return new Promise(function (resolve) {
            var settled = false;
            var timer = setTimeout(function () {
                if (!settled) {
                    settled = true;
                    resolve([]);
                }
            }, 8000);

            function finish(data) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                var rows = data && Array.isArray(data.results) ? data.results : [];
                resolve(rows.map(function (card) {
                    return normalizeCard(card, null, false);
                }).filter(Boolean));
            }

            try {
                if (Lampa.Api && typeof Lampa.Api.favorite === 'function') {
                    Lampa.Api.favorite({ type: type, page: 1 }, finish, function () { finish([]); });
                } else if (Lampa.Favorite && typeof Lampa.Favorite.get === 'function') {
                    var result = Lampa.Favorite.get({ type: type });
                    finish({ results: Array.isArray(result) ? result : [] });
                } else {
                    finish([]);
                }
            } catch (e) {
                log('Favorite request failed:', type, e);
                finish([]);
            }
        });
    }

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;

        var css = `
            .atv-home {
                position: relative;
                display: flex;
                width: 100%;
                min-height: 100vh;
                color: #f5f5f7;
                background: #08090d;
                overflow: hidden;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            }
            .atv-home * { box-sizing: border-box; }
            .atv-home__sidebar {
                position: fixed;
                z-index: 10;
                left: 0;
                top: 0;
                bottom: 0;
                width: 9.5rem;
                padding: 2rem 1rem 1.5rem;
                display: flex;
                flex-direction: column;
                align-items: stretch;
                background: linear-gradient(90deg, rgba(8,9,13,.98), rgba(8,9,13,.88));
                border-right: 1px solid rgba(255,255,255,.07);
            }
            .atv-home__brand {
                margin: 0 0 2.3rem .6rem;
                color: #fff;
                font-size: 1.45rem;
                line-height: 1;
                letter-spacing: -.06em;
                font-weight: 750;
            }
            .atv-home__brand small {
                display: block;
                margin-top: .45rem;
                color: rgba(255,255,255,.48);
                font-size: .55rem;
                letter-spacing: .22em;
                font-weight: 600;
                text-transform: uppercase;
            }
            .atv-home__nav { display: flex; flex-direction: column; gap: .45rem; }
            .atv-home__nav-item {
                display: flex;
                align-items: center;
                gap: .8rem;
                min-height: 2.8rem;
                padding: .55rem .7rem;
                border-radius: .65rem;
                color: rgba(255,255,255,.65);
                font-size: .88rem;
                transition: background .18s ease, color .18s ease, transform .18s ease;
                outline: none;
            }
            .atv-home__nav-item svg { width: 1.1rem; height: 1.1rem; flex: 0 0 1.1rem; opacity: .85; }
            .atv-home__nav-item.active { color: #fff; background: rgba(255,255,255,.12); }
            .atv-home__nav-item.focus,
            .atv-home__nav-item:focus { color: #fff; background: rgba(255,255,255,.2); transform: scale(1.035); }
            .atv-home__sidebar-bottom { margin-top: auto; color: rgba(255,255,255,.35); font-size: .65rem; padding: .4rem .65rem; }
            .atv-home__main {
                position: relative;
                width: calc(100% - 9.5rem);
                min-height: 100vh;
                margin-left: 9.5rem;
                overflow: hidden;
            }
            .atv-home__backdrop {
                position: absolute;
                z-index: 0;
                inset: 0 0 auto 0;
                height: 44rem;
                background-position: center top;
                background-size: cover;
                opacity: .62;
                filter: saturate(.82);
                transform: scale(1.015);
                transition: background-image .45s ease, opacity .3s ease;
            }
            .atv-home__shade {
                position: absolute;
                z-index: 1;
                inset: 0;
                pointer-events: none;
                background:
                    linear-gradient(90deg, #08090d 0%, rgba(8,9,13,.88) 20%, rgba(8,9,13,.32) 65%, rgba(8,9,13,.25) 100%),
                    linear-gradient(0deg, #08090d 0%, rgba(8,9,13,.94) 21%, rgba(8,9,13,.1) 67%, rgba(8,9,13,.1) 100%);
            }
            .atv-home__content { position: relative; z-index: 2; padding: 1.7rem 3.2rem 4rem 2.7rem; max-width: 100%; }
            .atv-home__topline { display: flex; align-items: center; justify-content: space-between; margin: 0 0 1.2rem; color: rgba(255,255,255,.58); font-size: .78rem; }
            .atv-home__topline strong { color: #fff; font-weight: 600; }
            .atv-home__hero { display: flex; align-items: flex-end; min-height: 24rem; max-width: 58rem; padding: 2rem 0 2.1rem; }
            .atv-home__hero-copy { width: 60%; max-width: 35rem; }
            .atv-home__eyebrow { color: rgba(255,255,255,.68); font-size: .72rem; letter-spacing: .2em; text-transform: uppercase; margin-bottom: .8rem; }
            .atv-home__hero-title { color: #fff; font-size: clamp(2rem, 4vw, 4rem); line-height: 1.02; font-weight: 750; letter-spacing: -.055em; margin: 0 0 .8rem; text-shadow: 0 2px 20px rgba(0,0,0,.25); }
            .atv-home__meta { display: flex; align-items: center; flex-wrap: wrap; gap: .65rem; margin: 0 0 .9rem; font-size: .8rem; color: rgba(255,255,255,.72); }
            .atv-home__rating { color: #fff; font-weight: 700; }
            .atv-home__description { color: rgba(255,255,255,.72); font-size: .92rem; line-height: 1.5; max-width: 32rem; margin: 0 0 1.35rem; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
            .atv-home__actions { display: flex; flex-wrap: wrap; gap: .65rem; }
            .atv-home__button { display: inline-flex; align-items: center; justify-content: center; gap: .55rem; min-width: 8.2rem; padding: .72rem 1.15rem; border-radius: .55rem; background: #f5f5f7; color: #101116; font-size: .83rem; font-weight: 700; outline: none; transition: transform .16s ease, box-shadow .16s ease; }
            .atv-home__button--secondary { background: rgba(255,255,255,.15); color: #fff; backdrop-filter: blur(12px); }
            .atv-home__button.focus,
            .atv-home__button:focus { transform: scale(1.06); box-shadow: 0 0 0 2px rgba(255,255,255,.8), 0 8px 28px rgba(0,0,0,.35); }
            .atv-home__section { margin: 0 0 2rem; }
            .atv-home__section-head { display: flex; align-items: baseline; justify-content: space-between; margin: 0 0 .75rem; }
            .atv-home__section-title { margin: 0; color: #f5f5f7; font-size: 1.14rem; line-height: 1.25; font-weight: 700; letter-spacing: -.025em; }
            .atv-home__section-note { color: rgba(255,255,255,.4); font-size: .68rem; }
            .atv-home__row { display: flex; gap: .8rem; overflow-x: auto; overflow-y: visible; padding: .3rem .35rem .8rem .15rem; scrollbar-width: none; }
            .atv-home__row::-webkit-scrollbar { display: none; }
            .atv-home__card { position: relative; flex: 0 0 9.1rem; width: 9.1rem; color: #fff; border-radius: .5rem; outline: none; transition: transform .18s ease, box-shadow .18s ease; }
            .atv-home__card--wide { flex-basis: 14rem; width: 14rem; }
            .atv-home__poster { position: relative; width: 100%; height: 13.2rem; border-radius: .5rem; overflow: hidden; background: #1a1c24; box-shadow: 0 5px 18px rgba(0,0,0,.25); }
            .atv-home__card--wide .atv-home__poster { height: 7.9rem; }
            .atv-home__poster img { display: block; width: 100%; height: 100%; object-fit: cover; }
            .atv-home__poster-placeholder { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; padding: .7rem; text-align: center; color: rgba(255,255,255,.55); font-size: .78rem; background: linear-gradient(135deg,#292d39,#11131a); }
            .atv-home__card-title { margin: .5rem .1rem 0; color: rgba(255,255,255,.9); font-size: .73rem; line-height: 1.3; font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
            .atv-home__card-subtitle { margin: .2rem .1rem 0; color: rgba(255,255,255,.46); font-size: .64rem; }
            .atv-home__card.focus,
            .atv-home__card:focus { transform: scale(1.055); z-index: 3; box-shadow: 0 0 0 2px #fff, 0 12px 30px rgba(0,0,0,.45); }
            .atv-home__progress { position: absolute; left: .45rem; right: .45rem; bottom: .45rem; height: .2rem; border-radius: 2rem; background: rgba(255,255,255,.35); overflow: hidden; }
            .atv-home__progress span { display: block; height: 100%; background: #fff; }
            .atv-home__empty { padding: .8rem 0 1.2rem; color: rgba(255,255,255,.48); font-size: .8rem; }
            .atv-home__loading { display: flex; align-items: center; gap: .6rem; min-height: 3rem; color: rgba(255,255,255,.55); font-size: .8rem; }
            .atv-home__loading-dot { width: .42rem; height: .42rem; border-radius: 50%; background: #fff; opacity: .75; box-shadow: 0 0 0 .3rem rgba(255,255,255,.12); }
            @media (max-width: 900px) {
                .atv-home__sidebar { width: 7.2rem; padding-left: .65rem; padding-right: .65rem; }
                .atv-home__main { width: calc(100% - 7.2rem); margin-left: 7.2rem; }
                .atv-home__content { padding-left: 1.5rem; padding-right: 1.5rem; }
                .atv-home__hero { min-height: 21rem; }
                .atv-home__hero-copy { width: 82%; }
            }
            @media (max-width: 620px) {
                .atv-home__sidebar { width: 4.2rem; padding: 1.3rem .35rem; }
                .atv-home__brand { margin-left: .25rem; font-size: 1rem; }
                .atv-home__brand small, .atv-home__nav-label, .atv-home__sidebar-bottom { display: none; }
                .atv-home__nav-item { justify-content: center; padding: .65rem .2rem; }
                .atv-home__nav-item svg { width: 1.25rem; height: 1.25rem; }
                .atv-home__main { width: calc(100% - 4.2rem); margin-left: 4.2rem; }
                .atv-home__content { padding: 1.1rem .9rem 3rem; }
                .atv-home__hero { min-height: 20rem; }
                .atv-home__hero-copy { width: 100%; }
                .atv-home__description { font-size: .8rem; }
            }
        `;

        $('<style id="' + STYLE_ID + '"></style>').text(css).appendTo('head');
    }

    function buildNavItem(icon, label, action, active) {
        return $(
            '<div class="atv-home__nav-item selector' + (active ? ' active' : '') + '" role="button" tabindex="0" data-atv-action="' + action + '">' +
                icon + '<span class="atv-home__nav-label">' + escapeHtml(label) + '</span>' +
            '</div>'
        );
    }

    function buildCard(card, wide) {
        var title = titleOf(card);
        var poster = wide ? (card.backdrop_path || card.poster_path) : (card.poster_path || card.backdrop_path);
        var image = imageOf(poster, wide ? 'w500' : 'w342');
        var year = yearOf(card);
        var rating = card.vote_average ? '★ ' + Number(card.vote_average).toFixed(1) : '';
        var progress = 0;
        if (card.timeline && card.timeline.percent) progress = Math.max(0, Math.min(100, Number(card.timeline.percent)));
        if (!progress && card.percent) progress = Math.max(0, Math.min(100, Number(card.percent)));

        var html = $('<div class="atv-home__card selector' + (wide ? ' atv-home__card--wide' : '') + '" tabindex="0" role="button"></div>');
        var posterBox = $('<div class="atv-home__poster"></div>');
        if (image) {
            var img = $('<img loading="lazy" alt="">').attr('src', image).attr('alt', title);
            img.on('error', function () {
                posterBox.empty().append('<div class="atv-home__poster-placeholder">' + escapeHtml(title) + '</div>');
            });
            posterBox.append(img);
        } else {
            posterBox.append('<div class="atv-home__poster-placeholder">' + escapeHtml(title) + '</div>');
        }
        if (progress > 0) {
            posterBox.append('<div class="atv-home__progress"><span style="width:' + progress + '%"></span></div>');
        }
        html.append(posterBox);
        html.append('<div class="atv-home__card-title">' + escapeHtml(title) + '</div>');
        html.append('<div class="atv-home__card-subtitle">' + escapeHtml([year, rating].filter(Boolean).join(' · ')) + '</div>');
        html.data('movie', card);
        return html;
    }

    function HomeComponent(object) {
        var self = this;
        var alive = true;
        var loaded = false;
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var root = $('<div class="atv-home"></div>');
        var backdrop = $('<div class="atv-home__backdrop"></div>');
        var activeHero = null;
        var allData = { trending: [], movies: [], series: [], history: [], collection: [] };

        var sidebar = $('<aside class="atv-home__sidebar"></aside>');
        sidebar.append('<div class="atv-home__brand">LAMPA<small>CINEMA</small></div>');
        var nav = $('<nav class="atv-home__nav"></nav>');
        nav.append(buildNavItem('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>', 'Главная', 'home', true));
        nav.append(buildNavItem('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="18" rx="1"/><rect x="14" y="3" width="7" height="18" rx="1"/></svg>', 'Фильмы', 'movies'));
        nav.append(buildNavItem('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 3v18M16 3v18M3 9h5m8 0h5M3 15h5m8 0h5"/></svg>', 'Сериалы', 'series'));
        nav.append(buildNavItem('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20.8 8.7c0 5.2-8.8 11-8.8 11s-8.8-5.8-8.8-11A4.7 4.7 0 0 1 12 6.1a4.7 4.7 0 0 1 8.8 2.6Z"/></svg>', 'Моя коллекция', 'collection'));
        nav.append(buildNavItem('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg>', 'Поиск', 'search'));
        sidebar.append(nav);
        sidebar.append('<div class="atv-home__sidebar-bottom">Apple TV Home · ' + VERSION + '</div>');

        var main = $('<main class="atv-home__main"></main>');
        main.append(backdrop);
        main.append('<div class="atv-home__shade"></div>');
        var content = $('<div class="atv-home__content"></div>');
        content.append('<div class="atv-home__topline"><span>Добро пожаловать</span><strong>СМОТРЕТЬ</strong></div>');
        var hero = $('<section class="atv-home__hero"><div class="atv-home__hero-copy"><div class="atv-home__eyebrow">Подборка для вас</div><h1 class="atv-home__hero-title">Открывайте новое</h1><div class="atv-home__meta"></div><p class="atv-home__description">Персональное пространство для фильмов и сериалов.</p><div class="atv-home__actions"><div class="atv-home__button selector" tabindex="0" role="button" data-atv-action="hero-open">Подробнее</div><div class="atv-home__button atv-home__button--secondary selector" tabindex="0" role="button" data-atv-action="all-movies">Каталог</div></div></div></section>');
        content.append(hero);
        content.append('<div class="atv-home__loading"><span class="atv-home__loading-dot"></span><span>Загружаем вашу главную…</span></div>');
        content.append('<div class="atv-home__sections"></div>');
        main.append(content);
        root.append(sidebar).append(main);
        scroll.append(root);

        function setBackdrop(card) {
            if (!card) return;
            var path = card.backdrop_path || card.poster_path;
            var url = imageOf(path, 'w1280');
            if (url) backdrop.css('background-image', 'url("' + url.replace(/"/g, '%22') + '")');
        }

        function setHero(card) {
            if (!card) return;
            activeHero = card;
            var title = titleOf(card);
            hero.find('.atv-home__eyebrow').text(typeOf(card) === 'tv' ? 'Сериал в центре внимания' : 'Фильм в центре внимания');
            hero.find('.atv-home__hero-title').text(title);
            var meta = [];
            if (yearOf(card)) meta.push(yearOf(card));
            if (card.vote_average) meta.push('<span class="atv-home__rating">★ ' + Number(card.vote_average).toFixed(1) + '</span>');
            meta.push(typeOf(card) === 'tv' ? 'Сериал' : 'Фильм');
            hero.find('.atv-home__meta').html(meta.join('<span>·</span>'));
            hero.find('.atv-home__description').text(card.overview || 'Откройте карточку, чтобы посмотреть описание, подробности и доступные варианты просмотра.');
            setBackdrop(card);
        }

        function makeSection(title, cards, wide, note) {
            if (!cards || !cards.length) return null;
            var section = $('<section class="atv-home__section"></section>');
            section.append('<div class="atv-home__section-head"><h2 class="atv-home__section-title">' + escapeHtml(title) + '</h2><span class="atv-home__section-note">' + escapeHtml(note || '') + '</span></div>');
            var row = $('<div class="atv-home__row"></div>');
            cards.slice(0, 12).forEach(function (card) {
                var item = buildCard(card, wide);
                item.on('hover:focus', function () {
                    var movie = item.data('movie');
                    if (movie) setBackdrop(movie);
                    try { scroll.update(item, true); } catch (e) {}
                });
                item.on('hover:enter click', function () { openCard(item.data('movie')); });
                row.append(item);
            });
            section.append(row);
            return section;
        }

        function renderSections() {
            var sections = content.find('.atv-home__sections').empty();
            var hasAnything = false;
            var rows = [
                makeSection('Продолжить просмотр', allData.history, true, 'Ваша история'),
                makeSection('Сейчас популярно', allData.trending, false, 'В тренде'),
                makeSection('Популярные фильмы', allData.movies, false, 'Фильмы'),
                makeSection('Популярные сериалы', allData.series, false, 'Сериалы'),
                makeSection('Моя коллекция', allData.collection, false, 'Сохранённое')
            ];
            rows.forEach(function (row) {
                if (row) {
                    hasAnything = true;
                    sections.append(row);
                }
            });
            if (!hasAnything) {
                sections.append('<div class="atv-home__empty">Пока нет данных. Проверь подключение к каталогу TMDB в Lampa.</div>');
            }
        }

        function loadData() {
            if (loaded) return;
            loaded = true;
            Promise.all([
                fetchTmdb('trending/all/week'),
                fetchTmdb('movie/popular', 'movie'),
                fetchTmdb('tv/popular', 'tv'),
                fetchFavorite('history'),
                fetchFavorite('book')
            ]).then(function (result) {
                if (!alive) return;
                allData.trending = result[0] || [];
                allData.movies = result[1] || [];
                allData.series = result[2] || [];
                allData.history = result[3] || [];
                allData.collection = result[4] || [];
                var heroCard = allData.trending[0] || allData.movies[0] || allData.series[0];
                if (heroCard) setHero(heroCard);
                content.find('.atv-home__loading').remove();
                renderSections();
                log('Home data loaded', {
                    trending: allData.trending.length,
                    movies: allData.movies.length,
                    series: allData.series.length,
                    history: allData.history.length,
                    collection: allData.collection.length
                });
            }).catch(function (error) {
                if (!alive) return;
                content.find('.atv-home__loading').text('Не удалось загрузить каталог.');
                log('Data loading failed:', error);
            });
        }

        function handleAction(action) {
            if (action === 'home') {
                try { scroll.reset(); } catch (e) {}
                return;
            }
            if (action === 'movies' || action === 'all-movies') return openCategory('movie');
            if (action === 'series') return openCategory('tv');
            if (action === 'collection') return openFavorites();
            if (action === 'search') return openSearch();
            if (action === 'hero-open') return openCard(activeHero);
        }

        root.on('hover:enter click', '[data-atv-action]', function () {
            handleAction($(this).attr('data-atv-action'));
        });
        root.on('hover:focus', '[data-atv-action]', function () {
            root.find('.atv-home__nav-item').removeClass('active');
            if ($(this).hasClass('atv-home__nav-item')) $(this).addClass('active');
            try { scroll.update($(this), true); } catch (e) {}
        });

        this.create = function () { return this.render(); };
        this.render = function () { return scroll.render(); };
        this.start = function () {
            alive = true;
            try { Lampa.Controller.toggle('content'); } catch (e) {}
            loadData();
            setTimeout(function () {
                if (!alive) return;
                var first = root.find('.atv-home__button').first();
                if (first.length) {
                    try { scroll.update(first, true); } catch (e) {}
                }
            }, 150);
        };
        this.stop = function () {};
        this.pause = function () {};
        this.destroy = function () {
            alive = false;
            try { scroll.destroy(); } catch (e) {}
            root.off();
            root.remove();
        };
    }

    function openHome() {
        try {
            var current = Lampa.Activity.active();
            if (current && current.component === COMPONENT_ID) return;
        } catch (e) {}

        Lampa.Activity.push({
            url: '',
            title: 'Apple TV',
            component: COMPONENT_ID,
            page: 1
        });
    }

    function init() {
        if (initialized) return;
        initialized = true;

        if (!window.Lampa || !Lampa.Component || !Lampa.Activity || !Lampa.Menu) {
            log('Lampa API is not ready; plugin not initialized.');
            return;
        }

        var version = Number(Lampa.Manifest && Lampa.Manifest.app_digital || 0);
        if (version && version < 300) {
            Lampa.Noty.show('Apple TV Home требует Lampa 3.0 или новее');
            return;
        }

        injectStyles();
        Lampa.Component.add(COMPONENT_ID, HomeComponent);

        if (Lampa.Manifest) {
            try {
                Lampa.Manifest.plugins = {
                    type: 'other',
                    name: 'Apple TV Home',
                    version: VERSION,
                    description: 'Apple TV-inspired custom home screen for Lampa'
                };
            } catch (e) {}
        }

        var icon = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M16.6 12.8c0-2 1.6-3 1.7-3.1-.9-1.3-2.3-1.5-2.8-1.5-1.2-.1-2.3.7-2.9.7-.6 0-1.5-.7-2.5-.7-1.3 0-2.5.8-3.2 2-1.4 2.4-.4 5.9 1 7.8.7.9 1.4 1.9 2.4 1.8 1-.1 1.4-.6 2.6-.6s1.6.6 2.6.6 1.7-.9 2.3-1.8c.7-1 1-1.9 1-2-.1 0-2.2-.9-2.2-3.2ZM14.7 6.9c.5-.6.9-1.5.8-2.4-.8 0-1.8.5-2.4 1.1-.5.6-1 1.5-.8 2.3.9.1 1.8-.4 2.4-1Z"/></svg>';
        try {
            Lampa.Menu.addButton(icon, 'Apple TV', openHome);
        } catch (e) {
            log('Menu button registration failed:', e);
        }

        // Open the custom home automatically after Lampa finishes initializing.
        // Activity.push() is the supported public navigation API. The native
        // Lampa home remains underneath and can be reached with the Back button.
        setTimeout(function () {
            try {
                var current = Lampa.Activity.active();
                if (current && current.component === COMPONENT_ID) return;
                log('Opening Apple TV Home automatically');
                openHome();
            } catch (e) {
                log('Automatic home opening failed:', e);
            }
        }, 650);

        log('Initialized', VERSION, 'Lampa digital version:', version || 'unknown');
    }

    if (window.appready) {
        init();
    } else if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
        Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') init();
        });
    } else {
        var waitCount = 0;
        var waitForLampa = setInterval(function () {
            waitCount++;
            if (window.appready || (window.Lampa && Lampa.Listener)) {
                clearInterval(waitForLampa);
                if (window.appready) init();
                else Lampa.Listener.follow('app', function (event) { if (event.type === 'ready') init(); });
            }
            if (waitCount > 60) clearInterval(waitForLampa);
        }, 250);
    }
})();
