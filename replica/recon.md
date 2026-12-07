# Recon map: Duolingo (Android 앱)

Scope: 학습의 핵심 반복 구조만 다룬다.
- 학습 경로(유닛·레벨), 레슨 문제 풀기, 하루 목표·연속 학습일(스트릭), XP.
- 하트/에너지, 틀린 문제 복습, AI 롤플레이·영상통화.
- 리그, 상점, 친구, 결제 화면 같은 소셜·수익 부분은 범위 밖이다.

For: 개인 사용. 기존 회화 코치 앱(conversation-coach)에 듀오링고식 습관 장치와 짧은 문제를 더하기 위한 분석이다. 판매용 제품이 아니다.
Date: 2026-12-07

> 규칙: 공개 자료(공식 블로그, 앱스토어 소개, 기사)만 봤다.
> - 앱 코드, 비공개 API, 계정 로그인은 쓰지 않았다.
> - 듀오링고 이름, 부엉이 캐릭터, 일러스트, 효과음, 문장·음성 데이터는 가져오지 않는다. 기능과 흐름만 참고한다.
> - 휴대폰 앱 화면 캡처는 아직 없다. `replica/screens/`는 비어 있다. 필요하면 사용자가 자기 휴대폰에서 찍어 넣으면 된다.

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | 공식 블로그: 사용법 | https://blog.duolingo.com/duolingo-101-how-to-learn-a-language-on-duolingo | 경로·레슨·XP 기본 |
| 2 | 공식 블로그: 사용 팁 | https://blog.duolingo.com/how-to-use-duolingo/ | XP 버는 방법 |
| 3 | 공식 블로그: 스트릭 | https://blog.duolingo.com/how-duolingo-streak-builds-habit | 스트릭이 습관을 만드는 원리 |
| 4 | 공식 블로그: 스트릭 유지 | https://blog.duolingo.com/tips-for-maintaining-streak | 스트릭 프리즈 |
| 5 | 공식 블로그: 리그 | https://blog.duolingo.com/duolingo-leagues-leaderboards/ | 30명 주간 XP 경쟁, 10개 리그 |
| 6 | 공식 블로그: 에너지 | https://blog.duolingo.com/duolingo-energy/ | 2025년 하트 → 에너지 전환 |
| 7 | 공식 블로그: 연습 허브 | https://blog.duolingo.com/guide-to-duolingo-practice-hub/ | 오답 복습, 단어, 말하기 연습 |
| 8 | 공식 블로그: 연습 방법 | https://blog.duolingo.com/ways-to-practice-in-duolingo | 경로 안 연습 레벨 |
| 9 | 공식 블로그: 복습 | https://blog.duolingo.com/how-to-review-lessons-on-duolingo | 지난 레벨 다시 하기, Legendary |
| 10 | 공식 블로그: 홈 화면 | https://blog.duolingo.com/new-duolingo-home-screen-design | 길 모양 학습 경로 |
| 11 | 공식 블로그: Max | https://blog.duolingo.com/duolingo-max | 답 설명, 롤플레이 |
| 12 | 앱스토어 소개 | https://apps.apple.com/PH/app/id570060128 | 기능 소개, 화면 구성 |
| 13 | 기사: Max 기능 | https://techcrunch.com/2023/03/14/duolingo-launches-new-subscription-tier-with-access-to-ai-tutor-powered-by-gpt-4 | AI 기능 출시 |
| 14 | 기사: 에너지 불만 | https://www.androidauthority.com/quitting-duolingo-energy-system-3599842/ | 사용자 반응 |
| 15 | 기사: 코스 개편 불만 | https://androidauthority.com/duolingo-course-upgrade-complaints-3685447 | 복습에 안 배운 내용이 섞인다는 불만 |

## Core loop

매일 앱을 열고, 길 위의 다음 레벨에서 2~5분짜리 레슨을 하나 끝내 XP를 얻고 연속 학습일을 지킨다.
사람들이 돈을 내는 이유는 이 루프를 막는 것(하트/에너지)을 없애고, 틀린 문제 복습과 AI 회화를 쓰기 위해서다.

## Screens

| ID | screen | route / how to reach | purpose | key components | states seen |
| --- | --- | --- | --- | --- | --- |
| S01 | 시작·언어 고르기 | 첫 실행 | 배울 언어, 목적, 하루 목표 선택 | 선택 카드, 진행 막대 | 처음 |
| S02 | 수준 확인 | S01 다음 | 처음부터 할지, 짧은 시험으로 건너뛸지 | 선택 카드 | 처음 |
| S03 | 홈(학습 경로) | 하단 탭 1 | 유닛별 레벨이 길처럼 이어진다. 다음 할 레벨이 강조된다 | 유닛 배너, 레벨 동그라미, 상단 상태바(스트릭·보석·하트) | 잠김, 진행 중, 완료(금색), Legendary |
| S04 | 레벨 시작 팝업 | S03 레벨 누르기 | 레슨 시작, 몇 번째 레슨인지 표시 | 말풍선 팝업, 시작 버튼 | 일반, 복습, 잠김 |
| S05 | 레슨 문제 화면 | S04 시작 | 문제를 하나씩 푼다 | 진행 막대, 문제 카드, 단어 블록, 확인 버튼, 하트 수 | 풀기 전, 정답, 오답, 하트 없음 |
| S06 | 정답/오답 하단 시트 | S05 확인 | 맞았는지 보여 주고 정답 표시. 답 설명 버튼 | 색 바뀌는 하단 시트, 계속 버튼 | 정답(초록), 오답(빨강) |
| S07 | 레슨 완료 | S05 마지막 문제 뒤 | 얻은 XP, 정확도, 걸린 시간 | 숫자 카드, 계속 버튼 | 일반, 만점 |
| S08 | 스트릭 축하 | S07 다음(그날 첫 레슨) | 연속 학습일 +1 보여 주기 | 큰 숫자, 이번 주 달력 | 일반, 기록 경신 |
| S09 | 하트/에너지 바닥 | S05에서 다 잃었을 때 | 기다리기, 연습으로 채우기, 구독 권유 | 선택 버튼 | — |
| S10 | 연습(복습) | 하단 탭 | 틀린 문제, 단어, 말하기만 모은 연습 | 카드 목록 | 비어 있음, 있음 |
| S11 | 리그 | 하단 탭 | 이번 주 XP 순위 | 순위표, 남은 시간 | 범위 밖 |
| S12 | 프로필 | 하단 탭 | 총 XP, 최장 스트릭, 업적 | 통계 카드, 배지 | — |
| S13 | 퀘스트 | 하단 탭 | 하루 퀘스트(예: XP 30 얻기) | 진행 막대 목록 | 진행 중, 완료 |
| S14 | AI 롤플레이/영상통화 | 경로 안 또는 Max 메뉴 | 캐릭터와 상황극 대화, 끝나면 피드백 | 채팅/통화 화면, 피드백 카드 | 유료 |
| S15 | 알림 설정·리마인더 | 설정 | 매일 정해진 시간 알림 | 시간 고르기, 토글 | — |

## Flows

```
F01 처음 시작
    S01 -> S02 -> S05(첫 레슨) -> S07 -> S08 -> S03
    happy path clicks: 약 8번
    edge: 수준 시험으로 앞 유닛 건너뛰기, 하루 목표 바꾸기

F02 매일 레슨 하나 (핵심 루프)
    S03 -> S04 -> S05 x 10~15문제 -> S07 -> S08 -> S03
    happy path clicks: 레슨 시작 2번 + 문제마다 답 고르기와 확인 + 마지막 2번
    edge: 중간에 나가기(진행 사라짐), 하트 바닥(S09), 이미 그날 했으면 S08 생략

F03 틀린 문제 복습
    S03 또는 S10 -> 오답 연습 -> S05 -> S07
    edge: 오답이 없을 때 빈 상태, 무료는 횟수 제한

F04 하루 빠짐
    (앱 안 열고 하루 지남) -> 스트릭 프리즈가 있으면 유지, 없으면 0부터
    edge: 시간대 바뀜, 자정 직전에 한 레슨

F05 AI 회화
    S14 시작 -> 상황극 몇 턴 -> 피드백(정확도, 표현 다양성)
    edge: 음성 인식 실패, 중간에 끝내기
```

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| 3D 느낌 큰 버튼(아래 그림자) | 기본, 보조, 비활성 | 눌림, 비활성 | 전부 |
| 레벨 동그라미 | 레슨, 연습, 이야기, 유닛 시험 | 잠김, 현재, 완료, Legendary | S03 |
| 진행 막대 | 레슨, 퀘스트 | 0~100% | S05, S13 |
| 문제 카드 | 아래 '문제 종류' | 풀기 전, 정답, 오답 | S05 |
| 단어 블록(word bank) | 고르기, 놓인 상태 | 기본, 눌림, 사용됨 | S05 |
| 결과 하단 시트 | 정답, 오답 | — | S06 |
| 상단 상태바 | 스트릭 불꽃, 보석, 하트/에너지 | 0일 때 회색 | S03, S05 |
| 축하 화면 | XP, 스트릭, 업적 | — | S07, S08 |
| 하단 탭바 | 5칸 | 선택됨 | 메인 |

문제 종류(공개 자료와 일반적으로 알려진 내용 기준, 신뢰도 중간):
- 뜻 보고 번역하기(단어 블록으로 또는 직접 입력)
- 듣고 받아쓰기
- 듣고 고르기
- 짝 맞추기(단어-뜻 5쌍)
- 빈칸 채우기
- 따라 말하기(음성 인식)
- 그림 보고 고르기

## Inferred data model

```
UserProgress  course(en|ja), current_unit, current_level, total_xp,
              daily_goal_xp, streak_days, longest_streak, last_active_date,
              streak_freezes, hearts_or_energy
              evidence: S03 상단 상태바, S08, S12, 출처 3·4·6
              confidence: high

Unit          id, course, order, title(소통 목표), levels[]
              evidence: S03 유닛 배너, 출처 8·10
              confidence: high

Level         id, unit_id, order, kind(lesson|practice|story|unit_review),
              lessons_total, lessons_done, legendary(bool)
              evidence: S03, S04, 출처 9
              confidence: high

Exercise      id, level_id, type(translate|listen|match|speak|fill|select),
              prompt, answer(s), choices[], audio
              evidence: S05
              confidence: medium

Attempt       exercise_id, date, correct(bool), user_answer
              evidence: S06, 오답 복습(출처 7)
              confidence: medium (서버에서 어떻게 저장하는지는 추측)

MistakeItem   exercise_id or 표현, times_wrong, last_wrong_at, next_review_at
              evidence: S10, 출처 7 (간격 반복은 출처 8)
              confidence: guess (복습 간격 규칙은 비공개)

DayLog        date, xp_earned, lessons_done, goal_met(bool)
              evidence: S08 이번 주 달력, S13 퀘스트
              confidence: medium
```

Relationships: Course 1-n Unit, Unit 1-n Level, Level 1-n Exercise, Exercise 1-n Attempt, Attempt(오답) → MistakeItem, UserProgress 1-n DayLog.

## Feature matrix

See `features.csv`. Must: 7, should: 7, could: 5, skip: 7.

## Out of scope (cannot or should not be cloned)

- 듀오링고 이름, 부엉이(Duo)와 캐릭터(Lily 등), 일러스트, 효과음, 앱 디자인 그대로의 모양
- 듀오링고가 만든 문장, 음성 녹음, 코스 내용. 문제는 우리 120일 커리큘럼에서 AI가 새로 만든다.
- 리그와 친구: 다른 사용자가 있어야 의미가 있는데 이 앱은 혼자 쓴다.
- 보석·상점·구독 결제: 혼자 쓰는 앱에 화폐는 필요 없다.
- 듀오링고 점수, 영어시험(DET) 같은 인증 시험

## 우리 앱에 맞춘 결론

- 회화 코치 앱에는 이미 듀오링고 Max의 가장 비싼 부분(AI 롤플레이, 음성 대화)이 있다.
- 빠진 것은 매일 다시 오게 만드는 장치(스트릭, XP, 하루 목표, 진도 길)와 짧고 빠른 문제(5분 퀴즈, 오답 복습)다.
- 하트/에너지는 기사 14처럼 사용자들이 가장 싫어하는 부분이라 넣지 않는다.

## Size

Screens 15 (우리 앱에 필요한 것은 약 6개), flows 5, entities 7.
Hard parts:
1. AI가 만드는 문제의 정답 채점: 번역은 답이 여러 개일 수 있다.
2. 오답 복습 간격 정하기(간격 반복 규칙).
3. 휴대폰 무료 음성 인식으로 말하기 문제 채점(일본어 정확도).

Size: S~M. 휴대폰 저장만 쓰니 서버가 없다. 스트릭·XP·진도 길은 주말 하나, 퀴즈와 오답 복습까지 하면 1~2주.
