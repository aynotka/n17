$d = 'D:\n17render\final2'
$t = (Get-ChildItem "$d\t*.png" -ErrorAction SilentlyContinue).Count
$p = (Get-ChildItem "$d\p*.png" -ErrorAction SilentlyContinue).Count
$s = (Get-ChildItem "$d\s*.png" -ErrorAction SilentlyContinue).Count
$err = Select-String -Path 'D:\n17render\final2-*.txt' -Pattern 'Traceback' -ErrorAction SilentlyContinue | Select-Object -First 1
"p=$p/270 s=$s/2 t=$t/180 $(if ($err) { 'ERR ' + $err.Filename })"
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
if (Test-Path "$d\DONE.txt") { 'DONE' }
