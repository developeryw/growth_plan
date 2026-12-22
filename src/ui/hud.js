// 화면 위 HTML UI: 안내 문구, 앉기 버튼, 채팅창, 리액션 안내, 알림
// 버튼·채팅 처리는 지금 보고 있는 장면(로비/방)이 bind()로 연결한다.
import { REACTIONS } from '../data/reactions.js';
import { iconHtml } from './icons.js';

const $ = (id) => document.getElementById(id);
const MODALS = ['notice', 'avatar', 'games', 'kiosk', 'game-modal', 'delegate', 'board', 'feedback', 'news', 'ask', 'showcase-card', 'announce', 'tree', 'book', 'paper', 'shelf', 'bwelcome', 'wardrobe'];

let handlers = {}; // { onMenu, onAvatar, onSend, onTyping }
export function bind(h) {
  handlers = h;
}

const click = (id, name) => {
  $(id).addEventListener('click', () => {
    $(id).blur(); // 버튼에 포커스가 남아 키 입력을 가로채지 않게
    handlers[name]?.();
  });
};

// 처음 한 번만 부른다
export function init() {
  click('menu-btn', 'onMenu');
  click('avatar-btn', 'onAvatar');
  click('paper-btn', 'onPaper');
  renderReactionHelp();

  const input = $('chat-input');
  input.addEventListener('focus', () => handlers.onTyping?.(true));
  input.addEventListener('blur', () => handlers.onTyping?.(false));
  input.addEventListener('keydown', (e) => {
    // 채팅창이 비어 있을 때 방향키 → 채팅창에서 빠져나와 바로 걷는다 (이 키를 게임으로 그대로 넘긴다)
    if (e.key.startsWith('Arrow') && !input.value && !e.isComposing) {
      input.blur();
      return;
    }
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) {
      const text = input.value.trim();
      input.value = '';
      if (text) handlers.onSend?.(text);
      input.blur();
    } else if (e.key === 'Escape') {
      input.blur();
    }
  });
  // 게임 중에 Enter를 누르면 채팅 입력창으로
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && document.activeElement !== input && !anyModalOpen() && handlers.onSend) {
      e.preventDefault();
      input.focus();
    }
  });
}

// 채팅창에 글을 쓰는 중인지 / 채팅창에서 빠져나오기 (맵을 클릭했을 때)
export function isChatFocused() {
  return document.activeElement === $('chat-input');
}
export function leaveChat() {
  $('chat-input').blur();
}

export function anyModalOpen() {
  return MODALS.some((id) => !$(id).hidden);
}

let lastHint = '';
export function setHint(text) {
  if (text === lastHint) return; // 매 프레임 DOM을 건드리지 않도록
  lastHint = text;
  $('hint').textContent = text;
}

// 로비 좌석에 앉아 있을 때만 [게임 고르기] 버튼을 보여 준다 (일어나기는 E 키)
export function showMenuButton(show) {
  $('menu-btn').hidden = !show;
}

// 크리스마스 이벤트: 찢어진 종이 버튼. count=0이면 숨김
export function setPaperButton(count, combined) {
  const b = $('paper-btn');
  b.hidden = !count;
  b.classList.toggle('ready', count >= 4 && !combined);
  b.replaceChildren(iconEl('paper'), combined ? ' 비밀 쪽지' : count >= 4 ? ' 종이 합치기!' : ` 찢어진 종이 ${count}/4`);
}

function iconEl(name) {
  const i = document.createElement('i');
  i.className = `ico ico-${name}`;
  i.setAttribute('aria-hidden', 'true');
  return i;
}

export function setStatus(text) {
  $('status').textContent = text;
}

export function showAvatarButton(show) {
  $('avatar-btn').hidden = !show;
}

// 화면 가운데 큰 알림 (예: 다른 탭에서 접속 중)
export function showNotice(message, buttonText, onClick) {
  $('notice-text').textContent = message;
  const btn = $('notice-btn');
  btn.textContent = buttonText;
  btn.onclick = onClick;
  $('notice').hidden = false;
}

// 잠깐 떴다 사라지는 안내
let toastTimer;
export function toast(text, ms = 3000) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

function renderReactionHelp() {
  $('reactions').innerHTML = REACTIONS.map((r) => `<div><b>${r.key}</b> ${iconHtml(r.type)} ${r.label}</div>`).join('');
}

// DB에서 지워진 채팅(관리자가 채팅 지우기)은 기록에서도 뺀다
export function removeChatLog(id) {
  $('chat-log').querySelector(`[data-id="${CSS.escape(id)}"]`)?.remove();
}

export function clearChatLog() {
  $('chat-log').innerHTML = '';
}

export function addChatLog(name, text, isMine, id) {
  const log = $('chat-log');
  const line = document.createElement('div');
  line.className = isMine ? 'mine' : '';
  if (id) line.dataset.id = id;
  const who = document.createElement('b');
  who.textContent = name;
  line.append(who, ` ${text}`);
  log.appendChild(line);
  while (log.children.length > 30) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}
