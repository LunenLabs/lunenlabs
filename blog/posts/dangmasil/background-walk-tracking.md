---
title: 화면이 꺼져도 산책을 기록하는 iPhone 앱 만들기
summary: Expo로 백그라운드 위치 기록을 켜고, 앱이 강제로 꺼졌다가 살아나도 산책 시간이 틀리지 않게 만든 방법입니다.
date: 2026-12-28
type: app
tags: expo, gps, typescript
order: 1
---
댕마실은 "산책 시작"을 누르고 휴대폰을 주머니에 넣으면 끝나는 앱입니다. 그래서 화면이 꺼진 동안에도 위치를 계속 받아야 합니다. 켜는 것은 몇 줄이면 되지만, 앱이 중간에 꺼졌을 때를 처리하는 데 훨씬 많은 코드가 들었습니다.

사용한 것은 Expo와 `expo-location`, `expo-task-manager`, `expo-sqlite`입니다.

## 위치 기록 켜기

먼저 `app.config.ts`에서 백그라운드 위치를 선언합니다.

```typescript
ios: {
  infoPlist: {
    UIBackgroundModes: ['location'],
    NSLocationWhenInUseUsageDescription:
      '산책 경로와 거리를 기록하기 위해 위치를 사용합니다. 위치 기록은 이 휴대폰에만 저장됩니다.',
  },
},
plugins: [
  ['expo-location', { isIosBackgroundLocationEnabled: true }],
],
```

기록을 시작하는 코드는 이렇습니다.

```typescript
await Location.startLocationUpdatesAsync(WALK_TASK, {
  accuracy: Location.Accuracy.High,
  distanceInterval: 5,
  activityType: Location.ActivityType.Fitness,
  pausesUpdatesAutomatically: false,
  showsBackgroundLocationIndicator: true,
});
```

- `distanceInterval: 5`는 5m 넘게 움직였을 때만 위치를 받습니다. 강아지가 한참 냄새를 맡는 동안에는 점이 쌓이지 않습니다.
- `pausesUpdatesAutomatically: false`가 없으면 오래 멈춰 있을 때 iOS가 기록을 알아서 멈출 수 있습니다.
- `showsBackgroundLocationIndicator`는 화면 위에 위치 사용 표시를 띄웁니다. 기록 중이라는 사실을 숨기지 않으려고 켰습니다.

**"항상 허용" 권한은 요청하지 않습니다.** 사용자가 앱을 보고 있을 때 직접 시작한 기록은 "앱을 사용하는 동안" 권한만으로 화면이 꺼진 뒤에도 이어집니다. 권한을 적게 요청할수록 사용자에게도, 심사에서도 설명하기 쉽습니다.

## 작업은 파일 맨 위에서 등록하기

위치를 받는 함수는 화면 안이 아니라 모듈이 로드될 때 등록해야 합니다. iOS가 화면 없이 앱을 다시 띄워 위치만 전달하는 경우가 있기 때문입니다.

```typescript
// index.ts: 다른 무엇보다 먼저 불러온다
import './src/tracking/backgroundTask';
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
```

```typescript
// backgroundTask.ts
TaskManager.defineTask(WALK_TASK, async ({ data, error }) => {
  if (error) return;
  const locations = (data as { locations?: LocationInput[] })?.locations;
  if (!locations) return;
  await onLocations(await openAppDb(), locations, expoLocationPort);
});
```

이 함수는 화면 상태를 전혀 쓰지 않습니다. 받은 점을 바로 SQLite에 저장하고, 화면은 데이터베이스를 읽어 보여 주기만 합니다. 화면이 사라져도 잃을 것이 없습니다.

## 산책 시간은 저장된 시각으로 계산하기

타이머 변수로 1초씩 더하면 앱이 꺼지는 순간 시간이 사라집니다. 댕마실은 현재 구간이 시작된 시각만 저장하고, 필요할 때마다 지금 시각과의 차이를 계산합니다.

```typescript
let activeSeconds = walk.activeSeconds;      // 이미 끝난 구간들의 합
if (walk.state === 'active' && startedAt !== null) {
  activeSeconds += secondsBetween(startedAt, now);
}
```

일시정지하면 열려 있던 구간의 시간을 합계에 더하고 구간을 닫습니다. 다시 시작하면 구간 번호가 하나 올라갑니다. 이 번호는 거리를 계산할 때도 씁니다.

## 앱이 꺼졌다가 살아난 경우

가장 까다로웠던 부분입니다. 산책 중에 앱이 꺼지고 20분 뒤에 다시 열렸다고 합시다. iOS가 위치 작업을 되살려 놓았기 때문에 "지금 위치를 받고 있는가?"라고 물으면 그렇다고 답합니다. 하지만 그 20분은 기록되지 않았습니다.

그래서 앱이 시작된 시각을 가장 먼저 적어 두고, 이전 실행에서 마지막으로 받은 위치와 비교합니다.

```typescript
// launch.ts: 어떤 모듈보다 먼저 실행된다
export const LAUNCHED_AT = Date.now();
```

```typescript
const interrupted = !running || launchedAt - lastPrev > STALE_MS; // 2분
```

마지막 위치가 2분보다 오래됐으면 중간에 끊긴 산책으로 봅니다. 이때는 마지막 위치까지만 산책 시간으로 인정하고, 이어서 걸을지 끝낼지 사용자에게 묻습니다.

> 되살아난 작업이 이미 새 점을 몇 개 저장했을 수 있습니다. 이 점까지 "이전 실행의 마지막 위치"로 세면 끊긴 시간이 가려집니다. 앱 시작 시각보다 뒤의 점은 비교에서 빼야 합니다.

## 정리

1. 백그라운드 작업은 앱의 첫 import에서 등록합니다.
2. 받은 위치는 바로 데이터베이스에 저장합니다.
3. 시간은 세지 말고 저장된 시각의 차이로 계산합니다.
4. "작업이 실행 중"이라는 답을 믿지 말고 마지막 기록 시각을 확인합니다.

이렇게 모은 점으로 거리를 재는 방법은 [GPS 점으로 산책 거리 재기](/dangmasil/gps-distance)에 이어서 적었습니다.
