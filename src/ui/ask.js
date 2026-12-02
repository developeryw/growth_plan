// "들어가시겠습니까?" 같은 네/아니요 확인창. 네 → true, 아니요·Esc → false
const $ = (id) => document.getElementById(id);
const m = $('ask');
let finish = null;

m.addEventListener('keydown', (e) => {
  e.stopPropagation(); // 누른 키가 게임으로 넘어가지 않게
  if (e.key === 'Escape') finish?.(false);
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
      m.hidden = true;
      resolve(answer);
    };
  });
}

// 장면이 바뀔 때 떠 있던 확인창을 닫는다
export function closeAsk() {
  finish?.(false);
}
