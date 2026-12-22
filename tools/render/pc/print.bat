@echo off
rem Перерендер только печати (270 кадров) в D:\n17render\print2
cd /d D:\n17render
set BL="C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe"
set N17_PLAN=1-1-3-4-2-1
set N17_STEP=60
set N17_PRINT_FRAMES=270
rmdir /s /q print2 2>nul
mkdir print2
%BL% -b -P scene.py -- D:/n17render/enderon D:/n17render/print2 print > print2.txt 2>&1
echo ALLDONE> print2\DONE.txt
