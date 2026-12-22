$d = 'D:\n17render\final'
$t = (Get-ChildItem "$d\t*.png" -ErrorAction SilentlyContinue).Count
$p = (Get-ChildItem "$d\p*.png" -ErrorAction SilentlyContinue).Count
$s = (Get-ChildItem "$d\s*.png" -ErrorAction SilentlyContinue).Count
$new = Get-ChildItem 'D:\n17render\final-*.txt' | Where-Object { $_.LastWriteTime -gt (Get-Date).AddMinutes(-90) }
$err = $new | Select-String -Pattern 'Traceback' -ErrorAction SilentlyContinue | Select-Object -First 1
"t=$t/301 p=$p/240 s=$s/2 $(if ($err) { 'ERR: ' + $err.Filename })"
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
if (Test-Path "$d\ALL.txt") { 'DONE' }
