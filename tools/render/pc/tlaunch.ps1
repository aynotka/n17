Remove-Item D:\n17render\final\ALL.txt -ErrorAction SilentlyContinue
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c D:\n17render\trans.bat'; CurrentDirectory = 'D:\n17render' }
"trans queued pid $($r.ProcessId)"
