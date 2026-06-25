/* =====================================================================
   WhatsApp Mobile Skin for SillyTavern  (Android / Termux)  — behaviour
   Builds a phone-shaped WhatsApp UI: a conversation screen (top app-bar +
   bubbles + composer) and a slide-in chats-list screen. Reuses the bubble
   post-processing from the desktop skin and adds mobile concerns:
   back-gesture navigation, on-screen-keyboard handling, touch sizing and
   a settings escape hatch to reach SillyTavern's real controls.
   ===================================================================== */
'use strict';

const EXT_ID = 'WhatsAppMobile';

/* ---------- small helpers ---------- */
function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') node.className = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'style') node.setAttribute('style', v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v !== null && v !== undefined) node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
        if (c == null) continue;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
}
function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
const getCtx = () => (globalThis.SillyTavern && globalThis.SillyTavern.getContext) ? globalThis.SillyTavern.getContext() : null;

/* WhatsApp read double-tick (blue) + a single mini tick for list previews */
const TICK_SVG = '<svg viewBox="0 0 16 11" width="16" height="11" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M1 6.1 3.35 8.6 8.1 2.5"/><path d="M5.4 8.05 6.2 8.85 11.05 2.5"/></svg>';
const MINI_TICK_SVG = '<svg viewBox="0 0 16 11" width="15" height="11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1 6.1 3.35 8.6 8.1 2.5"/><path d="M5.4 8.05 6.2 8.85 11.05 2.5"/></svg>';

const WEEKDAYS_PT = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/* deterministic colour for initial-avatars */
const AV_COLORS = ['#0a7cff', '#e542a3', '#f5b800', '#00a884', '#9d4edd', '#ff7043', '#26a69a', '#5c6bc0', '#ec407a', '#66bb6a'];
function avatarColor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return AV_COLORS[h % AV_COLORS.length];
}
function initials(name) {
    const parts = name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '#';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
const PERSON_SVG = '<svg viewBox="0 0 212 212" width="100%" height="100%" preserveAspectRatio="xMidYMid slice"><rect width="212" height="212" fill="#dfe5e7"/><g fill="#ffffff"><circle cx="106" cy="86" r="36"/><path d="M106 132c-32 0-58 20-63 47a106 106 0 0 0 126 0c-5-27-31-47-63-47z"/></g></svg>';

function makeAvatarInner(contact) {
    const src = contact.photo || contact.avatar;
    if (src) {
        const img = el('img', { src, alt: '' });
        img.addEventListener('error', () => { img.replaceWith(makeFallback(contact)); });
        return img;
    }
    return makeFallback(contact);
}
function makeFallback(contact) {
    if (contact.defaultPic) return el('div', { class: 'wam-av-fallback wam-av-default', html: PERSON_SVG });
    if (contact.group) return el('div', { class: 'wam-av-fallback', style: 'background:#cfd6da;color:#fff;', html: '<i class="fa-solid fa-user-group" style="font-size:18px"></i>' });
    const col = contact.color || avatarColor(contact.name || '?');
    return el('div', { class: 'wam-av-fallback', style: `background:${col}`, text: initials(contact.name || '?') });
}

/* Read a chosen image file, centre-crop and downscale to keep settings small. */
function fileToDataURL(file, size = 120) {
    return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => {
            const img = new Image();
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = size; canvas.height = size;
                    const ctx = canvas.getContext('2d');
                    const s = Math.min(img.width, img.height);
                    ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
                    resolve(canvas.toDataURL('image/jpeg', 0.85));
                } catch (e) { reject(e); }
            };
            img.onerror = reject;
            img.src = fr.result;
        };
        fr.onerror = reject;
        fr.readAsDataURL(file);
    });
}

/* =====================================================================
   SETTINGS (persisted in extensionSettings)
   ===================================================================== */
function settings() {
    const c = getCtx();
    if (!c) return {};
    c.extensionSettings[EXT_ID] = c.extensionSettings[EXT_ID] || {};
    const s = c.extensionSettings[EXT_ID];
    if (s.enabled === undefined) s.enabled = true;
    if (s.statusText === undefined) s.statusText = 'online';
    if (s.headerLight === undefined) s.headerLight = false;   // false => green app-bar
    return s;
}
function saveSettings() { const c = getCtx(); c && c.saveSettingsDebounced && c.saveSettingsDebounced(); }

/* =====================================================================
   CONTACT / TIME helpers
   ===================================================================== */
function currentCharKey() {
    const c = getCtx();
    if (!c) return null;
    if (c.groupId) return 'group:' + c.groupId;
    const ch = c.characters && c.characters[c.characterId];
    return ch ? ('char:' + ch.avatar) : null;
}
function charOverrides() {
    const s = settings();
    if (!s.charOverrides || typeof s.charOverrides !== 'object') s.charOverrides = {};
    return s.charOverrides;
}
function currentContact() {
    const c = getCtx();
    let base = { name: 'WhatsApp', avatar: null, group: false };
    if (c) {
        if (c.groupId) {
            const g = (c.groups || []).find(x => x.id === c.groupId);
            base = { name: g ? g.name : 'Group', avatar: null, group: true };
        } else if (c.characters && c.characters[c.characterId]) {
            const ch = c.characters[c.characterId];
            let av = null;
            try { av = c.getThumbnailUrl ? c.getThumbnailUrl('avatar', ch.avatar) : null; } catch (e) { av = null; }
            base = { name: ch.name, avatar: av, group: false };
        }
    }
    const key = currentCharKey();
    const ov = key ? charOverrides()[key] : null;
    if (ov) {
        if (ov.name && ov.name.trim()) base.name = ov.name.trim();
        if (ov.photo === 'default') { base.avatar = null; base.photo = null; base.defaultPic = true; }
        else if (ov.photo) { base.photo = ov.photo; }
    }
    return base;
}

function momentFor(msg) {
    const c = getCtx();
    try {
        if (msg && msg.send_date && c && c.timestampToMoment) {
            const m = c.timestampToMoment(msg.send_date);
            if (m && m.isValid && m.isValid()) return m;
        }
    } catch (e) { /* ignore */ }
    return null;
}
function fmtTime(m) {
    const d = m ? m.toDate() : new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function dateKey(m) {
    const d = m ? m.toDate() : new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}
function dateLabel(m) {
    const d = m ? m.toDate() : new Date();
    const now = new Date();
    const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
    if (diffDays <= 0) return 'Hoje';
    if (diffDays === 1) return 'Ontem';
    if (diffDays < 7) return WEEKDAYS_PT[d.getDay()];
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
}

/* =====================================================================
   DECOY CONTACTS for the list screen (purely cosmetic, persisted)
   ===================================================================== */
const DEFAULT_CONTACTS = [
    { name: 'Maria', preview: 'Tudo bem? Depois a gente fala', time: '10:06', color: '#e542a3' },
    { name: 'Grupo da Família ❤️', preview: '~Ana: kkkk é verdade', time: '10:05', badge: 12, group: true },
    { name: 'João Pedro', preview: 'Bom dia! 🌻', time: '09:48', color: '#5c6bc0' },
    { name: 'Trabalho 💼', preview: '~Carlos: reunião às 14h', time: '09:41', group: true },
    { name: 'Mercado', preview: '📄 Pedido confirmado • 1 item', time: '09:35', badge: 3, color: '#26a69a' },
    { name: 'Lucas', preview: 'Ok, combinado', time: '09:35', color: '#ff7043' },
    { name: 'Faculdade 📚', preview: 'Alguém tem o resumo de hoje?', time: 'ontem', group: true },
    { name: 'Bruna', preview: 'haha vou ver aqui', time: 'ontem', color: '#9d4edd' },
];
let waContactSeq = 0;
function newContactId() { return 'c' + Date.now().toString(36) + (waContactSeq++).toString(36); }
function seedContacts() { return DEFAULT_CONTACTS.map(d => Object.assign({ id: newContactId() }, d)); }
function getContacts() {
    const s = settings();
    if (!Array.isArray(s.contacts)) { s.contacts = seedContacts(); saveSettings(); }
    s.contacts.forEach(c => { if (!c.id) c.id = newContactId(); });
    return s.contacts;
}
function lastMessagePreview() {
    const c = getCtx();
    if (!c || !Array.isArray(c.chat) || !c.chat.length) return { text: 'Toque para conversar', time: '', fromUser: false };
    const last = c.chat[c.chat.length - 1];
    let txt = (last.mes || '');
    txt = txt.replace(/<[^>]*>/g, ' ').replace(/[*_`~#>]/g, '').replace(/\s+/g, ' ').trim();
    return { text: txt || 'Mídia', time: fmtTime(momentFor(last)), fromUser: !!last.is_user };
}

/* =====================================================================
   BUILD: conversation top app-bar (inside #sheld, before #chat)
   ===================================================================== */
function buildTopbar() {
    const sheld = document.getElementById('sheld');
    if (!sheld || document.getElementById('wam-topbar')) return;
    const bar = el('div', { id: 'wam-topbar' }, [
        el('div', { class: 'wam-back', title: 'Voltar', html: '<i class="fa-solid fa-arrow-left"></i>', onclick: goBackToList }),
        el('div', { class: 'wam-ch-avatar', id: 'wam-ch-avatar', onclick: () => openContactEditor({ active: true }) }),
        el('div', { class: 'wam-ch-meta' }, [
            el('div', { class: 'wam-ch-name', id: 'wam-ch-name', text: '' }),
            el('div', { class: 'wam-ch-status', id: 'wam-ch-status', text: '' }),
        ]),
        el('div', { class: 'wam-ic', title: 'Chamada de vídeo', html: '<i class="fa-solid fa-video"></i>' }),
        el('div', { class: 'wam-ic', title: 'Chamada de voz', html: '<i class="fa-solid fa-phone"></i>' }),
        el('div', { class: 'wam-ic', title: 'Menu / Ajustes', html: '<i class="fa-solid fa-ellipsis-vertical"></i>', onclick: toggleSettings }),
    ]);
    bar.querySelector('.wam-ch-meta').addEventListener('click', () => openContactEditor({ active: true }));
    sheld.insertBefore(bar, sheld.firstChild);
    refreshHeader();
}
function refreshHeader() {
    const contact = currentContact();
    const av = document.getElementById('wam-ch-avatar');
    const nm = document.getElementById('wam-ch-name');
    const st = document.getElementById('wam-ch-status');
    if (av) { av.innerHTML = ''; av.appendChild(makeAvatarInner(contact)); }
    if (nm) nm.textContent = contact.name;
    if (st) st.textContent = settings().statusText || 'online';
}
function setHeaderStatus(text) { const st = document.getElementById('wam-ch-status'); if (st) st.textContent = text; }
let waTypingTimer = null;
function setTyping(on) {
    clearTimeout(waTypingTimer);
    document.body.classList.toggle('wam-generating', !!on);
    setHeaderStatus(on ? 'digitando…' : (settings().statusText || 'online'));
    if (on) waTypingTimer = setTimeout(() => { document.body.classList.remove('wam-generating'); setHeaderStatus(settings().statusText || 'online'); }, 25000);
}

/* =====================================================================
   BUILD: chats list screen
   ===================================================================== */
function buildListScreen() {
    if (document.getElementById('wam-list-screen')) return;
    const header = el('div', { class: 'wam-list-header' }, [
        el('div', { class: 'wam-list-title', text: 'WhatsApp' }),
        el('div', { class: 'wam-ic', title: 'Câmera', html: '<i class="fa-solid fa-camera"></i>' }),
        el('div', { class: 'wam-ic', title: 'Pesquisar', html: '<i class="fa-solid fa-magnifying-glass"></i>' }),
        el('div', { class: 'wam-ic', title: 'Menu / Ajustes', html: '<i class="fa-solid fa-ellipsis-vertical"></i>', onclick: toggleSettings }),
    ]);
    const tabs = el('div', { class: 'wam-tabs' }, [
        el('div', { class: 'wam-tab active', text: 'CONVERSAS' }),
        el('div', { class: 'wam-tab', text: 'ATUALIZAÇÕES' }),
        el('div', { class: 'wam-tab', text: 'CHAMADAS' }),
    ]);
    const search = el('div', { class: 'wam-search-wrap' }, [
        el('div', { class: 'wam-search' }, [
            el('i', { class: 'fa-solid fa-magnifying-glass' }),
            el('input', { type: 'text', placeholder: 'Pesquisar' }),
        ]),
    ]);
    const list = el('div', { id: 'wam-list' });
    const fab = el('div', { class: 'wam-fab', title: 'Nova conversa', html: '<i class="fa-solid fa-message"></i>', onclick: () => openContactEditor({ add: true }) });
    const screen = el('div', { id: 'wam-list-screen' }, [header, tabs, search, list, fab]);
    document.body.appendChild(screen);
    renderList();
}

function makeRow(contact, opts = {}) {
    const avatar = el('div', { class: 'wam-avatar' }, [makeAvatarInner(contact)]);
    const previewChildren = [];
    if (opts.previewTick) previewChildren.push(el('span', { class: 'wam-mini-tick', html: MINI_TICK_SVG }));
    previewChildren.push(el('span', { text: contact.preview || '' }));

    const rowTopRight = [el('span', { class: 'wam-time', text: contact.time || '' })];
    const rowBotRight = [];
    if (contact.badge) rowBotRight.push(el('div', { class: 'wam-badge', text: String(contact.badge) }));

    const body = el('div', { class: 'wam-rowbody' }, [
        el('div', { class: 'wam-row-top' }, [el('div', { class: 'wam-name', text: contact.name }), ...rowTopRight]),
        el('div', { class: 'wam-row-bot' }, [el('div', { class: 'wam-preview' }, previewChildren), ...rowBotRight]),
    ]);
    const row = el('div', { class: 'wam-row' + (opts.active ? ' active' : '') + (contact.badge ? ' unread' : '') }, [avatar, body]);
    // tapping any row opens the (single, real) conversation — good cover in public
    row.addEventListener('click', openChatFromList);
    if (typeof opts.onEdit === 'function') {
        const pencil = el('div', { class: 'wam-row-edit', title: 'Editar contato', html: '<i class="fa-solid fa-pen"></i>' });
        pencil.addEventListener('click', (e) => { e.stopPropagation(); opts.onEdit(); });
        row.appendChild(pencil);
    }
    return row;
}

function renderList() {
    const list = document.getElementById('wam-list');
    if (!list) return;
    list.innerHTML = '';
    list.appendChild(el('div', { class: 'wam-archived' }, [
        el('i', { class: 'fa-solid fa-box-archive' }),
        el('span', { class: 'wam-arch-label', text: 'Arquivadas' }),
        el('span', { class: 'wam-arch-count', text: '14' }),
    ]));

    const contact = currentContact();
    const lp = lastMessagePreview();
    const activeRow = makeRow(
        { name: contact.name, avatar: contact.avatar, photo: contact.photo, defaultPic: contact.defaultPic, group: contact.group, preview: lp.text, time: lp.time },
        { active: true, previewTick: lp.fromUser, onEdit: () => openContactEditor({ active: true }) },
    );
    activeRow.dataset.wamActive = '1';

    const contacts = getContacts();
    const head = contacts.slice(0, 2);
    const tail = contacts.slice(2);
    head.forEach(d => list.appendChild(makeRow(d, { onEdit: () => openContactEditor({ id: d.id }) })));
    list.appendChild(activeRow);
    tail.forEach(d => list.appendChild(makeRow(d, { onEdit: () => openContactEditor({ id: d.id }) })));
}

function updateActivePreview() {
    const row = document.querySelector('#wam-list .wam-row[data-wam-active="1"]');
    if (!row) return;
    const lp = lastMessagePreview();
    const prevEl = row.querySelector('.wam-preview');
    const timeEl = row.querySelector('.wam-time');
    if (prevEl) {
        prevEl.innerHTML = '';
        if (lp.fromUser) prevEl.appendChild(el('span', { class: 'wam-mini-tick', html: MINI_TICK_SVG }));
        prevEl.appendChild(el('span', { text: lp.text }));
    }
    if (timeEl && lp.time) timeEl.textContent = lp.time;
}

/* =====================================================================
   VIEW SWITCHING  (chat <-> list) wired to the Android back gesture
   History: [list][chat]; back from chat -> list; back from list -> leave.
   ===================================================================== */
let waHistoryReady = false;
function showChatView() { document.body.classList.add('wam-chat-open'); scrollChatBottom(); }
function showListView() { document.body.classList.remove('wam-chat-open'); refreshHeader(); renderList(); }

function openChatFromList() {
    if (waHistoryReady) { try { history.pushState({ wam: 'chat' }, ''); } catch (e) { /* ignore */ } }
    showChatView();
}
function goBackToList() {
    // close transient layers first
    if (closeContactEditor()) return;
    if (document.body.classList.contains('wam-show-settings')) { toggleSettings(false); return; }
    if (waHistoryReady) { try { history.back(); return; } catch (e) { /* fall through */ } }
    showListView();
}
function setupHistory() {
    try {
        history.replaceState({ wam: 'list' }, '');
        history.pushState({ wam: 'chat' }, '');
        waHistoryReady = true;
    } catch (e) { waHistoryReady = false; }
    window.addEventListener('popstate', (e) => {
        // intercept back to close overlays without leaving the conversation
        if (closeContactEditor()) { if (waHistoryReady) { try { history.pushState({ wam: 'chat' }, ''); } catch (_) {} } return; }
        if (document.body.classList.contains('wam-show-settings')) { toggleSettings(false); if (waHistoryReady) { try { history.pushState({ wam: 'chat' }, ''); } catch (_) {} } return; }
        const st = e.state;
        if (st && st.wam === 'chat') showChatView();
        else showListView();
    });
}

/* =====================================================================
   BUILD: composer (mobile WhatsApp input row)
   ===================================================================== */
function buildComposer() {
    const left = document.getElementById('leftSendForm');
    const right = document.getElementById('rightSendForm');
    const ta = document.getElementById('send_textarea');

    // attach (options) + sticker (extensions) -> move to the right of the input, WhatsApp-style
    const opt = document.getElementById('options_button');
    const wand = document.getElementById('extensionsMenuButton');
    if (right && opt) {
        opt.classList.remove('fa-bars'); opt.classList.add('fa-paperclip'); opt.title = 'Anexar';
        if (opt.parentElement !== right) { right.insertBefore(opt, right.firstChild); }
    }
    if (right && wand) {
        wand.classList.remove('fa-magic-wand-sparkles'); wand.classList.add('fa-note-sticky'); wand.title = 'Figurinhas / Extensões';
        if (opt && opt.parentElement === right) opt.after(wand);
        else if (wand.parentElement !== right) right.insertBefore(wand, right.firstChild);
    }

    // emoji on the far left
    if (left && !left.querySelector('.wam-emoji')) {
        const emoji = el('div', { class: 'wam-emoji', title: 'Emoji', html: '<i class="fa-regular fa-face-smile"></i>' });
        emoji.addEventListener('click', () => ta && ta.focus());
        left.insertBefore(emoji, left.firstChild);
    }

    // green mic circle (shown when the field is empty)
    if (right && !right.querySelector('.wam-mic')) {
        const mic = el('div', { class: 'wam-mic', title: 'Mensagem de voz', html: '<i class="fa-solid fa-microphone"></i>' });
        right.appendChild(mic);
    }

    if (ta) {
        ta.setAttribute('no_connection_text', 'Mensagem');
        ta.setAttribute('connected_text', 'Mensagem');
        ta.setAttribute('placeholder', 'Mensagem');
        if (!ta.dataset.wamPh) {
            ta.dataset.wamPh = '1';
            const phObs = new MutationObserver(() => {
                if (ta.getAttribute('placeholder') !== 'Mensagem') ta.setAttribute('placeholder', 'Mensagem');
            });
            phObs.observe(ta, { attributes: true, attributeFilter: ['placeholder'] });
        }
        if (!ta.dataset.wamBound) {
            ta.dataset.wamBound = '1';
            const sync = () => {
                const has = ta.value.trim().length > 0;
                const form = document.getElementById('form_sheld');
                form && form.classList.toggle('wam-has-text', has);
            };
            ta.addEventListener('input', sync);
            ta.addEventListener('change', sync);
            ta.addEventListener('focus', () => setTimeout(scrollChatBottom, 250));
            sync();
        }
    }
}

/* =====================================================================
   PROCESS CHAT: bubbles, meta, ticks, grouping, date separators
   ===================================================================== */
function clearInjected() {
    document.querySelectorAll('#chat .wam-date-sep, #chat .wam-encryption').forEach(n => n.remove());
}
function ensureMeta(mes, timeText, isUser) {
    const block = mes.querySelector('.mes_block');
    if (!block) return;
    let meta = block.querySelector(':scope > .wam-meta');
    if (!meta) { meta = el('div', { class: 'wam-meta' }, [el('span', { class: 'wam-time' })]); block.appendChild(meta); }
    let timeEl = meta.querySelector('.wam-time');
    if (!timeEl) { timeEl = el('span', { class: 'wam-time' }); meta.appendChild(timeEl); }
    timeEl.textContent = timeText;
    let ticks = meta.querySelector('.wam-ticks');
    if (isUser) { if (!ticks) { ticks = el('span', { class: 'wam-ticks', html: TICK_SVG }); meta.appendChild(ticks); } }
    else if (ticks) { ticks.remove(); }
}
function scrollChatBottom() {
    const chat = document.getElementById('chat');
    if (!chat) return;
    try { chat.scrollTop = chat.scrollHeight; } catch (e) { /* ignore */ }
}

const processChat = debounce(function () {
    const chat = document.getElementById('chat');
    const c = getCtx();
    if (!chat) return;

    clearInjected();
    const messages = Array.from(chat.querySelectorAll(':scope > .mes'));
    let prevUser = null;
    let prevDateKey = null;

    if (messages.length) {
        const enc = el('div', { class: 'wam-encryption' }, [
            el('span', {}, [
                el('i', { class: 'fa-solid fa-lock' }),
                document.createTextNode('As mensagens são protegidas com a criptografia de ponta a ponta e ficam somente entre você e os participantes desta conversa.'),
            ]),
        ]);
        chat.insertBefore(enc, messages[0]);
    }

    messages.forEach(mes => {
        const id = parseInt(mes.getAttribute('mesid'));
        const isUser = mes.getAttribute('is_user') === 'true';
        const msg = (c && Array.isArray(c.chat) && !isNaN(id)) ? c.chat[id] : null;
        const m = momentFor(msg);
        const dk = dateKey(m);
        if (dk !== prevDateKey) {
            const sep = el('div', { class: 'wam-date-sep' }, [el('span', { text: dateLabel(m) })]);
            chat.insertBefore(sep, mes);
            prevDateKey = dk;
            prevUser = null;
        }
        const groupStart = (isUser !== prevUser);
        mes.classList.toggle('wam-group-start', groupStart);
        prevUser = isUser;
        ensureMeta(mes, fmtTime(m), isUser);
    });

    updateActivePreview();
    if (c && c.scrollChatToBottom) { try { c.scrollChatToBottom(); } catch (e) { /* ignore */ } }
    scrollChatBottom();
}, 40);

/* =====================================================================
   CONTACT EDITOR (name / last message / photo)
   ===================================================================== */
function closeContactEditor() {
    const o = document.getElementById('wam-modal-overlay');
    if (o) { o.remove(); return true; }
    return false;
}
function openContactEditor(opts = {}) {
    closeContactEditor();
    const isActive = !!opts.active, isAdd = !!opts.add;
    const cc = currentContact();
    let src = null;
    let name = '', preview = '', time = '', group = false;
    let photoData = null, useDefault = false;

    if (isActive) {
        const ovKey = currentCharKey();
        const ov = ovKey ? charOverrides()[ovKey] : null;
        name = cc.name; group = cc.group;
        const ph = ov ? ov.photo : '';
        if (ph === 'default') useDefault = true; else if (ph) photoData = ph;
    } else if (isAdd) {
        useDefault = true;
    } else {
        src = getContacts().find(c => c.id === opts.id);
        if (!src) return;
        name = src.name || ''; preview = src.preview || ''; time = src.time || ''; group = !!src.group;
        photoData = src.photo || null; useDefault = !!src.defaultPic;
    }

    const field = (label, input) => el('div', { class: 'wam-modal-field' }, [el('label', { text: label }), input]);
    const photoEl = el('div', { class: 'wam-modal-photo', title: 'Escolher imagem' });
    const camOverlay = el('div', { class: 'wam-photo-cam', html: '<i class="fa-solid fa-camera"></i>' });
    const fileInput = el('input', { type: 'file', accept: 'image/*', style: 'display:none' });
    const renderPhoto = () => {
        photoEl.innerHTML = '';
        const temp = { name, group, photo: photoData, defaultPic: useDefault, avatar: (!photoData && !useDefault && isActive) ? cc.avatar : null };
        photoEl.appendChild(makeAvatarInner(temp));
        photoEl.appendChild(camOverlay);
    };
    photoEl.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        try { photoData = await fileToDataURL(f); useDefault = false; renderPhoto(); }
        catch (e) { console.error('[WhatsAppMobile] image read failed', e); }
    });
    const btnChoose = el('button', { class: 'wam-btn ghost', type: 'button', text: 'Escolher foto' });
    btnChoose.addEventListener('click', () => fileInput.click());
    const btnDefault = el('button', { class: 'wam-btn ghost', type: 'button', text: 'Foto padrão' });
    btnDefault.addEventListener('click', () => { photoData = null; useDefault = true; renderPhoto(); });
    const photoActions = el('div', { class: 'wam-photo-actions' }, [btnChoose, btnDefault]);
    if (isActive) {
        const btnChar = el('button', { class: 'wam-btn ghost', type: 'button', text: 'Imagem do personagem' });
        btnChar.addEventListener('click', () => { photoData = null; useDefault = false; renderPhoto(); });
        photoActions.appendChild(btnChar);
    }

    const nameInput = el('input', { type: 'text', value: name, placeholder: 'Nome' });
    const fields = [field('Nome', nameInput)];
    let prevInput = null, timeInput = null, groupInput = null;
    if (!isActive) {
        prevInput = el('input', { type: 'text', value: preview, placeholder: 'Última mensagem' });
        timeInput = el('input', { type: 'text', value: time, placeholder: 'Ex.: 10:06 ou ontem' });
        groupInput = el('input', { type: 'checkbox' });
        groupInput.checked = group;
        fields.push(field('Última mensagem', prevInput));
        fields.push(field('Horário', timeInput));
        fields.push(el('label', { class: 'wam-modal-check' }, [groupInput, document.createTextNode('É um grupo')]));
    } else {
        fields.push(el('div', { class: 'wam-modal-note', text: 'A última mensagem e o horário deste contato são atualizados automaticamente pela conversa.' }));
    }

    const btnSave = el('button', { class: 'wam-btn primary', type: 'button', text: 'Salvar' });
    const btnCancel = el('button', { class: 'wam-btn ghost', type: 'button', text: 'Cancelar' });
    btnCancel.addEventListener('click', closeContactEditor);
    const foot = el('div', { class: 'wam-modal-foot' });
    if (!isActive && !isAdd) {
        const btnDel = el('button', { class: 'wam-btn wam-del', type: 'button', text: 'Remover' });
        btnDel.addEventListener('click', () => {
            const arr = getContacts();
            const i = arr.findIndex(c => c.id === opts.id);
            if (i >= 0) arr.splice(i, 1);
            saveSettings(); renderList(); closeContactEditor();
        });
        foot.appendChild(btnDel);
    }
    foot.appendChild(btnCancel);
    foot.appendChild(btnSave);

    btnSave.addEventListener('click', () => {
        if (isActive) {
            const key = currentCharKey();
            if (key) {
                const ov = charOverrides();
                const nm = nameInput.value.trim();
                const ph = photoData ? photoData : (useDefault ? 'default' : '');
                if (!nm && !ph) delete ov[key]; else ov[key] = { name: nm, photo: ph };
            }
            saveSettings(); refreshHeader(); renderList();
        } else {
            const obj = isAdd ? { id: newContactId() } : src;
            obj.name = nameInput.value.trim() || 'Contato';
            obj.preview = prevInput.value;
            obj.time = timeInput.value.trim();
            obj.group = !!groupInput.checked;
            if (photoData) { obj.photo = photoData; obj.defaultPic = false; }
            else { delete obj.photo; obj.defaultPic = useDefault; }
            if (isAdd) getContacts().push(obj);
            saveSettings(); renderList();
        }
        closeContactEditor();
    });

    const modal = el('div', { class: 'wam-modal' }, [
        el('div', { class: 'wam-modal-head', text: isAdd ? 'Novo contato' : 'Editar contato' }),
        el('div', { class: 'wam-modal-body' }, [
            el('div', { class: 'wam-modal-photo-wrap' }, [photoEl, photoActions, fileInput]),
            ...fields,
        ]),
        foot,
    ]);
    const overlay = el('div', { id: 'wam-modal-overlay', class: 'wam-modal-overlay' }, [modal]);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeContactEditor(); });
    document.body.appendChild(overlay);
    renderPhoto();
    setTimeout(() => nameInput.focus(), 30);
}

/* =====================================================================
   SETTINGS overlay (reveal SillyTavern's real controls) + ext settings
   ===================================================================== */
function toggleSettings(force) {
    const want = (typeof force === 'boolean') ? force : !document.body.classList.contains('wam-show-settings');
    document.body.classList.toggle('wam-show-settings', want);
}
function buildSettingsCloseButton() {
    if (document.getElementById('wam-settings-close')) return;
    const btn = el('div', { id: 'wam-settings-close', title: 'Fechar', html: '<i class="fa-solid fa-xmark"></i>' });
    btn.addEventListener('click', () => toggleSettings(false));
    document.body.appendChild(btn);
}
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (closeContactEditor()) return;
    if (document.body.classList.contains('wam-show-settings')) { toggleSettings(false); return; }
});

function buildSettingsPanel() {
    const host = document.getElementById('extensions_settings') || document.getElementById('extensions_settings2');
    if (!host || document.getElementById('wam-settings-block')) return;
    const s = settings();
    const block = el('div', { id: 'wam-settings-block', class: 'inline-drawer' }, [
        el('div', { class: 'inline-drawer-toggle inline-drawer-header' }, [
            el('b', { text: 'WhatsApp Mobile Skin' }),
            el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
        ]),
        el('div', { class: 'inline-drawer-content' }, [
            labeledCheckbox('Ativar skin do WhatsApp', s.enabled, (v) => { s.enabled = v; saveSettings(); applyEnabled(); }),
            labeledCheckbox('Cabeçalho claro (em vez de verde)', s.headerLight, (v) => { s.headerLight = v; saveSettings(); applyHeaderStyle(); }),
            labeledText('Status do contato', s.statusText, (v) => { s.statusText = v; saveSettings(); refreshHeader(); }),
            el('small', { style: 'display:block;margin:10px 0 4px;opacity:.7', text: 'Nome/foto do contato: toque no nome no topo da conversa, ou no lápis de um contato na lista.' }),
            el('small', { style: 'display:block;margin:0 0 4px;opacity:.7', text: 'Para abrir os painéis do SillyTavern (personagens, configurações…), toque no ⋮ no topo. Use o X ou o botão Voltar para fechar.' }),
            resetContactsButton(),
        ]),
    ]);
    host.appendChild(block);
}
function resetContactsButton() {
    const btn = el('div', { class: 'menu_button', style: 'display:inline-block;margin-top:4px', text: 'Restaurar contatos padrão' });
    btn.addEventListener('click', () => { const s = settings(); s.contacts = seedContacts(); saveSettings(); renderList(); });
    return btn;
}
function labeledCheckbox(label, checked, onChange) {
    const input = el('input', { type: 'checkbox' });
    input.checked = !!checked;
    input.addEventListener('change', () => onChange(input.checked));
    return el('label', { class: 'checkbox_label', style: 'display:flex;align-items:center;gap:8px;margin:8px 0' }, [input, document.createTextNode(label)]);
}
function labeledText(label, value, onChange) {
    const input = el('input', { type: 'text', class: 'text_pole', value: value || '' });
    input.addEventListener('input', debounce(() => onChange(input.value), 250));
    return el('div', { style: 'margin:8px 0' }, [el('small', { text: label, style: 'display:block;margin-bottom:3px' }), input]);
}

/* =====================================================================
   THEME COLOUR (tints the Android status bar to match, in PWA/standalone)
   ===================================================================== */
function applyHeaderStyle() {
    const s = settings();
    document.body.classList.toggle('wam-header-light', !!s.headerLight);
    setThemeColor(s.enabled ? (s.headerLight ? '#f6f6f6' : '#008069') : null);
}
function setThemeColor(color) {
    let m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'theme-color'); document.head.appendChild(m); }
    if (m.dataset.wamOld === undefined) m.dataset.wamOld = m.getAttribute('content') || '';
    if (color) m.setAttribute('content', color);
    else if (m.dataset.wamOld) m.setAttribute('content', m.dataset.wamOld);
}

/* =====================================================================
   ENABLE / DISABLE
   ===================================================================== */
function applyEnabled() {
    const s = settings();
    document.body.classList.toggle('wam-skin', !!s.enabled);
    if (s.enabled) {
        buildTopbar(); buildListScreen(); buildComposer(); buildSettingsCloseButton();
        applyHeaderStyle();
        refreshHeader(); renderList();
        if (!document.body.classList.contains('wam-chat-open') && !document.body.classList.contains('wam-list-pinned')) {
            document.body.classList.add('wam-chat-open');   // open straight into the conversation
        }
        processChat();
    } else {
        setThemeColor(null);
    }
}

/* =====================================================================
   INIT
   ===================================================================== */
function bindEvents() {
    const c = getCtx();
    if (!c || !c.eventSource || !c.eventTypes) return;
    const E = c.eventTypes;
    const on = (evt, fn) => { if (evt) c.eventSource.on(evt, fn); };

    on(E.CHAT_CHANGED, () => { buildComposer(); refreshHeader(); renderList(); setTyping(false); processChat(); });
    on(E.USER_MESSAGE_RENDERED, () => processChat());
    on(E.CHARACTER_MESSAGE_RENDERED, () => { setTyping(false); processChat(); });
    on(E.MESSAGE_SWIPED, () => processChat());
    on(E.MESSAGE_DELETED, () => processChat());
    on(E.MESSAGE_EDITED, () => processChat());
    on(E.MESSAGE_UPDATED, () => processChat());
    on(E.MORE_MESSAGES_LOADED, () => processChat());
    on(E.GENERATION_STARTED, () => setTyping(true));
    on(E.GENERATION_ENDED, () => setTyping(false));
    on(E.GENERATION_STOPPED, () => setTyping(false));

    const chat = document.getElementById('chat');
    if (chat) {
        const obs = new MutationObserver((muts) => {
            for (const mu of muts) {
                for (const n of mu.addedNodes) if (n.nodeType === 1 && n.classList && n.classList.contains('mes')) { processChat(); return; }
                for (const n of mu.removedNodes) if (n.nodeType === 1 && n.classList && n.classList.contains('mes')) { processChat(); return; }
            }
        });
        obs.observe(chat, { childList: true });
    }

    // keep the latest message visible as the on-screen keyboard opens/closes
    if (window.visualViewport) {
        const vvHandler = debounce(scrollChatBottom, 80);
        window.visualViewport.addEventListener('resize', vvHandler);
        window.visualViewport.addEventListener('scroll', vvHandler);
    }
}

function init(c) {
    try {
        applyEnabled();
        buildSettingsPanel();
        setupHistory();
        bindEvents();
        setTimeout(buildSettingsPanel, 1500);
        setTimeout(processChat, 600);
        console.log('[WhatsAppMobile] skin initialised');
    } catch (e) {
        console.error('[WhatsAppMobile] init error', e);
    }
}

(function boot() {
    const start = () => {
        const c = getCtx();
        if (c && c.eventSource && c.eventTypes) {
            init(c);
            try { c.eventSource.on(c.eventTypes.APP_READY, () => { applyEnabled(); processChat(); }); } catch (e) { /* ignore */ }
            return true;
        }
        return false;
    };
    if (!start()) {
        const iv = setInterval(() => { if (start()) clearInterval(iv); }, 120);
        setTimeout(() => clearInterval(iv), 20000);
    }
})();
