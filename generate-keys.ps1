$ErrorActionPreference = 'Stop'
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    foreach ($keyName in @('SETUP_TOKEN', 'DEVICE_API_KEY')) {
        $bytes = New-Object byte[] 32
        $rng.GetBytes($bytes)
        $value = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
        Write-Host ($keyName + '=' + $value)
    }
    Write-Host ''
    Write-Host 'Copy these two different values into Vercel Environment Variables.'
    Write-Host 'Keep them private. You do not need to generate them again for each upload.'
} finally {
    $rng.Dispose()
}
