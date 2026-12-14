$content = Get-Content 'C:\Users\91862\OneDrive\Desktop\Rahul KP\ai-assessment-engine\frontend\src\app\quiz\new\page.tsx' -Raw

# Find all occurrences of "function CompactLanguageDropdown({"
$matches = [System.Text.RegularExpressions.Regex]::Matches($content, 'function CompactLanguageDropdown\(\{')
$count = $matches.Count
Write-Host "Found $count CompactLanguageDropdown functions"

if ($count -gt 1) {
    # Find position of second occurrence
    $secondPos = $matches[1].Index
    
    # Find the end of the first function (closing brace of the first function)
    $braceCount = 0
    $inFunction = $false
    $firstEndPos = -1
    
    # Start from first occurrence
    $firstPos = $matches[0].Index
    
    # Find the end of the first function by counting braces
    for ($i = $firstPos; $i -lt $content.Length; $i++) {
        if ($content[$i] -eq '{') {
            $braceCount++
            $inFunction = $true
        }
        if ($content[$i] -eq '}') {
            $braceCount--
        }
        if ($inFunction -and $braceCount -eq 0) {
            $firstEndPos = $i + 1
            break
        }
    }
    
    if ($firstEndPos -gt 0) {
        # Remove the first function (from start of first function to end of first function)
        $newContent = $content.Substring(0, $matches[0].Index) + $content.Substring($firstEndPos)
        Set-Content 'C:\Users\91862\OneDrive\Desktop\Rahul KP\ai-assessment-engine\frontend\src\app\quiz\new\page.tsx' -Value $newContent
        Write-Host "Removed first CompactLanguageDropdown function"
    } else {
        Write-Host "Could not find end of first function"
    }
} else {
    Write-Host "Only one or zero functions found"
}