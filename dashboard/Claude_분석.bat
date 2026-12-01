@echo off
rem Claude Code in this folder (reads CLAUDE.md, kospi.db, notes)
cd /d "%~dp0"
if not exist notes mkdir notes
where claude >nul 2>nul || (echo Claude Code not found. Install: https://claude.com/claude-code & pause & exit /b 1)
claude
