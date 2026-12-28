---
title: 게임으로 음성과 자막이 있는 유튜브 쇼츠 만들기
summary: 웹 게임을 한 장면씩 녹화하고, 자막과 같은 문장을 AI 음성으로 읽고, 소리 크기를 맞춰 쇼츠로 완성하는 과정입니다.
date: 2026-12-28
type: game, ai
tags: tts, ffmpeg
order: 2
image: /games/taecho.jpg
---
태초를 알리려고 게임 화면으로 쇼츠를 만듭니다. 같은 땅을 두 부족장에게 맡기고 누가 더 큰 부족을 만드는지 비교하는 20초대의 영상입니다. 대본을 쓰고 완성본을 확인하는 일은 사람과 AI가 하고, 녹화부터 편집까지는 명령 한 번으로 끝납니다.

![위아래로 나뉜 쇼츠 화면. 위는 칭기즈칸의 부족 131명, 아래는 클레오파트라의 부족 99명이고, 맨 위에 자막과 막대가 있다](/assets/blog/taecho-duel.jpg)

필요한 것은 Playwright, ffmpeg, 그리고 음성 합성 모델입니다.

## 화면을 녹화하지 않고 한 장씩 그리기

화면 녹화 프로그램을 쓰면 컴퓨터가 느려질 때 영상도 끊깁니다. 그래서 게임의 시계를 직접 움직이며 한 장씩 그립니다. 한 장을 그리는 데 오래 걸려도 완성된 영상은 언제나 30프레임입니다.

```javascript
await page.addInitScript(() => {
  window.requestAnimationFrame = () => 0;     // 게임이 스스로 움직이지 않게 한다
  const real = performance.now.bind(performance);
  performance.now = () => (window.__clock ? window.__clock() : real());
});
```

페이지를 가로 360, 세로 640으로 열고 배율을 3으로 하면 쇼츠 크기인 1080×1920이 됩니다. 그린 그림은 파일로 저장하지 않고 ffmpeg에 바로 넘깁니다.

```javascript
const ff = spawn('ffmpeg', [
  '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', '30', '-i', '-',
  '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', 'shot.mp4',
], { stdio: ['pipe', 'inherit', 'inherit'] });

for (const frame of frames) {
  if (!ff.stdin.write(frame)) await new Promise((ok) => ff.stdin.once('drain', ok));
}
ff.stdin.end();
```

`write`가 `false`를 돌려주면 `drain`을 기다려야 합니다. 기다리지 않으면 그림이 메모리에 계속 쌓입니다. `yuv420p`도 꼭 필요합니다. 이 설정이 없으면 재생되지 않는 기기가 있습니다.

## 자막 넣기

자막은 편집 프로그램에서 얹지 않고 같은 캔버스에 그립니다. 게임 화면과 자막이 같은 프레임 번호를 쓰므로 어긋날 일이 없습니다.

```javascript
const text = (t, x, y, size, color = '#fff', max = 330) => {
  do ctx.font = `700 ${size}px "TaechoDisplay", "Malgun Gothic", sans-serif`;
  while (ctx.measureText(t).width > max && size-- > 12);   // 넘치면 글자를 줄인다
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.28;
  ctx.strokeStyle = 'rgba(9,11,16,.94)';
  ctx.strokeText(t, x, y);      // 어두운 테두리를 먼저
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
};
```

- 글자 둘레에 두꺼운 어두운 테두리를 두르면 어떤 배경에서도 읽힙니다.
- 한 줄은 18자까지로 정했습니다. 작은 휴대폰에서도 한눈에 읽히는 길이입니다.
- 화면 맨 아래와 오른쪽은 유튜브 버튼과 제목이 가리므로 중요한 글자를 두지 않습니다.

## 자막과 똑같이 읽기

처음에는 자막과 해설을 다르게 썼습니다. 보는 사람이 읽는 말과 듣는 말이 달라 산만했습니다. 지금은 **자막을 그대로 읽습니다.** 대본도 한 벌만 쓰면 됩니다.

음성은 내 컴퓨터에서 돌아가는 Supertonic 3 모델로 만듭니다.

```python
from supertonic import TTS

tts = TTS(model_dir=model_folder, auto_download=False)
style = tts.get_voice_style("M2")

np.random.seed(seed)
wave, _ = tts.synthesize(text, voice_style=style, lang="ko", total_steps=12, speed=1.1)
```

좋은 결과를 얻는 데 도움이 된 것은 세 가지입니다.

1. **여러 번 읽고 고르기.** 같은 문장도 씨앗 값에 따라 억양이 다릅니다. 다섯 번 만든 뒤 문장 끝의 높이가 가장 차분하게 내려가는 것을 씁니다. 끝이 올라가면 묻는 말처럼 들립니다.
2. **숫자는 한글로 쓰기.** "3명"을 어떻게 읽을지 모델에 맡기지 않습니다. 읽을 문장에 숫자가 있으면 만들기 전에 멈춥니다.
3. **앞뒤의 빈 소리 잘라 내기.** 자막이 뜨는 순간과 목소리가 시작하는 순간이 맞아야 합니다.

## 소리 섞기

말하는 동안에는 배경 소리를 30%로 줄이고, 말이 끝나면 천천히 되돌립니다. 마지막에 ffmpeg로 전체 크기를 맞춥니다.

```bash
ffmpeg -i mix.wav -af "loudnorm=I=-14:TP=-1.5:LRA=9" final.wav
```

`-14 LUFS`는 온라인 영상에 널리 쓰는 크기입니다. 완성본도 다시 재어 확인합니다. 배경음과 효과음은 직접 만든 소리만 써서 저작권 걱정이 없습니다.

## 만들어진 역사가 같은지 확인하기

이야기를 고를 때는 Node에서 게임을 여러 판 돌리고, 녹화는 Chrome에서 합니다. 두 곳의 결과가 다르면 자막은 "칭기즈칸이 이겼다"고 하는데 화면은 반대일 수 있습니다.

그래서 사람의 위치와 난수 상태를 합친 짧은 값을 3초마다 만들어 양쪽을 비교합니다. 하나라도 다르면 영상을 완성으로 치지 않습니다. 이것이 가능한 이유는 [같은 번호면 같은 역사가 펼쳐지는 게임](/taecho/ai-chief-game)이기 때문입니다.

## 유튜브에 올릴 때

올리는 일은 아직 사람이 직접 합니다. 올리기 전에 완성본을 처음부터 끝까지 봅니다.

- 쇼츠의 설명과 댓글에 적은 주소는 눌리지 않습니다. 채널 프로필의 링크에 게임 주소를 넣어 둡니다.
- AI로 만든 음성을 썼다면 설명에 적습니다. 음성 모델마다 사용 조건이 다르니 확인해야 합니다.
- 실제 역사로 오해하지 않도록 시뮬레이션 결과라고 밝힙니다.

올린 영상을 웹 페이지에 넣을 때는 영상 번호로 `iframe`을 만듭니다. 세로 영상이므로 비율을 9:16으로 정합니다.

```text
<iframe
  src="https://www.youtube-nocookie.com/embed/영상번호"
  title="영상 제목"
  loading="lazy"
  allowfullscreen
  style="width: 100%; max-width: 360px; aspect-ratio: 9 / 16; border: 0"
></iframe>
```

`loading="lazy"`는 화면에 가까워졌을 때만 영상을 불러와 페이지가 느려지는 것을 막습니다. 영상에 자막 파일을 따로 올리면 화면 속 자막을 볼 수 없는 사람도 내용을 알 수 있습니다.
