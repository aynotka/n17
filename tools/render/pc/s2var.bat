@echo off
rem Пять вариантов кадра слайда магазина (t240): свет «из тени», лёгкое боке
cd /d D:\n17render
set BL="C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe"
set N17_PLAN=1-1-3-4-1-1
set N17_STEP=60
set N17_PRINT_FRAMES=270
rmdir /s /q s2 2>nul
mkdir s2
call :one 1 4 0 0
call :one 2 2.8 0 60
call :one 3 4 1 40
call :one 4 5.6 0 90
call :one 5 3.2 3 30
echo ALLDONE> s2\DONE.txt
goto :eof
:one
set N17_S2_F=%2
set N17_S2_FOCUS=%3
set N17_S2_KEY=%4
mkdir s2\v%1
%BL% -b -P scene.py -- D:/n17render/enderon D:/n17render/s2/v%1 transition 240 > s2\log%1.txt 2>&1
goto :eof
