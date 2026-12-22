$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c D:\n17render\final2.bat'; CurrentDirectory = 'D:\n17render' }
"final2 started pid $($r.ProcessId)"
