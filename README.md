# 120일 회화 코치

휴대폰 홈 화면에 설치해서 쓰는 영어(나중에 일본어) 회화 연습 앱. 일차를 고르면 그날 단계 파일을 수업 지침으로 그대로 써서 수업이 바로 시작된다. PC 서버 없이 휴대폰이 OpenAI에 직접 연결한다.

| 일차 | 수업 지침 파일 |
|---|---|
| 1~30 | `public/prompts/en/stage1.txt` (1단계) |
| 31~60 | `public/prompts/en/stage2.txt` (2단계) |
| 61~90 | `public/prompts/en/stage3.txt` (3단계) |
| 91~120 | `public/prompts/en/stage4.txt` (4단계) |

## 구조

- `public/` : 앱 전체. 이 폴더를 그대로 인터넷(GitHub Pages 등)에 올리면 휴대폰에서 열 수 있다.
- OpenAI API 키는 앱의 **설정**에 넣는다. 휴대폰 브라우저 안에만 저장되고 파일에는 들어가지 않는다.
- 대화, 정리, 진도도 휴대폰 안에 저장된다.
- `server.js`, `start-coach.bat` : PC에서 미리 볼 때만 쓰는 간단한 서버 (http://localhost:5180).

## 휴대폰에 설치 (안드로이드)

1. Chrome으로 앱 주소를 연다.
2. 오른쪽 위 ⋮ → **홈 화면에 추가** (또는 **앱 설치**).
3. 홈 화면 아이콘으로 실행 → **설정**에 OpenAI API 키 입력 → 일차 입력 후 **수업 시작**.

## 일본어

`public/prompts/ja/` 에 stage1~4.txt 를 넣고 다시 올리면 일본어 탭이 열린다.
