@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem PC에서 미리 볼 때만 씁니다. 휴대폰은 인터넷 주소로 엽니다.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:5180"
echo 회화 코치 미리보기가 켜졌습니다. 다 보면 이 창을 닫으세요.
node server.js
pause
