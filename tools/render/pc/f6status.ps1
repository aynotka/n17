$d = 'D:\n17render\final6'
$c = (Get-ChildItem "$d\c*.png" -ErrorAction SilentlyContinue).Count
$t = (Get-ChildItem "$d\t*.png" -ErrorAction SilentlyContinue).Count
$err = Select-String -Path 'D:\n17render\final6-*.txt' -Pattern 'Traceback' -ErrorAction SilentlyContinue | Select-Object -First 1
"c=$c/271 t=$t/119 $(if ($err) { 'ERR ' + $err.Filename })"
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
if (Test-Path "$d\DONE.txt") { 'DONE' }
