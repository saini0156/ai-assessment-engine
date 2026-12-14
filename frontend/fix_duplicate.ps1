$content = Get-Content 'C:\Users\91862\OneDrive\Desktop\Rahul KP\ai-assessment-engine\frontend\src\app\quiz\new\page.tsx' -Raw
$parts = $content.Split('function CompactLanguageDropdown({', 3)
if ($parts.Count -ge 3) {
    $newContent = $parts[0] + 'function CompactLanguageDropdown({' + $parts[2]
    Set-Content 'C:\Users\91862\OneDrive\Desktop\Rahul KP\ai-assessment-engine\frontend\src\app\quiz\new\page.tsx' -Value $newContent
    Write-Host 'Done'
} else {
    Write-Host 'Failed: ' $parts.Count
}