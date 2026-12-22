@echo off
rem Принтеры левее: карусель и пролёты 121-239
cd /d D:\n17render
set BL="C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe"
set N17_PLAN=1-1-3-1-1-1
set N17_STEP=60
set N17_PRINT_FRAMES=270
set N17_S2_F=4
set N17_S2_FOCUS=0
set N17_S2_KEY=0
set N17_CAROUSEL=1
set N17_ENDER=D:/n17render/ender3
set N17_CAR_STEP=90
rmdir /s /q final6 2>nul
mkdir final6
%BL% -b -P scene.py -- D:/n17render/enderon D:/n17render/final6 carousel > final6-c.txt 2>&1
%BL% -b -P scene.py -- D:/n17render/enderon D:/n17render/final6 transition 121,122,123,124,125,126,127,128,129,130,131,132,133,134,135,136,137,138,139,140,141,142,143,144,145,146,147,148,149,150,151,152,153,154,155,156,157,158,159,160,161,162,163,164,165,166,167,168,169,170,171,172,173,174,175,176,177,178,179,180,181,182,183,184,185,186,187,188,189,190,191,192,193,194,195,196,197,198,199,200,201,202,203,204,205,206,207,208,209,210,211,212,213,214,215,216,217,218,219,220,221,222,223,224,225,226,227,228,229,230,231,232,233,234,235,236,237,238,239 > final6-t.txt 2>&1
echo ALLDONE> final6\DONE.txt
