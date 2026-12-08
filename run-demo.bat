@echo off
setlocal
cd /d "%~dp0"

if not exist "backend\node_modules" (
  echo [1/3] Installing backend dependencies...
  call npm.cmd --prefix backend install --omit=optional
)

if not exist "frontend\node_modules" (
  echo [2/3] Installing frontend dependencies...
  call npm.cmd --prefix frontend install
)

echo [3/3] Starting Shared KYC ^& Bad-Debt Registry...
echo Open http://127.0.0.1:5173/ in your browser.
node scripts/dev.js
