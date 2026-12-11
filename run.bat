@echo off
chcp 65001 >nul
setlocal EnableExtensions
rem ==========================================================================
rem  세아위브 로컬 실행 (Windows)
rem
rem    run.bat          점검 - 설치 - 인프라 - DB - 개발 서버 실행 (브라우저 자동 열림)
rem    run.bat check    필요한 프로그램과 포트만 점검
rem    run.bat reseed   시드 데이터를 지우고 다시 채운 뒤 실행
rem    run.bat stop     인프라 컨테이너 중지 (데이터는 유지)
rem
rem  필요한 것: Node.js 22, pnpm 12.26.0(없으면 자동 설치), Docker Desktop
rem  개발 서버는 Ctrl+C 로 끝낸다. 컨테이너는 계속 떠 있으니 run.bat stop 으로 끈다.
rem ==========================================================================
cd /d "%~dp0"
title 세아위브 로컬 실행
set "MODE=%~1"
if "%MODE%"=="" set "MODE=run"

if /i "%MODE%"=="stop" goto :stop
if /i "%MODE%"=="check" goto :checks
if /i "%MODE%"=="run" goto :checks
if /i "%MODE%"=="reseed" goto :checks
echo 알 수 없는 명령: %MODE%
echo 사용: run.bat [check ^| reseed ^| stop]
exit /b 2

rem --------------------------------------------------------------------------
:checks
echo.
echo [1/6] 필요한 프로그램 점검
echo.

rem --- Node.js ---
where node >nul 2>&1
if errorlevel 1 (
  echo   [실패] Node.js 가 설치되어 있지 않습니다.
  echo          https://nodejs.org 에서 Node.js 22 LTS 를 설치하고 새 터미널에서 다시 실행하세요.
  echo          또는: winget install OpenJS.NodeJS.LTS
  goto :fail
)

rem --- pnpm: 없으면 corepack, 그래도 안 되면 npm 으로 설치 ---
where pnpm >nul 2>&1
if not errorlevel 1 goto :pnpm_ok
echo   [설치] pnpm 이 없어서 corepack 으로 켭니다...
call corepack enable >nul 2>&1
where pnpm >nul 2>&1
if not errorlevel 1 goto :pnpm_ok
echo   [설치] corepack 을 쓸 수 없어 npm 으로 pnpm 12.26.0 을 설치합니다...
call npm install -g pnpm@12.26.0
where pnpm >nul 2>&1
if not errorlevel 1 goto :pnpm_ok
echo   [실패] pnpm 을 설치하지 못했습니다.
echo          관리자 권한 터미널에서 "corepack enable" 을 실행하거나
echo          "npm install -g pnpm@12.26.0" 후 새 터미널에서 다시 실행하세요.
goto :fail
:pnpm_ok

rem --- Docker ---
where docker >nul 2>&1
if errorlevel 1 (
  echo   [실패] Docker 가 설치되어 있지 않습니다.
  echo          Docker Desktop 을 설치하세요: https://www.docker.com/products/docker-desktop/
  echo          또는: winget install Docker.DockerDesktop   - WSL 2 가 필요합니다
  goto :fail
)
docker compose version >nul 2>&1
if errorlevel 1 (
  echo   [실패] "docker compose" 를 쓸 수 없습니다. Docker Desktop 을 최신 버전으로 업데이트하세요.
  goto :fail
)
docker info >nul 2>&1
if not errorlevel 1 goto :docker_ok
set "DOCKER_EXE=%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
if not exist "%DOCKER_EXE%" (
  echo   [실패] Docker 엔진이 실행 중이 아닙니다. Docker Desktop 을 켠 뒤 다시 실행하세요.
  goto :fail
)
echo   [대기] Docker Desktop 을 시작합니다. 최대 3분 기다립니다...
start "" "%DOCKER_EXE%"
set /a TRIES=0
:docker_wait
ping -n 4 127.0.0.1 >nul
docker info >nul 2>&1
if not errorlevel 1 goto :docker_ok
set /a TRIES+=1
if %TRIES% lss 60 goto :docker_wait
echo   [실패] Docker 엔진이 3분 안에 준비되지 않았습니다. Docker Desktop 창의 오류를 확인하세요.
goto :fail
:docker_ok
for /f "delims=" %%v in ('docker version --format "{{.Server.Version}}" 2^>nul') do echo   [OK]   Docker %%v

rem --- 버전, .env, 포트 ---
node tools\run-local.mjs preflight
if errorlevel 1 goto :fail
if /i "%MODE%"=="check" (
  echo.
  echo 점검 완료. 실행하려면 run.bat
  exit /b 0
)

rem --------------------------------------------------------------------------
echo.
echo [2/6] 의존성 설치 - pnpm install
call pnpm install --frozen-lockfile
if errorlevel 1 (
  echo   [실패] pnpm install 실패. 네트워크, 사내 프록시 설정을 확인하세요.
  goto :fail
)

echo.
echo [3/6] 로컬 인프라 실행 - postgres, redis, storage, mailpit, mock-oauth
echo        처음에는 PostgreSQL 이미지 빌드 때문에 몇 분 걸립니다.
call pnpm infra:up
if errorlevel 1 (
  echo   [실패] 컨테이너를 띄우지 못했습니다. 상태: pnpm infra:ps / 로그: pnpm infra:logs
  echo          "ports are not available" 오류라면 Windows 가 그 포트를 예약한 것입니다.
  echo          확인: netsh interface ipv4 show excludedportrange protocol=tcp
  echo          해결: .env 의 WEAVE_*_PORT 를 예약 범위 밖 번호로 바꾸세요.
  goto :fail
)

echo.
echo [4/6] DB 마이그레이션
call pnpm db:migrate
if errorlevel 1 goto :fail

echo.
if /i "%MODE%"=="reseed" (
  echo [5/6] 시드 데이터 다시 채우기 - 기존 로컬 데이터 삭제
  call pnpm db:seed --reset
) else (
  echo [5/6] 시드 데이터 - 이미 있으면 건너뜁니다
  call pnpm db:seed
)
if errorlevel 1 goto :fail

echo.
echo [6/6] 개발 서버 실행 - web, api, gateway, worker
echo.
echo   웹       http://localhost:5173
echo   API      http://localhost:4000/api/v1/health
echo   메일     http://localhost:8025   - 보낸 메일 확인 Mailpit
echo   파일     http://localhost:8888   - 업로드 파일 SeaweedFS
echo   로그인   alice@sae-a.test / weave-dev-1234   - 개발용 더미 계정
echo.
echo   끝내기: Ctrl+C   컨테이너 끄기: run.bat stop
echo.
start "" /b node tools\run-local.mjs wait-open
call pnpm dev
exit /b %errorlevel%

rem --------------------------------------------------------------------------
:stop
where pnpm >nul 2>&1
if errorlevel 1 (
  docker compose -f infra/docker-compose.yml --env-file .env down
) else (
  call pnpm infra:down
)
exit /b %errorlevel%

:fail
echo.
echo 중단했습니다. 위 메시지를 확인한 뒤 다시 실행하세요.
echo.
pause
exit /b 1
