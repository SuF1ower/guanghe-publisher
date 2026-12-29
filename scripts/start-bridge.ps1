$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    if (-not (Test-Path -LiteralPath '.env' -PathType Leaf)) {
        throw 'Copy .env.example to .env and configure the bridge first.'
    }
    if ([int](node -p 'parseInt(process.versions.node)') -lt 22) {
        throw 'Node.js 22 or newer is required.'
    }
    node --env-file=.env bridge/server.mjs
    if ($LASTEXITCODE -ne 0) { throw "Bridge exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
