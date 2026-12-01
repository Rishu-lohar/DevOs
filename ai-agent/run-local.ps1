$ErrorActionPreference = "Stop"

$previousEnvironment = $env:ENVIRONMENT
$previousLocation = Get-Location
$venvPython = Join-Path $PSScriptRoot "venv\Scripts\python.exe"
$python = if (Test-Path $venvPython) { $venvPython } else { "python" }

try {
    $env:ENVIRONMENT = "development"
    Set-Location $PSScriptRoot
    & $python -m uvicorn main:app --host 127.0.0.1 --port 8001
    if ($LASTEXITCODE -ne 0) {
        throw "The local AI service exited with code $LASTEXITCODE."
    }
}
finally {
    if ($null -eq $previousEnvironment) {
        Remove-Item Env:ENVIRONMENT -ErrorAction SilentlyContinue
    }
    else {
        $env:ENVIRONMENT = $previousEnvironment
    }
    Set-Location $previousLocation
}
