$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$client = Join-Path $root "android/gramsrv-telegram"

$hostName = $env:OPRYGRAM_BOOTSTRAP_HOST
if ([string]::IsNullOrWhiteSpace($hostName)) { $hostName = "127.0.0.1" }
$port = $env:OPRYGRAM_BOOTSTRAP_PORT
if ([string]::IsNullOrWhiteSpace($port)) { $port = "2398" }
$appId = $env:OPRYGRAM_APP_ID
if ([string]::IsNullOrWhiteSpace($appId)) { $appId = "4" }
$appHash = $env:OPRYGRAM_APP_HASH
if ([string]::IsNullOrWhiteSpace($appHash)) { $appHash = "oprygram-local-development" }

if ($hostName -notmatch '^[A-Za-z0-9.-]+$') { throw "Bootstrap host must be a DNS name or IPv4 address." }
if ($port -notmatch '^[0-9]+$' -or [int]$port -lt 1 -or [int]$port -gt 65535) { throw "Bootstrap port must be 1..65535." }
if ($appId -notmatch '^[0-9]+$') { throw "OPRYGRAM_APP_ID must be numeric." }
if ($appHash -notmatch '^[A-Za-z0-9_-]+$') { throw "OPRYGRAM_APP_HASH may contain only letters, digits, _ and -." }

$connections = Join-Path $client "TMessagesProj/jni/tgnet/ConnectionsManager.cpp"
$buildVars = Join-Path $client "TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java"
$gradleProps = Join-Path $client "gradle.properties"
$appGradle = Join-Path $client "TMessagesProj_App/build.gradle"
foreach ($path in @($connections, $buildVars, $gradleProps, $appGradle)) {
    if (-not (Test-Path $path)) { throw "Android submodule is missing or incomplete: $path. Run git submodule update --init --recursive." }
}

function Replace-OneRegex([string]$Path, [string]$Pattern, [string]$Replacement, [string]$Label) {
    $content = [System.IO.File]::ReadAllText($Path)
    $matches = [regex]::Matches($content, $Pattern, [System.Text.RegularExpressions.RegexOptions]::Multiline)
    if ($matches.Count -eq 0 -and $content.Contains($Replacement)) { return }
    if ($matches.Count -ne 1) { throw "Could not safely patch $Label in $Path (matches: $($matches.Count))." }
    $evaluator = [System.Text.RegularExpressions.MatchEvaluator]{ param($match) return $Replacement }
    $regex = [regex]::new($Pattern, [System.Text.RegularExpressions.RegexOptions]::Multiline)
    $content = $regex.Replace($content, $evaluator, 1)
    [System.IO.File]::WriteAllText($Path, $content, [System.Text.UTF8Encoding]::new($false))
}

$bootstrapReplacement = 'TcpAddress("' + $hostName + '", ' + $port + ', TcpAddressFlagStatic, "")'
$appHashReplacement = 'public static String APP_HASH = "' + $appHash + '";'
Replace-OneRegex $connections 'TcpAddress\("10\.172\.61\.102",\s*2398,\s*TcpAddressFlagStatic,\s*""\)' $bootstrapReplacement "bootstrap DC address"
Replace-OneRegex $buildVars 'public static int APP_ID = [0-9]+;' "public static int APP_ID = $appId;" "application ID"
Replace-OneRegex $buildVars 'public static String APP_HASH = "[^"]*";' $appHashReplacement "application hash"
Replace-OneRegex $gradleProps '^APP_PACKAGE=.*$' 'APP_PACKAGE=com.focusgram.messenger' "Android application package"
Replace-OneRegex $appGradle 'applicationIdSuffix "\.beta"' 'applicationIdSuffix ".debug"' "debug application ID suffix"

Write-Host "Applied local FocusGram development settings."
Write-Host "Bootstrap endpoint and app credentials were not printed."
Write-Host "Firebase and push are disabled for this local test build; notifications will not work yet."

$patcher = Join-Path $root "scripts/disable-firebase-dev.py"
python $patcher
if ($LASTEXITCODE -ne 0) { throw "Firebase development patch failed." }

$debrander = Join-Path $root "scripts/debrand-client.py"
python $debrander
if ($LASTEXITCODE -ne 0) { throw "Client debranding patch failed." }

$brander = Join-Path $root "scripts/apply-oprygram-branding.py"
python $brander
if ($LASTEXITCODE -ne 0) { throw "FocusGram branding patch failed." }

$features = Join-Path $root "scripts/patch-android-features.py"
python $features
if ($LASTEXITCODE -ne 0) { throw "FocusGram Android features patch failed." }

$serverSelector = Join-Path $root "scripts/patch-server-selector.py"
python $serverSelector
if ($LASTEXITCODE -ne 0) { throw "FocusGram server selector patch failed." }
