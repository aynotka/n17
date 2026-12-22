$d = 'D:\n17render\final3'
$t = (Get-ChildItem "$d\t*.png" -ErrorAction SilentlyContinue).Count
$s = (Get-ChildItem "$d\s*.png" -ErrorAction SilentlyContinue).Count
$err = Select-String -Path 'D:\n17render\final3-*.txt' -Pattern 'Traceback' -ErrorAction SilentlyContinue | Select-Object -First 1
"s=$s/2 t=$t/180 $(if ($err) { 'ERR' })"
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
if (Test-Path "$d\DONE.txt") { 'DONE' }
