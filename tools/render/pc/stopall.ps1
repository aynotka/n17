Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*.bat*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-Process blender -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3
"blender running: $((Get-Process blender -ErrorAction SilentlyContinue).Count)"
"bat running: $((Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*.bat*' }).Count)"
