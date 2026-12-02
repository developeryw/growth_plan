// "들어가시겠습니까?" 같은 네/아니요 확인창. 네 → true, 아니요·Esc → false
const $ = (id) => document.getElementById(id);
const m = $('ask');
let finish = null;

m.addEventListener('keydown', (e) => {
  e.stopPropagation(); // 누른 키가 게임으로 넘어가지 않게
  if (e.key === 'Escape') finish?.(false);
  // 방향키: ←·↑ = 아니요, →·↓ = 네 (Enter로 정한다).
  // 문으로 걸어 들어가며 누르고 있던 키가 계속 반복돼도 바뀌지 않도록, 새로 누른 키만 받는다.
  if (e.repeat) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    e.preventDefault();
    $('ask-no').focus();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    e.preventDefault();
    $('ask-yes').focus();
  }
});
$('ask-yes').onclick = () => finish?.(true);
$('ask-no').onclick = () => finish?.(false);

export function ask(text, yesText = '네', noText = '아니요') {
  finish?.(false); // 이미 떠 있던 확인창은 '아니요'로 닫는다
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yesText;
  $('ask-no').textContent = noText;
  m.hidden = false;
  $('ask-yes').focus(); // Enter를 누르면 바로 '네'
  return new Promise((resolve) => {
    finish = (answer) => {
      finish = null;
      // 숨긴 창 안에 키보드 초점이 남으면 방향키가 게임으로 가지 않으므로 초점을 빼 준다
      if (m.contains(document.activeElement)) document.activeElement.blur();
      m.hidden = true;
      resolve(answer);
    };
  });
}

// 장면이 바뀔 때 떠 있던 확인창을 닫는다
export function closeAsk() {
  finish?.(false);
}
