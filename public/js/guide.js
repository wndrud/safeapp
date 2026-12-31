import { $ } from './dom.js';

// mp4는 투명 배경을 담지 못한다. 영상의 위쪽 절반은 그림, 아래쪽 절반은 투명도이고 캔버스에서 합친다.
const video = $('guide-video');
const canvas = $('guide-canvas');
const button = $('guide-sound');
const { width, height } = canvas;
const screen = canvas.getContext('2d');
const work = Object.assign(document.createElement('canvas'), { width, height: height * 2 }).getContext('2d', { willReadFrequently: true });

function draw() {
  if (video.readyState < 2) return;
  work.drawImage(video, 0, 0, width, height * 2);
  const picture = work.getImageData(0, 0, width, height);
  const alpha = work.getImageData(0, height, width, height).data;
  // 압축 때문에 생기는 미세한 얼룩을 없애려고 양 끝 값을 잘라 낸다
  for (let i = 0; i < alpha.length; i += 4) picture.data[i + 3] = (alpha[i] - 10) * 1.09;
  screen.putImageData(picture, 0, 0);
  $('guide-poster').hidden = true;
}

const nextFrame = (callback) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(callback) : requestAnimationFrame(callback));
nextFrame(function loop() {
  draw();
  nextFrame(loop);
});

function showSound() {
  button.setAttribute('aria-pressed', String(!video.muted));
  button.setAttribute('aria-label', video.muted ? '안내 음성 켜기' : '안내 음성 끄기');
}

function mute() {
  video.muted = true;
  showSound();
}

// 처음부터 한 번 말한다. 브라우저가 소리를 막으면 소리 없이 움직이기만 하고 false를 돌려준다
async function speak() {
  video.muted = false;
  video.currentTime = 0;
  showSound();
  try {
    await video.play();
  } catch (err) {
    if (err.name === 'AbortError') return true; // 재생 도중 다른 화면으로 넘어간 경우
    mute();
    video.play().catch(() => {});
    return false;
  }
  return true;
}

// 말은 4초 안에 끝난다. 한 번 말하고 나면 묵음으로 돌아가고 움직임만 반복한다
const SPEECH_END = 4.1;
video.addEventListener('timeupdate', () => {
  if (!video.muted && video.currentTime >= SPEECH_END) mute();
});

button.addEventListener('click', () => (video.muted ? speak() : mute()));

// 다른 앱이나 탭으로 가 있는 동안에는 소리가 나지 않게 멈춘다
let resume = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    resume = !video.paused;
    video.pause();
  } else if (resume) video.play().catch(() => {});
});

// 앱을 켤 때 한 번만 자동으로 말한다. 관리자 화면 등에 다녀왔을 때는 다시 말하지 않는다.
const SPOKEN = 'guide-spoken';
const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';

// 첫 화면에서 앱 이름을 누르면 새로고침한 것과 같으므로 다시 말한다
document.querySelector('.brand').addEventListener('click', () => sessionStorage.removeItem(SPOKEN));

async function greet() {
  const spoken = await speak();
  if (spoken) sessionStorage.setItem(SPOKEN, '1');
  return spoken;
}

// 휴대폰 브라우저는 대개 화면을 한 번 누르기 전까지 소리를 막는다. 그때는 처음 누르는 순간 말한다.
function greetOnFirstTouch() {
  const events = ['pointerup', 'keydown'];
  const stop = () => events.forEach((name) => document.removeEventListener(name, onTouch, true));
  async function onTouch(event) {
    stop();
    // 소리 버튼은 스스로 켜고 끄며, 링크는 곧 다른 화면으로 넘어간다
    if (event.target.closest?.('#guide-sound')) return sessionStorage.setItem(SPOKEN, '1');
    if (event.target.closest?.('a')) return;
    if (!await greet()) greetOnFirstTouch();
  }
  events.forEach((name) => document.addEventListener(name, onTouch, true));
}

mute();
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  if (sessionStorage.getItem(SPOKEN) && !reloaded) video.play().catch(() => {});
  else if (!await greet()) greetOnFirstTouch();
}
