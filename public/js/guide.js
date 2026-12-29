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

button.addEventListener('click', async () => {
  video.muted = !video.muted;
  if (!video.muted) video.currentTime = 0; // 켜면 말을 처음부터 들려준다
  showSound();
  try {
    await video.play();
  } catch (err) {
    if (err.name === 'AbortError') return;
    video.muted = true;
    showSound();
  }
});

// 다른 앱이나 탭으로 가 있는 동안에는 소리가 나지 않게 멈춘다
let resume = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    resume = !video.paused;
    video.pause();
  } else if (resume) video.play().catch(() => {});
});

// 브라우저는 소리 없는 영상만 자동 재생을 허락한다. 막히면 그림이 그대로 보인다.
video.muted = true;
showSound();
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) video.play().catch(() => {});
