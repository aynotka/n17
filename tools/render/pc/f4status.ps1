$d = 'D:\n17render\final4'
$p = (Get-ChildItem "$d\p*.png" -ErrorAction SilentlyContinue).Count
$c = (Get-ChildItem "$d\c*.png" -ErrorAction SilentlyContinue).Count
$t = (Get-ChildItem "$d\t*.png" -ErrorAction SilentlyContinue).Count
$err = Select-String -Path 'D:\n17render\final4-*.txt' -Pattern 'Traceback' -ErrorAction SilentlyContinue | Select-Object -First 1
"p=$p/270 c=$c/109 t=$t/180 $(if ($err) { 'ERR ' + $err.Filename })"
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
if (Test-Path "$d\DONE.txt") { 'DONE' }
