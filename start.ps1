$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

Push-Location (Join-Path $PSScriptRoot 'client')
try {
    npm ci
    npm run build
}
finally {
    Pop-Location
}

dotnet run --project (Join-Path $PSScriptRoot 'server/ItaWorkHours.csproj') --no-launch-profile
