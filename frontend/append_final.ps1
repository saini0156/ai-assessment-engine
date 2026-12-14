$path = 'C:\Users\91862\OneDrive\Desktop\Rahul KP\ai-assessment-engine\frontend\src\app\quiz\new\page.tsx'
$additional = Get-Content 'C:\Users\91862\OneDrive\Desktop\Rahul KP\ai-assessment-engine\frontend\append_components.txt' -Raw
$content = Get-Content $path -Raw
$newContent = $content + "`n" + $additional
Set-Content $path -Value ($content + "`n" + $additional)
Write-Host 'Appended components'