---
title: Expo 앱을 App Store에 출시하기까지
summary: EAS로 빌드하고 심사에 내는 순서와, 권한 문구·백그라운드 모드·업데이트 설정에서 미리 확인할 것을 정리했습니다.
date: 2026-12-28
type: app
tags: app-store, expo
order: 1
image: /poljjak/img/og.png
---
폴짝은 Expo로 만들어 App Store에 출시한 앱입니다. Mac에서 Xcode로 직접 빌드하지 않고 Expo의 클라우드 빌드인 EAS를 씁니다. 출시하면서 정리한 순서와 막히기 쉬운 곳을 적습니다.

## 빌드 종류 나누기

`eas.json`에 용도별 빌드 설정을 둡니다.

```json
{
  "cli": { "appVersionSource": "remote" },
  "build": {
    "production": { "autoIncrement": true },
    "testflight": { "extends": "production", "channel": "testflight" }
  }
}
```

- `appVersionSource: remote`와 `autoIncrement`를 쓰면 빌드 번호를 EAS가 올립니다. 같은 번호로 올려서 거절되는 일이 없습니다.
- `testflight`는 시험용입니다. 화면이나 문구만 바뀌었으면 새로 빌드하지 않고 업데이트로 보냅니다.
- `production`은 App Store에 내는 빌드입니다.

빌드와 업로드는 한 번에 합니다.

```bash
npx eas build --platform ios --profile production --auto-submit
```

업로드가 끝난 뒤 애플이 처리하는 데 10~30분쯤 걸립니다. 그다음 App Store Connect에서 빌드를 고르고 심사에 냅니다.

## 업데이트로 되는 것과 새 빌드가 필요한 것

| 바뀐 것 | 업데이트로 가능한가 |
|---|---|
| 화면, 문구, 앱에 넣은 그림 | 가능 |
| 네이티브 모듈 추가 | 새 빌드 필요 |
| 아이콘, 권한, 설정 플러그인 | 새 빌드 필요 |

`runtimeVersion`을 앱 버전에 맞춰 두면 버전을 올린 순간 이전 버전의 앱은 새 업데이트를 받지 않습니다. 새 네이티브 코드가 필요한 화면이 옛 앱에 내려가 멈추는 사고를 막아 줍니다.

```typescript
runtimeVersion: { policy: 'appVersion' },
updates: {
  url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
  enabled: process.env.EAS_BUILD_PROFILE !== 'production',
},
```

폴짝은 App Store용 빌드에서 업데이트를 껐습니다. 앱이 업데이트를 확인하려고 바깥 서버에 접속하지 않게 하려는 선택입니다. 대신 출시한 뒤의 수정은 모두 새 빌드와 심사를 거칩니다.

> 업데이트를 보낼 때도 빌드와 같은 환경변수가 필요합니다. 지도 키 없이 업데이트를 보냈다가 지도 탭이 사라진 적이 있습니다. `eas update --environment production`처럼 환경을 꼭 지정하고, 명령은 `package.json`의 스크립트로 고정해 두는 편이 안전합니다.

## 쓰지 않는 권한에도 설명이 필요할 때

업로드한 뒤 `ITMS-90683` 메일을 받을 수 있습니다. 권한 설명 문구가 빠졌다는 뜻입니다. 앱이 그 권한을 요청하지 않아도, **설치한 라이브러리 안에 관련 코드가 있으면** 문구가 있어야 합니다.

예를 들어 폴짝은 건강 앱의 걸음 수를 읽기만 하지만, 라이브러리에는 쓰기 기능도 들어 있어서 쓰기 권한 문구까지 필요했습니다. 이럴 때는 사실대로 적습니다.

```typescript
NSHealthUpdateUsageDescription:
  '폴짝은 건강 앱에 데이터를 기록하지 않습니다. 기록 탭에 내 걸음 수를 보여 주기 위해 읽기만 합니다.',
```

문구를 비워 두면 라이브러리가 영어 기본 문구를 넣기도 합니다. 한국어 앱에 영어 권한 창이 뜨지 않도록 직접 채우는 것이 좋습니다.

## 쓰지 않는 기능 빼기

라이브러리를 설치하면 필요 없는 설정이 따라오기도 합니다. 폴짝의 알림은 휴대폰 안에서 예약하는 알림이라 푸시 서버가 필요 없는데, 알림 라이브러리는 푸시 권한을 함께 넣습니다. 짧은 설정 플러그인으로 뺐습니다.

```javascript
const { withEntitlementsPlist } = require('expo/config-plugins');

module.exports = function withoutPushEntitlement(config) {
  return withEntitlementsPlist(config, (c) => {
    delete c.modResults['aps-environment'];
    return c;
  });
};
```

같은 방법으로 댕마실에서는 쓰지 않는 백그라운드 모드를 뺐습니다. 선언만 하고 쓰지 않는 백그라운드 모드는 심사에서 거절될 이유가 됩니다.

플러그인 순서도 확인하세요. 나중에 적은 플러그인의 수정이 먼저 실행됩니다. 다른 플러그인이 넣은 값을 지우려면 그 플러그인보다 **앞에** 적어야 합니다.

## 심사에 내기 전 확인 목록

1. 타입 검사와 테스트를 통과했는가
2. 권한마다 무엇에 쓰는지 한국어로 적혀 있는가
3. 개인정보 답변이 실제 앱과 라이브러리의 동작에 맞는가
4. 심사하는 사람이 기능을 확인하는 방법을 메모에 적었는가
5. 출시 방식을 "수동 출시"로 골랐는가

수동 출시를 고르면 승인된 뒤 원하는 때에 직접 공개할 수 있습니다. 홍보 글과 공개 시점을 맞추기 좋습니다.

## 스토어 링크에는 나라를 넣기

한국에서만 판매하는 앱의 주소를 나라 없이 `apps.apple.com/app/id…`로 적으면 미국 스토어로 연결되어 앱을 찾을 수 없다고 나옵니다. `apps.apple.com/kr/app/id…`처럼 `/kr/`을 넣어야 합니다. 출시한 뒤에야 알게 되어 사이트와 앱의 링크를 모두 고쳤습니다.
