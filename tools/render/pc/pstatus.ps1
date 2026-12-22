$p = (Get-ChildItem 'D:\n17render\print2\p*.png' -ErrorAction SilentlyContinue).Count
$err = Select-String -Path 'D:\n17render\print2.txt' -Pattern 'Traceback' -ErrorAction SilentlyContinue | Select-Object -First 1
"p=$p/270 $(if ($err) { 'ERR' })"
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
if (Test-Path 'D:\n17render\print2\DONE.txt') { 'DONE' }
