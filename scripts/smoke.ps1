<#
.SYNOPSIS
  End-to-end smoke test of the whole FieldNotes API, from a clean setup.

.DESCRIPTION
  Starts its OWN throwaway Postgres and Redis containers on free ports (never
  your dev database or queue, and independent of your .env), applies the
  migrations, starts the built API and worker, then walks through a full
  field-work day: admin setup, forms, an enumerator syncing, submissions, CSV
  export (direct and as a background job), token refresh and deactivation. Prints PASS or FAIL for every step and a summary,
  then removes everything it started.

  Run it with:  pnpm smoke
  Needs: Docker Desktop running, Node.js and pnpm.

.PARAMETER SkipBuild
  Use the existing build instead of running "pnpm build" first.

.PARAMETER SkipBrowser
  Skip the browser test of the form builder (it uses Microsoft Edge).
#>
param([switch]$SkipBuild, [switch]$SkipBrowser)

# Not 'Stop': in Windows PowerShell 5.1 that turns any text a program writes to
# stderr (e.g. pnpm's "update available" notice) into a fatal error. Every
# external command's exit code is checked explicitly instead.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$script:results = New-Object System.Collections.Generic.List[object]
$script:baseUrl = $null
$container = "fieldnotes-smoke-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
$apiProcess = $null
$workerProcess = $null
$webProcess = $null
$mobileProcess = $null
$redisContainer = "$container-redis"
$logDir = Join-Path ([IO.Path]::GetTempPath()) $container
$savedEnv = @{}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

function Write-Info([string]$text) { Write-Host "      $text" -ForegroundColor DarkGray }

function Get-FreePort {
  $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $port = $listener.LocalEndpoint.Port
  $listener.Stop()
  return $port
}

function Set-TempEnv([string]$name, [string]$value) {
  if (-not $savedEnv.ContainsKey($name)) {
    $savedEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
  }
  [Environment]::SetEnvironmentVariable($name, $value, 'Process')
}

# Calls the API. Returns Status, Text (body) and Json (parsed, or $null).
# Never throws for HTTP error codes, so each step can check the status itself.
function Invoke-Api([string]$Method, [string]$Path, $Body = $null, [string]$Token = $null) {
  $headers = @{}
  if ($Token) { $headers['Authorization'] = "Bearer $Token" }
  $params = @{ Method = $Method; Uri = "$script:baseUrl$Path"; Headers = $headers; UseBasicParsing = $true; TimeoutSec = 60; ErrorAction = 'Stop' }
  if ($null -ne $Body) {
    $params.Body = ConvertTo-Json -InputObject $Body -Depth 20 -Compress
    $params.ContentType = 'application/json'
  }
  $status = 0; $text = ''
  try {
    $response = Invoke-WebRequest @params
    $status = [int]$response.StatusCode
    $text = [string]$response.Content
  } catch [System.Net.WebException] {
    $errorResponse = $_.Exception.Response
    if ($null -eq $errorResponse) { $text = $_.Exception.Message }
    else {
      $status = [int]$errorResponse.StatusCode
      $text = $_.ErrorDetails.Message
      if (-not $text) { $text = (New-Object IO.StreamReader($errorResponse.GetResponseStream())).ReadToEnd() }
    }
  }
  $json = $null
  if ($text -and ($text.TrimStart().StartsWith('{') -or $text.TrimStart().StartsWith('['))) {
    try { $json = $text | ConvertFrom-Json } catch { $json = $null }
  }
  return [pscustomobject]@{ Status = $status; Text = $text; Json = $json }
}

# Calls the web dashboard like a browser, but without following redirects or
# keeping cookies by itself, so each step can check exactly what came back.
Add-Type -AssemblyName System.Net.Http
$script:webHandler = New-Object System.Net.Http.HttpClientHandler
$script:webHandler.AllowAutoRedirect = $false
$script:webHandler.UseCookies = $false
$script:webClient = New-Object System.Net.Http.HttpClient($script:webHandler)
$script:webUrl = $null

function Invoke-Web([string]$Method, [string]$Path, [hashtable]$Form = $null, [string]$Cookie = $null, [string]$Origin = $null) {
  $request = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), "$script:webUrl$Path")
  if ($Cookie) { $request.Headers.Add('Cookie', $Cookie) }
  if ($Method -eq 'POST') {
    if (-not $Origin) { $Origin = $script:webUrl }
    $request.Headers.Add('Origin', $Origin)
  }
  if ($Form) {
    $pairs = New-Object 'System.Collections.Generic.List[System.Collections.Generic.KeyValuePair[string,string]]'
    foreach ($key in $Form.Keys) { $pairs.Add((New-Object 'System.Collections.Generic.KeyValuePair[string,string]'($key, [string]$Form[$key]))) }
    # (,$pairs): one argument, the whole list (PowerShell would otherwise unpack it).
    $request.Content = New-Object System.Net.Http.FormUrlEncodedContent -ArgumentList (,$pairs)
  }
  $response = $script:webClient.SendAsync($request).GetAwaiter().GetResult()
  $values = $null
  $setCookie = if ($response.Headers.TryGetValues('Set-Cookie', [ref]$values)) { @($values) -join "`n" } else { '' }
  $location = if ($response.Headers.Location) { $response.Headers.Location.OriginalString } else { '' }
  return [pscustomobject]@{
    Status = [int]$response.StatusCode
    Location = $location
    SetCookie = $setCookie
    # The name a download is saved under (Content-Disposition), or ''.
    Disposition = if ($response.Content.Headers.ContentDisposition) { $response.Content.Headers.ContentDisposition.ToString() } else { '' }
    Text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  }
}

# Uploads raw bytes (an audio file) with PUT. Returns only the HTTP status.
function Invoke-RawPut([string]$Path, [byte[]]$Bytes, [string]$ContentType, [string]$Token) {
  try {
    $response = Invoke-WebRequest -Method PUT -Uri "$script:baseUrl$Path" -Headers @{ Authorization = "Bearer $Token" } `
      -Body $Bytes -ContentType $ContentType -UseBasicParsing -TimeoutSec 60 -ErrorAction Stop
    return [int]$response.StatusCode
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
    return 0
  }
}

# Runs one numbered check. The block returns $true (PASS) or a reason string (FAIL).
function Step([string]$name, [scriptblock]$check) {
  $number = $script:results.Count + 1
  $outcome = $null
  $script:stepNote = $null
  try { $outcome = & $check } catch { $outcome = "error: $($_.Exception.Message)" }
  if ($outcome -eq $true) {
    Write-Host ("[PASS] {0,2}. {1}" -f $number, $name) -ForegroundColor Green
    if ($script:stepNote) { Write-Info $script:stepNote }
    $script:results.Add([pscustomobject]@{ Name = $name; Passed = $true })
  } else {
    Write-Host ("[FAIL] {0,2}. {1}" -f $number, $name) -ForegroundColor Red
    Write-Info ([string]$outcome)
    $script:results.Add([pscustomobject]@{ Name = $name; Passed = $false })
  }
}

function Expect($response, [int]$status) {
  if ($response.Status -eq $status) { return $true }
  $snippet = $response.Text
  if ($snippet.Length -gt 300) { $snippet = $snippet.Substring(0, 300) + '...' }
  return "expected HTTP $status, got $($response.Status): $snippet"
}

# ---------------------------------------------------------------------------
# Setup: throwaway Postgres and Redis + migrations + API + worker
# ---------------------------------------------------------------------------

Write-Host ''
Write-Host 'FieldNotes smoke test' -ForegroundColor Cyan
Write-Host '---------------------' -ForegroundColor Cyan

try {
  New-Item -ItemType Directory -Force $logDir | Out-Null

  docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop and try again.' }

  $pgPort = Get-FreePort
  $pgPassword = [guid]::NewGuid().ToString('N')
  Write-Host "Setup: starting a throwaway Postgres ($container, port $pgPort)..."
  docker run -d --rm --name $container -p "127.0.0.1:${pgPort}:5432" `
    -e POSTGRES_USER=smoke -e "POSTGRES_PASSWORD=$pgPassword" -e POSTGRES_DB=fieldnotes_smoke `
    postgres:16-alpine | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the Postgres container.' }
  $ready = $false
  for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
    docker exec $container pg_isready -h 127.0.0.1 -U smoke -d fieldnotes_smoke 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true } else { Start-Sleep -Seconds 1 }
  }
  if (-not $ready) { throw 'Postgres did not become ready in 60 seconds.' }

  $redisPort = Get-FreePort
  Write-Host "Setup: starting a throwaway Redis ($redisContainer, port $redisPort)..."
  docker run -d --rm --name $redisContainer -p "127.0.0.1:${redisPort}:6379" redis:7-alpine | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the Redis container.' }
  $ready = $false
  for ($i = 0; $i -lt 30 -and -not $ready; $i++) {
    $pong = docker exec $redisContainer redis-cli ping 2>$null
    if ($pong -eq 'PONG') { $ready = $true } else { Start-Sleep -Seconds 1 }
  }
  if (-not $ready) { throw 'Redis did not become ready in 30 seconds.' }

  $apiPort = Get-FreePort
  Set-TempEnv 'DATABASE_URL' "postgresql://smoke:$pgPassword@127.0.0.1:$pgPort/fieldnotes_smoke"
  Set-TempEnv 'API_PORT' "$apiPort"
  Set-TempEnv 'JWT_SECRET' ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
  Set-TempEnv 'REDIS_URL' "redis://127.0.0.1:$redisPort"
  Set-TempEnv 'QUEUE_PREFIX' 'smoke'
  Set-TempEnv 'EXPORTS_DIR' (Join-Path $logDir 'exports')
  # Its own recordings folder: never the dev server's storage/recordings.
  Set-TempEnv 'RECORDINGS_DIR' (Join-Path $logDir 'recordings')
  # The mobile app's web build calls the API from a browser, so the API must
  # allow its origin (a real phone needs no CORS).
  $mobilePort = Get-FreePort
  Set-TempEnv 'CORS_ORIGINS' "http://127.0.0.1:$mobilePort"
  # Over 30 sign-ins from one address in this run: more than the API allows by default
  # (that limit has its own tests in apps/api/test).
  Set-TempEnv 'LOGIN_LIMIT_PER_IP' '60'
  # Only the platform owner may start projects (the default, set here so a .env saying otherwise can't change the test).
  Set-TempEnv 'LEAD_SIGNUP' 'closed'
  Set-TempEnv 'PLATFORM_OWNER_EMAIL' ''
  # AI themes (Phase 10): a made-up key and an address where nothing answers,
  # so the switches can be tried while nothing can reach an AI service, whatever .env says.
  $fakeAiKey = 'smoke-not-a-real-key-' + [guid]::NewGuid().ToString('N')
  Set-TempEnv 'AI_PROVIDER' 'openai'
  Set-TempEnv 'AI_MODEL' 'smoke-model'
  Set-TempEnv 'OPENAI_API_KEY' $fakeAiKey
  Set-TempEnv 'OPENAI_BASE_URL' 'http://127.0.0.1:9'

  if (-not $SkipBuild) {
    Write-Host 'Setup: building (pnpm build)...'
    $buildLog = Join-Path $logDir 'build.log'
    cmd /c "pnpm build > `"$buildLog`" 2>&1"
    if ($LASTEXITCODE -ne 0) { throw "Build failed. See $buildLog" }
  }

  Write-Host 'Setup: applying database migrations...'
  $migrateLog = Join-Path $logDir 'migrate.log'
  cmd /c "pnpm --filter @fieldnotes/db exec prisma migrate deploy > `"$migrateLog`" 2>&1"
  if ($LASTEXITCODE -ne 0) { throw "Migrations failed. See $migrateLog" }

  Write-Host "Setup: starting the API on port $apiPort..."
  $apiProcess = Start-Process node -ArgumentList 'apps/api/dist/main.js' -WorkingDirectory $root -PassThru -NoNewWindow `
    -RedirectStandardOutput (Join-Path $logDir 'api.log') -RedirectStandardError (Join-Path $logDir 'api-errors.log')
  $script:baseUrl = "http://127.0.0.1:$apiPort"
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    if ($apiProcess.HasExited) { throw "The API stopped during startup. See $logDir\api-errors.log" }
    $health = Invoke-Api GET '/health'
    if ($health.Status -eq 200) { $up = $true } else { Start-Sleep -Seconds 1 }
  }
  if (-not $up) { throw 'The API did not answer /health within 60 seconds.' }

  Write-Host 'Setup: starting the worker...'
  $workerLog = Join-Path $logDir 'worker.log'
  $workerProcess = Start-Process node -ArgumentList 'apps/worker/dist/main.js' -WorkingDirectory $root -PassThru -NoNewWindow `
    -RedirectStandardOutput $workerLog -RedirectStandardError (Join-Path $logDir 'worker-errors.log')
  $listening = $false
  for ($i = 0; $i -lt 30 -and -not $listening; $i++) {
    if ($workerProcess.HasExited) { throw "The worker stopped during startup. See $logDir\worker-errors.log" }
    if ((Test-Path $workerLog) -and (Select-String -Path $workerLog -Pattern 'listening on' -Quiet)) { $listening = $true }
    else { Start-Sleep -Seconds 1 }
  }
  if (-not $listening) { throw 'The worker did not start listening within 30 seconds.' }

  $webPort = Get-FreePort
  Write-Host "Setup: starting the web dashboard on port $webPort..."
  Set-TempEnv 'API_URL' "http://127.0.0.1:$apiPort"
  $webProcess = Start-Process node -ArgumentList 'node_modules/next/dist/bin/next', 'start', '--port', "$webPort" `
    -WorkingDirectory (Join-Path $root 'apps/web') -PassThru -NoNewWindow `
    -RedirectStandardOutput (Join-Path $logDir 'web.log') -RedirectStandardError (Join-Path $logDir 'web-errors.log')
  $script:webUrl = "http://127.0.0.1:$webPort"
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    if ($webProcess.HasExited) { throw "The web dashboard stopped during startup. See $logDir\web-errors.log" }
    try { if ((Invoke-Web GET '/login').Status -eq 200) { $up = $true } } catch { }
    if (-not $up) { Start-Sleep -Seconds 1 }
  }
  if (-not $up) { throw 'The web dashboard did not answer within 60 seconds.' }

  if (-not $SkipBrowser) {
    Write-Host 'Setup: building the mobile app for the web (for the browser test)...'
    Set-TempEnv 'EXPO_PUBLIC_API_URL' "http://127.0.0.1:$apiPort"
    $mobileLog = Join-Path $logDir 'mobile-build.log'
    cmd /c "pnpm --filter @fieldnotes/mobile export:web --clear > `"$mobileLog`" 2>&1"
    if ($LASTEXITCODE -ne 0) { throw "The mobile web build failed. See $mobileLog" }
    $mobileProcess = Start-Process node -ArgumentList 'scripts/serve-web.mjs', "$mobilePort" `
      -WorkingDirectory (Join-Path $root 'apps/mobile') -PassThru -NoNewWindow `
      -RedirectStandardOutput (Join-Path $logDir 'mobile.log') -RedirectStandardError (Join-Path $logDir 'mobile-errors.log')
    Start-Sleep -Seconds 1
    if ($mobileProcess.HasExited) { throw "The mobile web server stopped. See $logDir\mobile-errors.log" }
  }
  Write-Host ''

  # -------------------------------------------------------------------------
  # The steps
  # -------------------------------------------------------------------------

  $adminEmail = 'smoke.admin@example.com'; $adminPassword = 'smoke-admin-password-1'
  $enumEmail = 'smoke.enumerator@example.com'; $enumPassword = 'smoke-enumerator-password-1'
  $definition = @{
    questions = @(
      @{ id = 'household_size'; type = 'number'; label = 'Household size'; required = $true; min = 1 },
      @{ id = 'water_source'; type = 'single_choice'; label = 'Main water source'; required = $true
         choices = @(@{ id = 'piped'; label = 'Piped water' }, @{ id = 'well'; label = 'Well' }) },
      @{ id = 'notes'; type = 'short_text'; label = 'Notes'; required = $false }
    )
  }
  $submissionId = [guid]::NewGuid().ToString()
  $collectedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
  $goodSubmission = @{ id = $submissionId; formVersionId = $null; answers = @{ household_size = 4; water_source = 'well'; notes = 'The tap is far, call 082 123 4567' }; collectedAt = $collectedAt }

  $admin = $null; $formId = $null; $versionId = $null; $enumId = $null; $enum = $null
  $projectA = $null; $P = $null

  Step 'Register the first account (it becomes the platform owner)' {
    $r = Invoke-Api POST '/auth/register' @{ email = $adminEmail; password = $adminPassword; name = 'Smoke Admin' }
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    if ($r.Json.user.isPlatformOwner -ne $true) { return 'the first account is not the platform owner' }
    $true
  }

  Step 'Log in as the first account' {
    $r = Invoke-Api POST '/auth/login' @{ email = $adminEmail; password = $adminPassword }
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $script:admin = $r.Json
    if (-not $r.Json.refreshToken) { return 'no refresh token in the response' }
    $true
  }
  $admin = $script:admin

  # Reports whether "Forgot password?" by email is on (all SMTP_ settings set) or off.
  Step 'Password recovery by email: the API says whether it is on, and forgot-password agrees' {
    $r = Invoke-Api GET '/auth/recovery-options'
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $forgot = Invoke-Api POST '/auth/forgot-password' @{ email = 'nobody.here@example.com' }
    $script:emailOn = ($r.Json.email -eq $true)
    if ($r.Json.email -eq $true) {
      if ($forgot.Status -ne 202) { return "email is on, but forgot-password gave HTTP $($forgot.Status)" }
      $script:stepNote = 'Password recovery by email: ON (SMTP settings are set)'
    } else {
      if ($forgot.Status -ne 404) { return "email is off, but forgot-password gave HTTP $($forgot.Status)" }
      $script:stepNote = 'Password recovery by email: OFF (no SMTP settings; research leads make reset links instead)'
    }
    $true
  }

  # Phase 10: an address can only change through a link sent to the new one, so only while email is on.
  Step 'Changing an email address: offered only while the server can send email, and never without the password' {
    $status = Invoke-Api GET '/me/email-change' $null $admin.accessToken
    $ok = Expect $status 200; if ($ok -ne $true) { return $ok }
    if ($status.Json.available -ne $script:emailOn) { return "email is $($script:emailOn), but: $($status.Text)" }
    $try = Invoke-Api POST '/me/email-change' @{ newEmail = 'smoke.other@example.com'; currentPassword = 'not-the-password-1' } $admin.accessToken
    $expected = if ($script:emailOn) { 400 } else { 409 }
    if ($try.Status -ne $expected) { return "asking for a change gave HTTP $($try.Status), expected $expected" }
    $fake = Invoke-Api POST '/auth/confirm-email/check' @{ token = ('A' * 43) }
    if ($fake.Status -ne 200 -or $fake.Json.valid -ne $false) { return "a made-up link: $($fake.Text)" }
    $me = Invoke-Api GET '/me' $null $admin.accessToken
    if ($me.Json.email -ne $adminEmail) { return "the address changed to $($me.Json.email)" }
    # The undo link of a change: a made-up one says nothing, and there is nothing to lock.
    $fakeUndo = Invoke-Api POST '/auth/undo-email-change/check' @{ token = ('A' * 43) }
    if ($fakeUndo.Status -ne 200 -or $fakeUndo.Json.valid -ne $false) { return "a made-up undo link: $($fakeUndo.Text)" }
    $useUndo = Invoke-Api POST '/auth/undo-email-change' @{ token = ('A' * 43) }
    if ($useUndo.Status -ne 400) { return "using a made-up undo link gave HTTP $($useUndo.Status)" }
    $lock = Invoke-Api POST '/me/email-change/lock' $null $admin.accessToken
    if ($lock.Status -ne 409) { return "locking without a change gave HTTP $($lock.Status)" }
    $script:stepNote = if ($script:emailOn) { 'offered (email is on)' } else { 'not offered (email is off)' }
    $true
  }

  Step 'Preferences: each account has its own; a made-up time zone is refused' {
    $set = Invoke-Api PATCH '/me/preferences' @{ timeZone = 'Africa/Johannesburg'; dateFormat = 'dmy' } $admin.accessToken
    $ok = Expect $set 200; if ($ok -ne $true) { return $ok }
    $bad = Invoke-Api PATCH '/me/preferences' @{ timeZone = 'Mars/Olympus' } $admin.accessToken
    if ($bad.Status -ne 400) { return "a made-up time zone got HTTP $($bad.Status)" }
    $get = Invoke-Api GET '/me/preferences' $null $admin.accessToken
    if ($get.Json.timeZone -ne 'Africa/Johannesburg' -or $get.Json.dateFormat -ne 'dmy' -or $get.Json.theme -ne 'system') { return "saved: $($get.Text)" }
    $back = Invoke-Api PATCH '/me/preferences' @{ timeZone = $null; dateFormat = 'text' } $admin.accessToken
    Expect $back 200
  }

  Step 'Start project A (its creator becomes its research lead)' {
    $r = Invoke-Api POST '/projects' @{ name = 'Smoke project A' } $admin.accessToken
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    if ($r.Json.role -ne 'OWNER') { return "role is $($r.Json.role), expected OWNER" }
    $script:projectA = $r.Json.id
    $true
  }
  $projectA = $script:projectA; $P = "/projects/$projectA"

  Step "Project A's research lead got a participant prefix automatically, and changes it on the Team page" {
    $list = Invoke-Api GET "$P/members" $null $admin.accessToken
    $ok = Expect $list 200; if ($ok -ne $true) { return $ok }
    $me = @($list.Json) | Where-Object { $_.userId -eq $admin.user.id }
    if (-not $me.participantPrefix) { return "no automatic prefix: $($list.Text)" }
    $set = Invoke-Api PATCH "$P/members/$($admin.user.id)" @{ participantPrefix = 'sa' } $admin.accessToken
    $ok = Expect $set 200; if ($ok -ne $true) { return "changing it: $ok" }
    $after = @($set.Json) | Where-Object { $_.userId -eq $admin.user.id }
    if ($after.participantPrefix -ne 'SA') { return "after the change: $($set.Text)" }
    $script:stepNote = "Suggested $($me.participantPrefix), changed to SA"
    $true
  }

  Step 'Create a form in project A' {
    $r = Invoke-Api POST "$P/forms" @{ title = 'Smoke household survey' } $admin.accessToken
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    $script:formId = $r.Json.id
    $script:versionId = $r.Json.versions[0].id
    $true
  }
  $formId = $script:formId; $versionId = $script:versionId
  $goodSubmission.formVersionId = $versionId

  Step 'Add the questions to the draft' {
    $r = Invoke-Api PUT "$P/forms/$formId/versions/1" @{ schemaJson = $definition } $admin.accessToken
    Expect $r 200
  }

  Step 'Publish the form' {
    $r = Invoke-Api POST "$P/forms/$formId/versions/1/publish" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if (-not $r.Json.publishedAt) { return 'publishedAt is empty' }
    $true
  }

  Step 'A field worker signs up themselves (nobody else ever chooses their password)' {
    $r = Invoke-Api POST '/auth/register' @{ email = $enumEmail; password = $enumPassword; name = 'Smoke Enumerator' }
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    if ($r.Json.user.isPlatformOwner) { return 'a second account became platform owner' }
    $script:enumId = $r.Json.user.id
    $true
  }
  $enumId = $script:enumId

  Step 'Log in as the field worker (a new account sees no project yet)' {
    $r = Invoke-Api POST '/auth/login' @{ email = $enumEmail; password = $enumPassword }
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $script:enum = $r.Json
    $projects = Invoke-Api GET '/projects' $null $r.Json.accessToken
    if (@($projects.Json).Count -ne 0) { return 'a new account already belongs to a project' }
    $true
  }
  $enum = $script:enum

  Step "Turn on project A's join code" {
    $r = Invoke-Api POST "$P/join-code" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if ($r.Json.joinCode -notmatch '^[A-Z2-9]{8}$') { return "unexpected code '$($r.Json.joinCode)'" }
    $script:joinCodeA = $r.Json.joinCode
    $true
  }

  Step 'The field worker joins project A with the code (a wrong code is refused)' {
    $wrong = Invoke-Api POST '/projects/join' @{ code = 'ZZZZZZZZ' } $enum.accessToken
    if ($wrong.Status -ne 404) { return "a wrong code got HTTP $($wrong.Status)" }
    # Typed in lower case with a dash, as people do.
    $typed = $script:joinCodeA.Substring(0, 4).ToLower() + '-' + $script:joinCodeA.Substring(4).ToLower()
    $r = Invoke-Api POST '/projects/join' @{ code = $typed } $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if ($r.Json.id -ne $projectA -or $r.Json.role -ne 'COLLECTOR') { return "joined $($r.Json.id) as $($r.Json.role)" }
    $true
  }

  Step "Download forms on the phone (GET /sync/forms): project A's forms" {
    $r = Invoke-Api GET '/sync/forms' $null $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if (-not (@($r.Json.versions) | Where-Object { $_.id -eq $versionId -and $_.projectId -eq $projectA })) { return 'the published version is not in the list' }
    if (@($r.Json.projects).Count -ne 1 -or $r.Json.projects[0].role -ne 'COLLECTOR') { return "projects: $($r.Text)" }
    if (-not $r.Json.serverTime) { return 'no serverTime' }
    $true
  }

  Step 'Upload a submission (expect created)' {
    $r = Invoke-Api POST '/sync/submissions' @{ submissions = @($goodSubmission) } $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $status = @($r.Json.results)[0].status
    if ($status -ne 'created') { return "status is '$status': $($r.Text)" }
    $true
  }

  Step 'Upload the same submission again (expect duplicate)' {
    $r = Invoke-Api POST '/sync/submissions' @{ submissions = @($goodSubmission) } $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $status = @($r.Json.results)[0].status
    if ($status -ne 'duplicate') { return "status is '$status': $($r.Text)" }
    $true
  }

  Step 'Upload a bad submission (expect rejected)' {
    $bad = @{ id = [guid]::NewGuid().ToString(); formVersionId = $versionId; answers = @{ household_size = 0; water_source = 'river' }; collectedAt = $collectedAt }
    $r = Invoke-Api POST '/sync/submissions' @{ submissions = @($bad) } $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $result = @($r.Json.results)[0]
    if ($result.status -ne 'rejected') { return "status is '$($result.status)'" }
    $script:stepNote = 'rejected because: ' + ((@($result.errors) | ForEach-Object { $_.code }) -join ', ')
    $true
  }

  Step "Fetch submissions as project A's research lead" {
    $r = Invoke-Api GET "$P/submissions?formId=$formId" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $items = @($r.Json.items)
    if ($items.Count -ne 1) { return "expected exactly 1 stored submission, found $($items.Count)" }
    if ($items[0].id -ne $submissionId -or $items[0].enumeratorName -ne 'Smoke Enumerator') { return 'wrong submission returned' }
    $true
  }

  Step 'The field worker sees only their own submissions, and cannot export' {
    $r = Invoke-Api GET "$P/submissions" $null $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if (@($r.Json.items | Where-Object { $_.enumeratorName -ne 'Smoke Enumerator' }).Count -ne 0) { return "someone else's submission is listed" }
    $csv = Invoke-Api GET "$P/submissions/export.csv?formId=$formId" $null $enum.accessToken
    if ($csv.Status -ne 403) { return "export as a field worker: HTTP $($csv.Status)" }
    $true
  }

  # No AI request is made here (it would need an API key and cost money); this
  # checks what an analysis WOULD send, with personal details removed.
  Step 'Preview what an AI analysis would send (personal details removed)' {
    $r = Invoke-Api GET "$P/forms/$formId/questions/notes/redaction-preview" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $sample = @($r.Json.samples)[0].redacted
    if ($sample -ne 'The tap is far, call [PHONE]') { return "unexpected redacted text: '$sample'" }
    $script:stepNote = "would send: $sample"
    $true
  }

  Step 'Export the CSV' {
    $r = Invoke-Api GET "$P/submissions/export.csv?formId=$formId" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if ($r.Text -notmatch '"Household size"' -or $r.Text -notmatch [regex]::Escape($submissionId)) { return 'the CSV lacks the question column or the submission' }
    if ($r.Text -notmatch '"Well"') { return 'the choice was not exported as its label' }
    $script:directCsv = $r.Text
    $true
  }

  $exportId = $null
  Step 'Request a background export (expect QUEUED)' {
    $r = Invoke-Api POST "$P/forms/$formId/exports" $null $admin.accessToken
    $ok = Expect $r 202; if ($ok -ne $true) { return $ok }
    if ($r.Json.status -ne 'QUEUED') { return "status is $($r.Json.status)" }
    $script:exportId = $r.Json.id
    $true
  }
  $exportId = $script:exportId

  Step 'The worker builds the export (wait for SUCCEEDED)' {
    $status = ''
    for ($i = 0; $i -lt 60; $i++) {
      $r = Invoke-Api GET "$P/exports/$exportId" $null $admin.accessToken
      $status = $r.Json.status
      if ($status -eq 'SUCCEEDED' -or $status -eq 'FAILED') { break }
      Start-Sleep -Milliseconds 500
    }
    if ($status -ne 'SUCCEEDED') { return "status is '$status' after 30 seconds: $($r.Text)" }
    if ($r.Json.rowCount -ne 1) { return "rowCount is $($r.Json.rowCount), expected 1" }
    $script:stepNote = "$($r.Json.rowCount) row, $($r.Json.byteSize) bytes, snapshot at $($r.Json.snapshotAt)"
    $true
  }

  Step 'Download the export (same file as the direct export)' {
    $r = Invoke-Api GET "$P/exports/$exportId/download" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if ($r.Text -ne $script:directCsv) { return 'the downloaded file differs from the direct export' }
    $true
  }

  # --- A second, separate project, and proof the two can't see each other ---

  $leadB = $null; $workerB = $null; $projectB = $null; $PB = $null
  Step 'Sign up a second research lead; with LEAD_SIGNUP closed they cannot start a project' {
    $r = Invoke-Api POST '/auth/register' @{ email = 'smoke.leadb@example.com'; password = 'smoke-lead-b-password-1'; name = 'Smoke Lead B' }
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    if ($r.Json.user.isPlatformOwner) { return 'a second account became platform owner' }
    $script:leadB = $r.Json
    $refused = Invoke-Api POST '/projects' @{ name = 'Not allowed' } $r.Json.accessToken
    if ($refused.Status -ne 403) { return "creating a project with LEAD_SIGNUP closed: HTTP $($refused.Status)" }
    $true
  }
  $leadB = $script:leadB

  Step 'Project B: the platform owner starts it, hands it to lead B, and leaves it' {
    $r = Invoke-Api POST '/projects' @{ name = 'Smoke project B' } $admin.accessToken
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    $id = $r.Json.id
    $code = (Invoke-Api POST "/projects/$id/join-code" $null $admin.accessToken).Json.joinCode
    $joined = Invoke-Api POST '/projects/join' @{ code = $code } $leadB.accessToken
    $ok = Expect $joined 200; if ($ok -ne $true) { return "lead B joining: $ok" }
    $promoted = Invoke-Api PATCH "/projects/$id/members/$($leadB.user.id)" @{ role = 'OWNER' } $admin.accessToken
    $ok = Expect $promoted 200; if ($ok -ne $true) { return "promoting lead B: $ok" }
    $left = Invoke-Api DELETE "/projects/$id/members/$($admin.user.id)" $null $admin.accessToken
    if ($left.Status -ne 200) { return "the platform owner leaving: HTTP $($left.Status)" }
    $mine = Invoke-Api GET '/projects' $null $leadB.accessToken
    if (@($mine.Json).Count -ne 1 -or $mine.Json[0].role -ne 'OWNER') { return "lead B's projects: $($mine.Text)" }
    $script:projectB = $id
    $script:joinCodeB = $code
    $true
  }
  $projectB = $script:projectB; $PB = "/projects/$projectB"

  Step "Lead B publishes a form; B's field worker sends an interview" {
    $form = Invoke-Api POST "$PB/forms" @{ title = 'B confidential survey' } $leadB.accessToken
    $ok = Expect $form 201; if ($ok -ne $true) { return $ok }
    $script:formB = $form.Json.id
    $null = Invoke-Api PUT "$PB/forms/$($form.Json.id)/versions/1" @{ schemaJson = $definition } $leadB.accessToken
    $pub = Invoke-Api POST "$PB/forms/$($form.Json.id)/versions/1/publish" $null $leadB.accessToken
    $ok = Expect $pub 200; if ($ok -ne $true) { return "publish: $ok" }
    $script:versionB = $pub.Json.id
    $worker = Invoke-Api POST '/auth/register' @{ email = 'smoke.workerb@example.com'; password = 'smoke-worker-b-password-1'; name = 'Smoke Worker B' }
    $script:workerB = $worker.Json
    $null = Invoke-Api POST '/projects/join' @{ code = $script:joinCodeB } $worker.Json.accessToken
    $sync = Invoke-Api GET '/sync/forms' $null $worker.Json.accessToken
    if (@($sync.Json.versions | Where-Object { $_.projectId -ne $projectB }).Count -ne 0) { return "B's field worker got another project's forms" }
    $script:submissionB = [guid]::NewGuid().ToString()
    $sent = Invoke-Api POST '/sync/submissions' @{ submissions = @(@{ id = $script:submissionB; formVersionId = $script:versionB; answers = @{ household_size = 2; water_source = 'piped'; notes = 'B secret note' }; collectedAt = $collectedAt }) } $worker.Json.accessToken
    if (@($sent.Json.results)[0].status -ne 'created') { return "B's interview: $($sent.Text)" }
    $true
  }
  $workerB = $script:workerB

  Step "Isolation: project A's people get 404 for everything of project B" {
    $paths = @(
      @('GET', $PB), @('GET', "$PB/forms"), @('GET', "$PB/forms/$($script:formB)"), @('GET', "$PB/submissions"),
      @('GET', "$PB/submissions/$($script:submissionB)"), @('GET', "$PB/submissions/export.csv?formId=$($script:formB)"),
      @('GET', "$PB/members"), @('POST', "$PB/join-code"), @('POST', "$PB/forms"), @('GET', "$PB/exports")
    )
    foreach ($who in @(@('lead A (also platform owner)', $admin.accessToken), @('field worker A', $enum.accessToken))) {
      foreach ($p in $paths) {
        $body = if ($p[0] -eq 'POST') { @{ title = 'planted' } } else { $null }
        $r = Invoke-Api $p[0] $p[1] $body $who[1]
        if ($r.Status -ne 404) { return "$($who[0]): $($p[0]) $($p[1]) answered HTTP $($r.Status)" }
        if ($r.Text -match 'B confidential|B secret') { return "$($who[0]): $($p[0]) $($p[1]) leaked B's data" }
      }
    }
    $script:stepNote = "$($paths.Count) routes x 2 people, all 404"
    $true
  }

  Step "The platform owner: no way to set or reset anyone's password, and their own pages show nothing of project B" {
    $before = Invoke-Api POST '/auth/login' @{ email = 'smoke.workerb@example.com'; password = 'smoke-worker-b-password-1' }
    $ok = Expect $before 200; if ($ok -ne $true) { return "B's field worker signing in: $ok" }
    $id = $workerB.user.id
    $made = Invoke-Api POST '/users' @{ email = 'planted@example.com'; password = 'planted-password-1'; name = 'Planted' } $admin.accessToken
    if ($made.Status -ne 404) { return "making an account with a password: HTTP $($made.Status)" }
    $set = Invoke-Api POST "/users/$id/reset-password" @{ password = 'planted-password-1' } $admin.accessToken
    if ($set.Status -ne 404) { return "setting a password: HTTP $($set.Status)" }
    $link = Invoke-Api POST "/users/$id/reset-link" $null $admin.accessToken
    if ($link.Status -ne 404) { return "making a reset link: HTTP $($link.Status)" }
    if ($script:emailOn) {
      # Not sent here (it would email a made-up address); the API tests cover it.
      $note = 'Send reset email: available (email is on), not sent by the smoke test'
    } else {
      $mail = Invoke-Api POST "/users/$id/send-reset-email" $null $admin.accessToken
      if ($mail.Status -ne 409) { return "Send reset email while email is off: HTTP $($mail.Status)" }
      $note = 'Send reset email: refused while email is off'
    }
    foreach ($path in @('/users', "/users/$id/password-resets", "/users/$($leadB.user.id)/password-resets", '/projects', '/sync/forms')) {
      $r = Invoke-Api GET $path $null $admin.accessToken
      $ok = Expect $r 200; if ($ok -ne $true) { return "GET $($path): $ok" }
      if ($r.Text -match 'B confidential|B secret|Smoke project B' -or $r.Text.Contains($projectB)) { return "GET $path showed something of project B" }
    }
    $after = Invoke-Api POST '/auth/login' @{ email = 'smoke.workerb@example.com'; password = 'smoke-worker-b-password-1' }
    $ok = Expect $after 200; if ($ok -ne $true) { return "B's field worker after: $ok" }
    $script:stepNote = $note
    $true
  }

  Step "Isolation: B's ids through project A's own URLs are not found either" {
    foreach ($path in @("$P/forms/$($script:formB)", "$P/submissions/$($script:submissionB)", "$P/submissions/export.csv?formId=$($script:formB)")) {
      $r = Invoke-Api GET $path $null $admin.accessToken
      if ($r.Status -ne 404) { return "GET $path answered HTTP $($r.Status)" }
    }
    $forms = Invoke-Api GET "$P/forms" $null $admin.accessToken
    if (@($forms.Json | Where-Object { $_.id -eq $script:formB }).Count -ne 0) { return "B's form is in A's list" }
    $subs = Invoke-Api GET "$P/submissions" $null $admin.accessToken
    if (@($subs.Json.items | Where-Object { $_.id -eq $script:submissionB }).Count -ne 0) { return "B's submission is in A's list" }
    $true
  }

  Step 'Isolation: lead B sees nothing of project A' {
    foreach ($path in @($P, "$P/forms", "$P/forms/$formId", "$P/submissions", "$P/submissions/$submissionId")) {
      $r = Invoke-Api GET $path $null $leadB.accessToken
      if ($r.Status -ne 404) { return "GET $path answered HTTP $($r.Status)" }
    }
    $sync = Invoke-Api GET '/sync/forms' $null $leadB.accessToken
    if (@($sync.Json.versions | Where-Object { $_.id -eq $versionId }).Count -ne 0) { return "lead B downloaded A's form" }
    $true
  }

  Step "Isolation: an upload by A's field worker against B's form is refused, and nothing is stored" {
    $id = [guid]::NewGuid().ToString()
    $r = Invoke-Api POST '/sync/submissions' @{ submissions = @(@{ id = $id; formVersionId = $script:versionB; answers = @{ household_size = 1; water_source = 'well' }; collectedAt = $collectedAt }) } $enum.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    $result = @($r.Json.results)[0]
    if ($result.status -ne 'rejected' -or @($result.errors)[0].code -ne 'unknown_form_version') { return "result: $($r.Text)" }
    $subs = Invoke-Api GET "$PB/submissions" $null $leadB.accessToken
    if (@($subs.Json.items).Count -ne 1) { return "project B now has $(@($subs.Json.items).Count) submissions" }
    $true
  }

  # --- Phase 6: participants (consent first), interview guides, recorded interviews ---

  $recorderEmail = 'smoke.recorder@example.com'
  $recorderPassword = 'smoke-recorder-password-1'
  $recorder = $null
  Step 'Participants: a new field worker gets the prefix FR from the research lead, and the phone learns it' {
    $code = Invoke-Api POST "$P/join-code" $null $admin.accessToken
    $ok = Expect $code 200; if ($ok -ne $true) { return "join code: $ok" }
    $r = Invoke-Api POST '/auth/register' @{ email = $recorderEmail; password = $recorderPassword; name = 'Field Recorder' }
    $ok = Expect $r 201; if ($ok -ne $true) { return $ok }
    $script:recorder = $r.Json
    $joined = Invoke-Api POST '/projects/join' @{ code = $code.Json.joinCode } $r.Json.accessToken
    $ok = Expect $joined 200; if ($ok -ne $true) { return "joining: $ok" }
    # No prefix yet: no participants.
    $early = @{ id = [guid]::NewGuid().ToString(); projectId = $projectA; code = 'FR-001'; consentDate = '2026-11-24'; recordingConsent = $true; consentNote = 'Signed form'; createdAt = $collectedAt }
    $notYet = Invoke-Api POST '/sync/participants' @{ participants = @($early) } $r.Json.accessToken
    if (@(@($notYet.Json.results)[0].errors)[0].code -ne 'wrong_prefix') { return "without a prefix: $($notYet.Text)" }
    $set = Invoke-Api PATCH "$P/members/$($r.Json.user.id)" @{ participantPrefix = 'fr' } $admin.accessToken
    $ok = Expect $set 200; if ($ok -ne $true) { return "setting the prefix: $ok" }
    $sync = Invoke-Api GET '/sync/forms' $null $r.Json.accessToken
    $project = @($sync.Json.projects) | Where-Object { $_.id -eq $projectA }
    if ($project.participantPrefix -ne 'FR' -or $project.lastParticipantNumber -ne 0) { return "the phone was told: $($sync.Text)" }
    $true
  }
  $recorder = $script:recorder

  $participantId = [guid]::NewGuid().ToString()
  Step 'Participants: FR-001 is added with consent (sending twice is harmless); a survey is filled in for them' {
    $item = @{ id = $participantId; projectId = $projectA; code = 'FR-001'; consentDate = '2026-11-24'; recordingConsent = $true; consentNote = 'Signed form'; createdAt = $collectedAt }
    $r = Invoke-Api POST '/sync/participants' @{ participants = @($item) } $recorder.accessToken
    if (@($r.Json.results)[0].status -ne 'created') { return "participant: $($r.Text)" }
    $again = Invoke-Api POST '/sync/participants' @{ participants = @($item) } $recorder.accessToken
    if (@($again.Json.results)[0].status -ne 'duplicate') { return "sent again: $($again.Text)" }
    # Collected a day earlier: the dashboard's browser test opens the newest submission and expects the first one's answers.
    $earlier = (Get-Date).ToUniversalTime().AddDays(-1).ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    $survey = Invoke-Api POST '/sync/submissions' @{ submissions = @(@{ id = [guid]::NewGuid().ToString(); formVersionId = $versionId; participantId = $participantId; answers = @{ household_size = 5; water_source = 'piped' }; collectedAt = $earlier }) } $recorder.accessToken
    if (@($survey.Json.results)[0].status -ne 'created') { return "survey: $($survey.Text)" }
    $true
  }

  $recordingId = [guid]::NewGuid().ToString()
  $interviewId = [guid]::NewGuid().ToString()
  $audioText = 'fake-audio: smoke test answer ' + [guid]::NewGuid().ToString('N')
  Step 'Recorded interviews: a guide is published; an interview with a follow-up is sent, then its audio (checked byte for byte)' {
    $guide = Invoke-Api POST "$P/forms" @{ title = 'Smoke interview guide'; kind = 'INTERVIEW_GUIDE' } $admin.accessToken
    $ok = Expect $guide 201; if ($ok -ne $true) { return $ok }
    $script:guideFormId = $guide.Json.id
    $guideDefinition = @{ questions = @(
      @{ id = 'arrival'; type = 'long_text'; label = 'How did you come here?'; required = $false },
      @{ id = 'work'; type = 'long_text'; label = 'How do you make a living?'; required = $false },
      @{ id = 'later'; type = 'long_text'; label = 'How did things change later?'; required = $false }
    ) }
    $null = Invoke-Api PUT "$P/forms/$($guide.Json.id)/versions/1" @{ schemaJson = $guideDefinition } $admin.accessToken
    $pub = Invoke-Api POST "$P/forms/$($guide.Json.id)/versions/1/publish" $null $admin.accessToken
    $ok = Expect $pub 200; if ($ok -ne $true) { return "publish: $ok" }
    $audio = [Text.Encoding]::ASCII.GetBytes($audioText)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $hash = -join ($sha.ComputeHash($audio) | ForEach-Object { $_.ToString('x2') })
    $interview = @{
      id = $interviewId; participantId = $participantId; formVersionId = $pub.Json.id
      startedAt = '2026-11-24T09:00:00.000Z'; endedAt = '2026-11-24T09:40:00.000Z'
      entries = @(
        @{ key = 'q1'; questionId = 'arrival'; parentKey = $null; prompt = $null; notes = 'Relaxed' },
        @{ key = 'f1'; questionId = $null; parentKey = 'q1'; prompt = 'Who helped you?'; notes = 'A cousin' }
      )
      recordings = @(@{ id = $recordingId; entryKey = 'f1'; mimeType = 'audio/mp4'; durationMs = 30000; byteSize = $audio.Length; sha256 = $hash })
    }
    $sent = Invoke-Api POST '/sync/interviews' @{ interviews = @($interview) } $recorder.accessToken
    if (@($sent.Json.results)[0].status -ne 'created') { return "interview: $($sent.Text)" }
    $wrong = Invoke-RawPut "/sync/recordings/$recordingId" ([Text.Encoding]::ASCII.GetBytes('not the same bytes')) 'audio/mp4' $recorder.accessToken
    if ($wrong -ne 422) { return "wrong bytes: HTTP $wrong" }
    $other = Invoke-RawPut "/sync/recordings/$recordingId" $audio 'audio/mp4' $enum.accessToken
    if ($other -ne 404) { return "another field worker's upload: HTTP $other" }
    $put = Invoke-RawPut "/sync/recordings/$recordingId" $audio 'audio/mp4' $recorder.accessToken
    if ($put -ne 200) { return "upload: HTTP $put" }
    $true
  }

  Step "Participants: the research lead sees FR-001's survey, interview and audio; another field worker and project B can't" {
    $detail = Invoke-Api GET "$P/participants/$participantId" $null $admin.accessToken
    $ok = Expect $detail 200; if ($ok -ne $true) { return $ok }
    $d = $detail.Json
    if ($d.code -ne 'FR-001' -or @($d.surveys).Count -ne 1 -or @($d.interviews).Count -ne 1) { return "detail: $($detail.Text)" }
    $entries = @(@($d.interviews)[0].entries)
    if ($entries.Count -ne 2 -or $entries[1].question -ne 'Who helped you?' -or -not @(@($d.interviews)[0].recordings)[0].uploaded) { return "entries: $($detail.Text)" }
    # (Audio comes back as bytes, not text.)
    $play = Invoke-WebRequest -Uri "$script:baseUrl$P/recordings/$recordingId/audio" -Headers @{ Authorization = "Bearer $($admin.accessToken)" } -UseBasicParsing -TimeoutSec 60
    $played = if ($play.Content -is [byte[]]) { [Text.Encoding]::ASCII.GetString($play.Content) } else { [string]$play.Content }
    if ($play.StatusCode -ne 200 -or $played -ne $audioText) { return "playing it: HTTP $($play.StatusCode), $($played.Length) characters" }
    $own = Invoke-Api GET "$P/participants/$participantId" $null $recorder.accessToken
    if ($own.Status -ne 200) { return "its own field worker: HTTP $($own.Status)" }
    foreach ($check in @(
      @('field worker A (not theirs)', $enum.accessToken, "$P/participants/$participantId"),
      @('field worker A (not theirs)', $enum.accessToken, "$P/recordings/$recordingId/audio"),
      @('lead B', $leadB.accessToken, "$P/participants/$participantId"),
      @('lead B', $leadB.accessToken, "$PB/participants/$participantId"),
      @('lead B', $leadB.accessToken, "$PB/recordings/$recordingId/audio")
    )) {
      $r = Invoke-Api GET $check[2] $null $check[1]
      if ($r.Status -ne 404) { return "$($check[0]): GET $($check[2]) answered HTTP $($r.Status)" }
    }
    $mine = Invoke-Api GET "$P/participants" $null $enum.accessToken
    if (@($mine.Json | Where-Object { $_.code -eq 'FR-001' }).Count -ne 0) { return "field worker A's list shows FR-001" }
    $upload = Invoke-RawPut "/sync/recordings/$recordingId" ([Text.Encoding]::ASCII.GetBytes($audioText)) 'audio/mp4' $workerB.accessToken
    if ($upload -ne 404) { return "B's field worker uploading to A's recording: HTTP $upload" }
    $true
  }

  # --- Phase 11b: voiding, restoring and erasing (a throwaway survey and interview of FR-001) ---

  $extraSurveyId = [guid]::NewGuid().ToString()
  $extraSurvey = @{ id = $extraSurveyId; formVersionId = $versionId; participantId = $participantId; answers = @{ household_size = 2; water_source = 'well' }; collectedAt = (Get-Date).ToUniversalTime().AddDays(-2).ToString('yyyy-MM-ddTHH:mm:ss.fffZ') }
  Step 'Void and restore: only the research lead can, with a reason; a voided survey is hidden, then comes back' {
    $sent = Invoke-Api POST '/sync/submissions' @{ submissions = @($extraSurvey) } $recorder.accessToken
    if (@($sent.Json.results)[0].status -ne 'created') { return "survey: $($sent.Text)" }
    $path = "$P/submissions/$extraSurveyId"
    $byWorker = Invoke-Api POST "$path/void" @{ reason = 'Mine' } $recorder.accessToken
    if ($byWorker.Status -ne 403) { return "a field worker voiding: HTTP $($byWorker.Status)" }
    $byOther = Invoke-Api POST "$path/void" @{ reason = 'Not mine' } $leadB.accessToken
    if ($byOther.Status -ne 404) { return "lead B voiding: HTTP $($byOther.Status)" }
    $noReason = Invoke-Api POST "$path/void" @{ reason = '  ' } $admin.accessToken
    if ($noReason.Status -ne 400) { return "no reason: HTTP $($noReason.Status)" }
    $void = Invoke-Api POST "$path/void" @{ reason = 'Smoke test: a duplicate' } $admin.accessToken
    $ok = Expect $void 200; if ($ok -ne $true) { return "voiding: $ok" }
    $detail = Invoke-Api GET "$P/participants/$participantId" $null $admin.accessToken
    if (@($detail.Json.surveys).Count -ne 1 -or @($detail.Json.voided).Count -ne 1 -or @($detail.Json.voided)[0].reason -ne 'Smoke test: a duplicate') { return "the participant page: $($detail.Text)" }
    $list = Invoke-Api GET "$P/submissions" $null $admin.accessToken
    if (@($list.Json.items | Where-Object { $_.id -eq $extraSurveyId }).Count -ne 0) { return 'the voided survey is still listed' }
    $csv = Invoke-Api GET "$P/submissions/export.csv?formId=$formId" $null $admin.accessToken
    if ($csv.Text -match $extraSurveyId) { return 'the voided survey is in the CSV export' }
    $one = Invoke-Api GET $path $null $admin.accessToken
    if ($one.Status -ne 404) { return "opening the voided survey: HTTP $($one.Status)" }
    $removed = Invoke-Api GET '/sync/removed' $null $recorder.accessToken
    if (@($removed.Json.voided) -notcontains $extraSurveyId) { return "the phone is not told: $($removed.Text)" }
    $restore = Invoke-Api POST "$path/restore" $null $admin.accessToken
    $ok = Expect $restore 200; if ($ok -ne $true) { return "restoring: $ok" }
    $back = Invoke-Api GET "$P/participants/$participantId" $null $admin.accessToken
    if (@($back.Json.surveys).Count -ne 2 -or @($back.Json.voided).Count -ne 0) { return "after restoring: $($back.Text)" }
    $true
  }

  Step 'Erase permanently: needs the participant code and the password; the audio file goes; a phone sending it again is told to drop it' {
    # An interview with audio, to erase with the survey above.
    $sync = Invoke-Api GET '/sync/forms' $null $recorder.accessToken
    $guideVersion = @($sync.Json.versions | Where-Object { $_.formId -eq $script:guideFormId })[0]
    if (-not $guideVersion) { return "no guide version: $($sync.Text)" }
    $audio = [Text.Encoding]::ASCII.GetBytes('fake-audio: to be erased ' + [guid]::NewGuid().ToString('N'))
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $hash = -join ($sha.ComputeHash($audio) | ForEach-Object { $_.ToString('x2') })
    $doomedId = [guid]::NewGuid().ToString(); $doomedRecording = [guid]::NewGuid().ToString()
    $doomed = @{
      id = $doomedId; participantId = $participantId; formVersionId = $guideVersion.id
      startedAt = '2026-11-25T09:00:00.000Z'; endedAt = '2026-11-25T09:10:00.000Z'
      entries = @(@{ key = 'q1'; questionId = 'arrival'; parentKey = $null; prompt = $null; notes = 'Erase me'; startMs = 0 })
      recordings = @(@{ id = $doomedRecording; entryKey = 'q1'; startMs = 0; mimeType = 'audio/mp4'; durationMs = 1000; byteSize = $audio.Length; sha256 = $hash })
    }
    $sent = Invoke-Api POST '/sync/interviews' @{ interviews = @($doomed) } $recorder.accessToken
    if (@($sent.Json.results)[0].status -ne 'created') { return "interview: $($sent.Text)" }
    $put = Invoke-RawPut "/sync/recordings/$doomedRecording" $audio 'audio/mp4' $recorder.accessToken
    if ($put -ne 200) { return "upload: HTTP $put" }
    $file = Join-Path (Join-Path $logDir 'recordings') $doomedRecording
    if (-not (Test-Path $file)) { return "the audio file is not where expected: $file" }

    $path = "$P/interviews/$doomedId"
    $byWorker = Invoke-Api POST "$path/erase" @{ confirmCode = 'FR-001'; password = $recorderPassword } $recorder.accessToken
    if ($byWorker.Status -ne 403) { return "a field worker erasing: HTTP $($byWorker.Status)" }
    $wrongCode = Invoke-Api POST "$path/erase" @{ confirmCode = 'FR-002'; password = $adminPassword } $admin.accessToken
    if ($wrongCode.Status -ne 400) { return "wrong code: HTTP $($wrongCode.Status)" }
    $wrongPassword = Invoke-Api POST "$path/erase" @{ confirmCode = 'FR-001'; password = 'not-the-password' } $admin.accessToken
    if ($wrongPassword.Status -ne 400) { return "wrong password: HTTP $($wrongPassword.Status)" }
    $erase = Invoke-Api POST "$path/erase" @{ confirmCode = 'fr-001'; password = $adminPassword } $admin.accessToken
    $ok = Expect $erase 200; if ($ok -ne $true) { return "erasing the interview: $ok" }
    $eraseSurvey = Invoke-Api POST "$P/submissions/$extraSurveyId/erase" @{ confirmCode = 'FR-001'; password = $adminPassword } $admin.accessToken
    $ok = Expect $eraseSurvey 200; if ($ok -ne $true) { return "erasing the survey: $ok" }
    if (Test-Path $file) { return 'the audio file is still on disk' }
    $again = Invoke-Api POST "$path/erase" @{ confirmCode = 'FR-001'; password = $adminPassword } $admin.accessToken
    if ($again.Status -ne 404) { return "erasing twice: HTTP $($again.Status)" }

    # The rest of FR-001 is untouched.
    $detail = Invoke-Api GET "$P/participants/$participantId" $null $admin.accessToken
    if (@($detail.Json.surveys).Count -ne 1 -or @($detail.Json.interviews).Count -ne 1 -or @($detail.Json.interviews)[0].id -ne $interviewId) { return "FR-001 now: $($detail.Text)" }
    # A phone that still holds them: told to drop them, and they are not stored again.
    $removed = Invoke-Api GET '/sync/removed' $null $recorder.accessToken
    if (@($removed.Json.erased) -notcontains $doomedId -or @($removed.Json.erased) -notcontains $extraSurveyId) { return "the phone is not told: $($removed.Text)" }
    $resent = Invoke-Api POST '/sync/submissions' @{ submissions = @($extraSurvey) } $recorder.accessToken
    if (@(@($resent.Json.results)[0].errors)[0].code -ne 'erased') { return "the survey sent again: $($resent.Text)" }
    $resentInterview = Invoke-Api POST '/sync/interviews' @{ interviews = @($doomed) } $recorder.accessToken
    if (@(@($resentInterview.Json.results)[0].errors)[0].code -ne 'erased') { return "the interview sent again: $($resentInterview.Text)" }
    $true
  }

  # --- The web dashboard (signs in the way a browser does) ------------------

  Step 'Web: a signed-out visitor is sent to the login page' {
    $r = Invoke-Web GET '/'
    if ($r.Status -lt 300 -or $r.Status -ge 400 -or $r.Location -notmatch '/login') { return "expected a redirect to /login, got HTTP $($r.Status) to '$($r.Location)'" }
    # The browser must stay on the address it used (a cookie for 127.0.0.1 is not sent to localhost).
    if ($r.Location -match '^https?://' -and -not $r.Location.StartsWith($script:webUrl)) { return "the redirect changes the host: '$($r.Location)'" }
    $login = Invoke-Web GET '/login'
    if ($login.Status -ne 200 -or $login.Text -notmatch 'Sign in') { return "the login page answered HTTP $($login.Status)" }
    $true
  }

  Step 'Web: a login form sent from another site is refused (CSRF check)' {
    $r = Invoke-Web POST '/auth/login' @{ email = $adminEmail; password = $adminPassword } -Origin 'https://evil.example'
    if ($r.Status -ne 403) { return "expected HTTP 403, got $($r.Status)" }
    if ($r.SetCookie -match 'fn_session=[^;]') { return 'a session cookie was set anyway' }
    $true
  }

  Step 'Web: a wrong password is turned away' {
    $wrong = Invoke-Web POST '/auth/login' @{ email = $adminEmail; password = 'not-the-password' }
    if ($wrong.Status -ne 303 -or $wrong.Location -notmatch '/login\?error=invalid') { return "wrong password: HTTP $($wrong.Status) to '$($wrong.Location)'" }
    $true
  }

  $webCookie = $null
  Step 'Web: the research lead signs in (an httpOnly session cookie; no tokens in the browser)' {
    $r = Invoke-Web POST '/auth/login' @{ email = $adminEmail; password = $adminPassword; next = '/' }
    if ($r.Status -ne 303 -or $r.Location -ne '/') { return "expected 303 to /, got HTTP $($r.Status) to '$($r.Location)'" }
    if ($r.SetCookie -notmatch 'fn_session=([A-Za-z0-9_-]+)') { return 'no session cookie' }
    $value = $Matches[1]
    if ($r.SetCookie -notmatch '(?i)HttpOnly' -or $r.SetCookie -notmatch '(?i)SameSite=lax') { return "cookie flags missing: $($r.SetCookie)" }
    if ($value -match '^eyJ') { return 'the cookie holds a token (JWT) instead of a random session id' }
    $script:webCookie = "fn_session=$value"
    $true
  }
  $webCookie = $script:webCookie

  Step 'Web: the dashboard shows their projects, and the forms of project A' {
    if (-not $webCookie) { return 'no signed-in session (the sign-in step failed)' }
    $r = Invoke-Web GET '/' -Cookie $webCookie
    if ($r.Status -ne 200) { return "HTTP $($r.Status) to '$($r.Location)'" }
    if ($r.Text -notmatch 'Welcome, Smoke Admin' -or $r.Text -notmatch 'Smoke project A') { return 'the page lacks the name or project A' }
    if ($r.Text -match 'Smoke project B') { return 'project B (which they left) is shown' }
    $forms = Invoke-Web GET "/projects/$projectA/forms" -Cookie $webCookie
    if ($forms.Status -ne 200 -or $forms.Text -notmatch 'Smoke household survey') { return "project A's forms page: HTTP $($forms.Status)" }
    $other = Invoke-Web GET "/projects/$projectB/forms" -Cookie $webCookie
    if ($other.Status -ne 404 -or $other.Text -match 'B confidential') { return "project B's forms page answered HTTP $($other.Status)" }
    if ($r.Text -match 'eyJ[A-Za-z0-9_-]{10,}\.') { return 'an access token appears in the page' }
    $true
  }

  Step 'Web: the participants pages show FR-001 and its interview; the recording plays, and downloads under its name (alone or in a zip)' {
    if (-not $webCookie) { return 'no signed-in session (the sign-in step failed)' }
    $list = Invoke-Web GET "/projects/$projectA/participants" -Cookie $webCookie
    if ($list.Status -ne 200 -or $list.Text -notmatch 'FR-001') { return "the participants page: HTTP $($list.Status)" }
    $page = Invoke-Web GET "/projects/$projectA/participants/$participantId" -Cookie $webCookie
    if ($page.Status -ne 200 -or $page.Text -notmatch 'Who helped you\?' -or $page.Text -notmatch 'A cousin') { return "the participant's page: HTTP $($page.Status)" }
    $fileName = 'FR-001_2026-11-24_interview-1.m4a'
    if ($page.Text -notmatch [regex]::Escape($fileName) -or $page.Text -notmatch 'Download the recording') { return "the page lacks the download link ($fileName)" }
    $audio = Invoke-Web GET "/projects/$projectA/recordings/$recordingId/audio" -Cookie $webCookie
    if ($audio.Status -ne 200 -or $audio.Text -ne $audioText) { return "the recording: HTTP $($audio.Status)" }
    $download = Invoke-Web GET "/projects/$projectA/recordings/$recordingId/audio?download=$fileName" -Cookie $webCookie
    if ($download.Status -ne 200 -or $download.Disposition -notmatch [regex]::Escape($fileName)) { return "downloading it: HTTP $($download.Status), '$($download.Disposition)'" }
    $zip = Invoke-Web GET "/projects/$projectA/interviews/$interviewId/recordings.zip" -Cookie $webCookie
    if ($zip.Status -ne 200 -or -not $zip.Text.StartsWith('PK') -or $zip.Text -notmatch [regex]::Escape($fileName) -or $zip.Text -notmatch [regex]::Escape($audioText)) { return "the zip: HTTP $($zip.Status)" }
    if ($zip.Disposition -notmatch 'FR-001_2026-11-24_interview-1_recordings\.zip') { return "the zip's name: '$($zip.Disposition)'" }
    $other = Invoke-Web GET "/projects/$projectB/participants/$participantId" -Cookie $webCookie
    if ($other.Status -ne 404) { return "through project B's address: HTTP $($other.Status)" }
    $true
  }

  if (-not $SkipBrowser) {
    Step 'Web: in a real browser (Playwright + Edge): forms, data, users, preferences, the AI switches, undoing and locking an email change, voiding and restoring' {
      # Two accounts that changed their address (one just now; the other 25 hours ago,
      # so it can be locked), straight into the throwaway database (email is off, so no real change can be made). Same password as the admin.
      $undoToken = 'U' * 43
      $sha = [System.Security.Cryptography.SHA256]::Create()
      $undoHash = -join ($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($undoToken)) | ForEach-Object { $_.ToString('x2') })
      $sql = @"
WITH people AS (
  INSERT INTO "User" ("id", "email", "passwordHash", "name")
  SELECT gen_random_uuid(), who || '.new@example.com', u."passwordHash", 'Smoke ' || who
  FROM "User" u, unnest(ARRAY['undo', 'lock']) AS who WHERE u."email" = '$adminEmail'
  RETURNING "id", "email"
)
INSERT INTO "EmailChange" ("id", "userId", "oldEmail", "newEmail", "sessionId", "expiresAt", "usedAt", "undoExpiresAt", "undoEmailSentAt", "undoTokenHash")
SELECT gen_random_uuid(), "id", replace("email", '.new@', '.old@'), "email", gen_random_uuid(), made, made, made + interval '3 days', made,
  CASE WHEN "email" LIKE 'undo%' THEN '$undoHash' END
FROM people, LATERAL (SELECT CASE WHEN "email" LIKE 'lock%' THEN now() - interval '25 hours' ELSE now() END AS made) AS changed;
"@
      $planted = $sql | docker exec -i $container psql -U smoke -d fieldnotes_smoke -v ON_ERROR_STOP=1 -q 2>&1
      if ($LASTEXITCODE -ne 0) { return "could not prepare the email changes: $planted" }
      Set-TempEnv 'E2E_UNDO_TOKEN' $undoToken
      Set-TempEnv 'E2E_BASE_URL' $script:webUrl
      Set-TempEnv 'E2E_ADMIN_EMAIL' $adminEmail
      Set-TempEnv 'E2E_ADMIN_PASSWORD' $adminPassword
      Set-TempEnv 'E2E_DATA_FORM_TITLE' 'Smoke household survey'
      Set-TempEnv 'E2E_DATA_SUBMISSION_ID' $submissionId
      Set-TempEnv 'E2E_PROJECT_NAME' 'Smoke project A'
      Set-TempEnv 'E2E_TRANSCRIPT_PAGE' "/projects/$projectA/participants/$participantId"
      Set-TempEnv 'E2E_TRANSCRIPT_FILE_NAME' 'FR-001_2026-11-24_interview-1_transcript.txt'
      $browserLog = Join-Path $logDir 'browser.log'
      cmd /c "pnpm --filter @fieldnotes/web exec playwright test --grep-invert `"(an interview has one player|in several files plays as one)`" --output `"$logDir\playwright`" > `"$browserLog`" 2>&1"
      if ($LASTEXITCODE -ne 0) {
        $tail = (Get-Content $browserLog -Tail 15) -join ' | '
        return "the browser test failed (see $browserLog): $tail"
      }
      # A skipped test also exits 0: make sure all really ran.
      if (-not (Select-String -Path $browserLog -Pattern '\b12 passed\b' -Quiet) -or (Select-String -Path $browserLog -Pattern '\bskipped\b' -Quiet)) {
        return "the browser tests did not all run (see $browserLog)"
      }
      $true
    }
  }

  if (-not $SkipBrowser) {
    Step 'Mobile app (web build, in a real browser): sign in, create an account, interviews offline, participants with consent, a recorded interview, preferences' {
      # The dashboard's browser test turns sign-up off at its end: on again, with a fresh code.
      $code = Invoke-Api POST "$P/join-code" $null $admin.accessToken
      $ok = Expect $code 200; if ($ok -ne $true) { return "could not turn on joining: $ok" }
      Set-TempEnv 'E2E_MOBILE_URL' "http://127.0.0.1:$mobilePort"
      Set-TempEnv 'E2E_API_URL' "http://127.0.0.1:$apiPort"
      Set-TempEnv 'E2E_ENUM_EMAIL' $enumEmail
      Set-TempEnv 'E2E_ENUM_PASSWORD' $enumPassword
      Set-TempEnv 'E2E_JOIN_CODE' $code.Json.joinCode
      Set-TempEnv 'E2E_PROJECT_NAME' 'Smoke project A'
      Set-TempEnv 'E2E_JOINER_NAME' 'Phone Tester'
      Set-TempEnv 'E2E_RECORDER_EMAIL' $recorderEmail
      Set-TempEnv 'E2E_RECORDER_PASSWORD' $recorderPassword
      $mobileTestLog = Join-Path $logDir 'mobile-browser.log'
      cmd /c "pnpm --filter @fieldnotes/mobile exec playwright test --output `"$logDir\playwright-mobile`" > `"$mobileTestLog`" 2>&1"
      if ($LASTEXITCODE -ne 0) {
        $tail = (Get-Content $mobileTestLog -Tail 15) -join ' | '
        return "the mobile browser test failed (see $mobileTestLog): $tail"
      }
      if (-not (Select-String -Path $mobileTestLog -Pattern '\b8 passed\b' -Quiet) -or (Select-String -Path $mobileTestLog -Pattern '\bskipped\b' -Quiet)) {
        return "the mobile browser tests did not all run (see $mobileTestLog)"
      }
      $true
    }

    Step "The app's interviews reached the server (as the admin sees them)" {
      $r = Invoke-Api GET "$P/submissions?formId=$formId" $null $admin.accessToken
      $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
      $fromPhone = @(@($r.Json.items) | Where-Object { $_.enumeratorName -eq 'Phone Tester' })
      if ($fromPhone.Count -ne 2) { return "expected 2 interviews from the app, found $($fromPhone.Count)" }
      $script:stepNote = 'household sizes: ' + ((@($fromPhone) | ForEach-Object { $_.answers.household_size } | Sort-Object) -join ', ')
      $true
    }

    Step "The app's participant FR-002 reached the server with consent, a survey and a recorded interview (audio uploaded)" {
      $list = Invoke-Api GET "$P/participants" $null $admin.accessToken
      $ok = Expect $list 200; if ($ok -ne $true) { return $ok }
      # ($fr, not $p: PowerShell names ignore case, and $P is the project's address.)
      $fr = @($list.Json) | Where-Object { $_.code -eq 'FR-002' }
      if (-not $fr) { return "no FR-002 in: $($list.Text)" }
      if (-not $fr.recordingConsent -or $fr.consentNote -ne 'Signed form') { return "consent: $($list.Text)" }
      $d = (Invoke-Api GET "$P/participants/$($fr.id)" $null $admin.accessToken).Json
      if (@($d.surveys).Count -ne 1 -or @($d.interviews).Count -ne 1) { return "surveys $(@($d.surveys).Count), interviews $(@($d.interviews).Count)" }
      $shown = @($d.interviews)[0]
      $entries = @($shown.entries)
      # Both guide questions and the follow-up are present; the third, unasked question is left out.
      if ($entries.Count -ne 3 -or $entries[2].question -ne 'Who helped you find the work?' -or $entries[2].notes -ne 'Mentioned an uncle') { return "entries: $(ConvertTo-Json $entries -Depth 6 -Compress)" }
      if (@($shown.recordings).Count -ne 1) { return "expected one audio file for the interview: $(ConvertTo-Json $shown -Depth 6 -Compress)" }
      if ($entries[0].startMs -ne 0 -or $null -eq $entries[1].startMs -or $null -eq $entries[2].startMs) { return "the times of the questions are missing: $(ConvertTo-Json $entries -Depth 6 -Compress)" }
      $recording = @($shown.recordings)[0]
      if (-not $recording -or -not $recording.uploaded) { return "the recording was not uploaded: $(ConvertTo-Json $shown -Depth 6 -Compress)" }
      # Edge's fake microphone produces WebM; real phone recordings use M4A.
      $extension = if ($recording.mimeType -eq 'audio/webm') { 'webm' } else { 'm4a' }
      if ($recording.fileName -notmatch "^FR-002_\d{4}-\d{2}-\d{2}_interview-1\.$extension`$") { return "unexpected recording name: $($recording.fileName)" }
      $play = Invoke-Api GET "$P/recordings/$($recording.id)/audio" $null $admin.accessToken
      if ($play.Status -ne 200) { return "playing it: HTTP $($play.Status)" }
      $script:stepNote = "recording: $($recording.mimeType), $($recording.byteSize) bytes, $([math]::Round($recording.durationMs / 1000, 1)) s"
      $true
    }

    Step 'Web: one player per interview, the questions beside it; older interviews in several files play as one' {
      $list = Invoke-Api GET "$P/participants" $null $admin.accessToken
      $fr = @($list.Json) | Where-Object { $_.code -eq 'FR-002' }
      if (-not $fr) { return 'FR-002 is missing' }
      # An interview as older versions of the app sent it: a file per take, no times. The last file is not sent.
      $old = @{ id = [guid]::NewGuid().ToString(); projectId = $projectA; code = 'FR-003'; consentDate = '2026-11-25'; recordingConsent = $true; consentNote = $null; createdAt = $collectedAt }
      $r = Invoke-Api POST '/sync/participants' @{ participants = @($old) } $recorder.accessToken
      if (@($r.Json.results)[0].status -ne 'created') { return "FR-003: $($r.Text)" }
      $guide = Invoke-Api GET "$P/forms/$($script:guideFormId)" $null $admin.accessToken
      $bytes = [Text.Encoding]::ASCII.GetBytes('fake-audio: an older take')
      $sha = [System.Security.Cryptography.SHA256]::Create()
      $hash = -join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
      $takes = @('q1', 'q1', 'q2', 'f1') | ForEach-Object { $n = 0 } { $n++; @{ id = "0000000$n" + [guid]::NewGuid().ToString().Substring(8); entryKey = $_; mimeType = 'audio/mp4'; durationMs = 3000; byteSize = $bytes.Length; sha256 = $hash } }
      $interview = @{
        id = [guid]::NewGuid().ToString(); participantId = $old.id; formVersionId = @($guide.Json.versions)[0].id
        startedAt = '2026-11-25T09:00:00.000Z'; endedAt = '2026-11-25T09:40:00.000Z'
        entries = @(
          @{ key = 'q1'; questionId = 'arrival'; parentKey = $null; prompt = $null; notes = '' },
          @{ key = 'q2'; questionId = 'work'; parentKey = $null; prompt = $null; notes = '' },
          @{ key = 'f1'; questionId = $null; parentKey = 'q2'; prompt = 'Since when?'; notes = '' }
        )
        recordings = @($takes)
      }
      $sent = Invoke-Api POST '/sync/interviews' @{ interviews = @($interview) } $recorder.accessToken
      if (@($sent.Json.results)[0].status -ne 'created') { return "the older interview: $($sent.Text)" }
      foreach ($take in @($takes)[0..2]) {
        $put = Invoke-RawPut "/sync/recordings/$($take.id)" $bytes 'audio/mp4' $recorder.accessToken
        if ($put -ne 200) { return "upload: HTTP $put" }
      }
      Set-TempEnv 'E2E_BASE_URL' $script:webUrl
      Set-TempEnv 'E2E_RECORDING_PAGE' "/projects/$projectA/participants/$($fr.id)"
      Set-TempEnv 'E2E_PARTS_PAGE' "/projects/$projectA/participants/$($old.id)"
      $log = Join-Path $logDir 'interview-player-browser.log'
      cmd /c "pnpm --filter @fieldnotes/web exec playwright test e2e/interview-player.spec.ts --output `"$logDir\playwright-player`" > `"$log`" 2>&1"
      if ($LASTEXITCODE -ne 0) {
        $tail = (Get-Content $log -Tail 15) -join ' | '
        return "the interview player's browser test failed (see $log): $tail"
      }
      if (-not (Select-String -Path $log -Pattern '\b2 passed\b' -Quiet) -or (Select-String -Path $log -Pattern '\bskipped\b' -Quiet)) { return "the interview player's browser tests did not run (see $log)" }
      $true
    }
  }

  Step "Transcripts: the field worker corrects FR-001's; an edit from an older version is refused; it downloads by name" {
    $detail = Invoke-Api GET "$P/participants/$participantId" $null $admin.accessToken
    $ok = Expect $detail 200; if ($ok -ne $true) { return $ok }
    $current = @($detail.Json.interviews)[0].transcript
    # The dashboard's browser test saved one (unless browsers were skipped).
    if (-not $SkipBrowser -and ($null -eq $current -or $current.text -notmatch 'with my cousin')) { return "the transcript saved in the browser is missing: $($detail.Text)" }
    $base = if ($current) { $current.updatedAt } else { $null }
    $path = "$P/interviews/$interviewId/transcript"
    $saved = Invoke-Api PUT $path @{ text = 'Participant: I came by road. (checked by the field worker)'; baseUpdatedAt = $base } $recorder.accessToken
    $ok = Expect $saved 200; if ($ok -ne $true) { return "the field worker's correction: $ok" }
    $stale = Invoke-Api PUT $path @{ text = 'Written over'; baseUpdatedAt = $base } $admin.accessToken
    if ($stale.Status -ne 409 -or $stale.Text -notmatch 'Field Recorder saved this transcript') { return "an edit from the older version: HTTP $($stale.Status) $($stale.Text)" }
    $other = Invoke-Api PUT $path @{ text = 'Not mine'; baseUpdatedAt = $saved.Json.transcript.updatedAt } $enum.accessToken
    if ($other.Status -ne 404) { return "another field worker editing it: HTTP $($other.Status)" }
    $fromB = Invoke-Api GET "$path.txt" $null $leadB.accessToken
    if ($fromB.Status -ne 404) { return "lead B downloading it: HTTP $($fromB.Status)" }
    $file = Invoke-Api GET "$path.txt" $null $admin.accessToken
    if ($file.Status -ne 200 -or $file.Text -notmatch 'checked by the field worker') { return "the download: HTTP $($file.Status)" }
    $true
  }

  # Phase 7b: themes. Only previews: starting an analysis would be a real, paid AI request.
  Step 'AI themes: previews of an interview question and of the whole project (transcript and notes, names removed); nothing is sent' {
    $guideFormId = $script:guideFormId
    $before = (Invoke-Api GET "$P/analyses?limit=100" $null $admin.accessToken).Json
    $question = Invoke-Api GET "$P/forms/$guideFormId/questions/arrival/theme-preview" $null $admin.accessToken
    $ok = Expect $question 200; if ($ok -ne $true) { return "interview question: $ok" }
    $fr = @($question.Json.samples) | Where-Object { $_.participantCode -eq 'FR-001' }
    if (-not $fr -or $fr.redacted -notmatch 'checked by the field worker' -or $fr.redacted -notmatch "Interviewer's notes on this question: Relaxed") { return "FR-001 in the preview: $($question.Text)" }
    $project = Invoke-Api GET "$P/theme-preview" $null $admin.accessToken
    $ok = Expect $project 200; if ($ok -ne $true) { return "whole project: $ok" }
    if ($project.Json.documentsAvailable -lt 2) { return "the whole project has only $($project.Json.documentsAvailable) items" }
    $workerTry = Invoke-Api GET "$P/theme-preview" $null $recorder.accessToken
    if ($workerTry.Status -ne 403) { return "a field worker previewing: HTTP $($workerTry.Status)" }
    $fromB = Invoke-Api GET "$P/theme-preview" $null $leadB.accessToken
    if ($fromB.Status -ne 404) { return "lead B previewing project A: HTTP $($fromB.Status)" }
    $after = (Invoke-Api GET "$P/analyses?limit=100" $null $admin.accessToken).Json
    if (@($after).Count -ne @($before).Count) { return 'a preview started an analysis' }
    $script:stepNote = "interview question: $($question.Json.documentsAvailable) interview(s); whole project: $($project.Json.documentsAvailable) item(s), $($project.Json.characters) characters"
    $true
  }

  # Phase 10: both switches, enforced by the API. No analysis is started: every
  # attempt below is refused, and the key in use is a made-up one.
  Step 'AI switches: off by default, and a new analysis is refused until the platform owner AND a research lead turn them on' {
    $count = { @((Invoke-Api GET "$P/analyses?limit=100" $null $admin.accessToken).Json).Count }
    $before = & $count
    $platform = Invoke-Api GET '/admin/ai' $null $admin.accessToken
    $ok = Expect $platform 200; if ($ok -ne $true) { return $ok }
    if ($platform.Json.enabled -ne $false -or $platform.Json.keyConfigured -ne $true) { return "at the start: $($platform.Text)" }
    if ($platform.Text -match [regex]::Escape($fakeAiKey)) { return 'the AI key is in the answer' }
    $analyse = { Invoke-Api POST "$P/forms/$formId/analyses" @{ questionId = 'notes' } $admin.accessToken }
    $refused = & $analyse
    if ($refused.Status -ne 403 -or $refused.Text -notmatch 'turned off on this server') { return "with everything off: $($refused.Status) $($refused.Text)" }
    # Only the platform owner has the server's switch; only this project's leads have the project's.
    $notOwner = Invoke-Api PATCH '/admin/ai' @{ enabled = $true } $leadB.accessToken
    if ($notOwner.Status -ne 403) { return "lead B turning on the server's switch: HTTP $($notOwner.Status)" }
    $confirm = @{ enabled = $true; provider = 'openai'; confirmed = $true }
    $tooEarly = Invoke-Api PUT "$P/ai" $confirm $admin.accessToken
    if ($tooEarly.Status -ne 409) { return "the project's switch before the server's: HTTP $($tooEarly.Status)" }
    $on = Invoke-Api PATCH '/admin/ai' @{ enabled = $true } $admin.accessToken
    $ok = Expect $on 200; if ($ok -ne $true) { return "the server's switch: $ok" }
    $refused = & $analyse
    if ($refused.Status -ne 403 -or $refused.Text -notmatch 'off for this project') { return "with only the server's switch on: $($refused.Status) $($refused.Text)" }
    $byWorker = Invoke-Api PUT "$P/ai" $confirm $recorder.accessToken
    if ($byWorker.Status -ne 403) { return "a field worker turning it on: HTTP $($byWorker.Status)" }
    $byLeadB = Invoke-Api PUT "$P/ai" $confirm $leadB.accessToken
    if ($byLeadB.Status -ne 404) { return "lead B turning it on for project A: HTTP $($byLeadB.Status)" }
    $noTick = Invoke-Api PUT "$P/ai" @{ enabled = $true; provider = 'openai' } $admin.accessToken
    if ($noTick.Status -ne 400) { return "without the confirmation: HTTP $($noTick.Status)" }
    $on = Invoke-Api PUT "$P/ai" $confirm $admin.accessToken
    $ok = Expect $on 200; if ($ok -ne $true) { return "the project's switch: $ok" }
    if ($null -ne $on.Json.block) { return "still blocked: $($on.Text)" }
    # The record: who, when, which service, and the words; a field worker sees it too.
    $seen = Invoke-Api GET "$P/ai" $null $recorder.accessToken
    $ok = Expect $seen 200; if ($ok -ne $true) { return "the record for a field worker: $ok" }
    $newest = @($seen.Json.record)[0]
    if ($newest.by.name -ne 'Smoke Admin' -or $newest.providerName -ne 'OpenAI' -or $newest.statement -notmatch 'My consent forms and ethics approval allow this') { return "the record: $($seen.Text)" }
    # The server's switch alone stops every project again.
    $off = Invoke-Api PATCH '/admin/ai' @{ enabled = $false } $admin.accessToken
    $ok = Expect $off 200; if ($ok -ne $true) { return "turning the server's switch off: $ok" }
    $refused = & $analyse
    if ($refused.Status -ne 403) { return "after turning it off: HTTP $($refused.Status)" }
    $projectOff = Invoke-Api PUT "$P/ai" @{ enabled = $false } $admin.accessToken
    $ok = Expect $projectOff 200; if ($ok -ne $true) { return "turning the project's switch off: $ok" }
    if ((& $count) -ne $before) { return 'an analysis was started' }
    $script:stepNote = "$(@($projectOff.Json.record).Count) entries in the project's record"
    $true
  }

  Step 'Web: the Accounts page shows the email and AI panels, never a key; Settings shows the record' {
    if (-not $webCookie) { return 'no signed-in session (the sign-in step failed)' }
    $users = Invoke-Web GET '/users' -Cookie $webCookie
    if ($users.Status -ne 200 -or $users.Text -notmatch 'data-testid="email-panel"' -or $users.Text -notmatch 'data-testid="ai-panel"' -or $users.Text -notmatch 'smoke-model') { return "the Accounts page: HTTP $($users.Status)" }
    $settings = Invoke-Web GET "/projects/$projectA/settings" -Cookie $webCookie
    if ($settings.Status -ne 200 -or $settings.Text -notmatch 'data-testid="ai-record"') { return "the Settings page: HTTP $($settings.Status)" }
    $ai = Invoke-Web GET "/projects/$projectA/ai" -Cookie $webCookie
    if ($ai.Status -ne 200) { return "the AI use page: HTTP $($ai.Status)" }
    foreach ($page in @($users, $settings, $ai)) { if ($page.Text -match [regex]::Escape($fakeAiKey)) { return 'the AI key is in a page' } }
    $logs = @(Get-ChildItem $logDir -Filter '*.log' | Select-String -SimpleMatch $fakeAiKey -List)
    if ($logs.Count -gt 0) { return "the AI key is in a log: $($logs[0].Path)" }
    $true
  }

  Step 'Web: the AI themes page lists the interview questions, and a preview shows FR-001 before anything is sent' {
    if (-not $webCookie) { return 'no signed-in session (the sign-in step failed)' }
    $page = Invoke-Web GET "/projects/$projectA/themes" -Cookie $webCookie
    if ($page.Status -ne 200 -or $page.Text -notmatch 'Smoke interview guide' -or $page.Text -notmatch 'How did you come here\?' -or $page.Text -notmatch 'Across everything') { return "the themes page: HTTP $($page.Status)" }
    $preview = Invoke-Web GET "/projects/$projectA/themes/preview?form=$($script:guideFormId)&question=arrival" -Cookie $webCookie
    if ($preview.Status -ne 200 -or $preview.Text -notmatch 'FR-001' -or $preview.Text -notmatch 'Run the analysis') { return "the interview question preview: HTTP $($preview.Status)" }
    $all = Invoke-Web GET "/projects/$projectA/themes/preview" -Cookie $webCookie
    if ($all.Status -ne 200 -or $all.Text -notmatch 'everything in the project') { return "the whole-project preview: HTTP $($all.Status)" }
    $true
  }

  Step 'Web: signing out ends the session (the old cookie no longer works)' {
    if (-not $webCookie) { return 'no signed-in session to sign out of (the sign-in step failed)' }
    $r = Invoke-Web POST '/auth/logout' -Cookie $webCookie
    if ($r.Status -ne 303 -or $r.Location -notmatch '/login\?error=signed_out') { return "HTTP $($r.Status) to '$($r.Location)'" }
    if ($r.SetCookie -notmatch '(?i)fn_session=;.*Max-Age=0') { return "the cookie was not cleared: $($r.SetCookie)" }
    $again = Invoke-Web GET '/' -Cookie $webCookie
    if ($again.Status -lt 300 -or $again.Status -ge 400 -or $again.Location -notmatch '/login') { return "the old cookie still works (HTTP $($again.Status))" }
    $true
  }

  Step "Refresh the field worker's token (rotation)" {
    $r = Invoke-Api POST '/auth/refresh' @{ refreshToken = $enum.refreshToken }
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if ($r.Json.refreshToken -eq $enum.refreshToken) { return 'the refresh token was not rotated' }
    $script:enum = $r.Json
    $true
  }
  $enum = $script:enum

  # --- Phase 9: reset link from a research lead, then the person changes their own password ---

  $recorderNewPassword = 'smoke-recorder-reset-2'
  $recorderOwnPassword = 'smoke-recorder-chosen-3'
  Step "Reset link: project A's research lead makes a one-time link for field worker FR; it works once and ends their sign-ins" {
    $link = Invoke-Api POST "$P/members/$($recorder.user.id)/reset-link" $null $admin.accessToken
    $ok = Expect $link 201; if ($ok -ne $true) { return $ok }
    $token = $link.Json.token
    if ($token -notmatch '^[A-Za-z0-9_-]{43}$') { return "unexpected token shape: $($link.Text)" }
    # A field worker can't make links.
    $notAllowed = Invoke-Api POST "$P/members/$($admin.user.id)/reset-link" $null $recorder.accessToken
    if ($notAllowed.Status -ne 403) { return "a field worker making a link got HTTP $($notAllowed.Status)" }
    $check = Invoke-Api POST '/auth/reset-password/check' @{ token = $token }
    if ($check.Status -ne 200 -or $check.Json.valid -ne $true -or $check.Json.email -ne $recorderEmail) { return "check: $($check.Text)" }
    $use = Invoke-Api POST '/auth/reset-password' @{ token = $token; password = $recorderNewPassword }
    $ok = Expect $use 204; if ($ok -ne $true) { return "using it: $ok" }
    $again = Invoke-Api POST '/auth/reset-password' @{ token = $token; password = 'smoke-another-password-9' }
    if ($again.Status -lt 400) { return "the link worked twice (HTTP $($again.Status))" }
    $oldRefresh = Invoke-Api POST '/auth/refresh' @{ refreshToken = $recorder.refreshToken }
    if ($oldRefresh.Status -ne 401) { return "the old sign-in still works (HTTP $($oldRefresh.Status))" }
    $oldLogin = Invoke-Api POST '/auth/login' @{ email = $recorderEmail; password = $recorderPassword }
    if ($oldLogin.Status -ne 401) { return "the old password still works (HTTP $($oldLogin.Status))" }
    $login = Invoke-Api POST '/auth/login' @{ email = $recorderEmail; password = $recorderNewPassword }
    $ok = Expect $login 200; if ($ok -ne $true) { return "the new password: $ok" }
    $script:recorder = $login.Json
    $record = Invoke-Api GET '/me/password-resets' $null $login.Json.accessToken
    if (@($record.Json | Where-Object { $_.method -eq 'LEAD_LINK' }).Count -lt 2) { return "the reset record: $($record.Text)" }
    $true
  }
  $recorder = $script:recorder

  Step 'Account settings: the field worker changes their own password (the current one is required); their other sign-ins end' {
    $second = Invoke-Api POST '/auth/login' @{ email = $recorderEmail; password = $recorderNewPassword }
    $ok = Expect $second 200; if ($ok -ne $true) { return "second sign-in: $ok" }
    $wrong = Invoke-Api POST '/me/password' @{ currentPassword = 'not-my-password-1'; newPassword = $recorderOwnPassword } $recorder.accessToken
    if ($wrong.Status -ne 400) { return "a wrong current password got HTTP $($wrong.Status)" }
    $change = Invoke-Api POST '/me/password' @{ currentPassword = $recorderNewPassword; newPassword = $recorderOwnPassword } $recorder.accessToken
    $ok = Expect $change 200; if ($ok -ne $true) { return $ok }
    if ($change.Json.signedOut -lt 1) { return "no other sign-in was ended: $($change.Text)" }
    $stillHere = Invoke-Api GET '/me' $null $recorder.accessToken
    if ($stillHere.Status -ne 200) { return "this device was signed out too (HTTP $($stillHere.Status))" }
    $otherRefresh = Invoke-Api POST '/auth/refresh' @{ refreshToken = $second.Json.refreshToken }
    if ($otherRefresh.Status -ne 401) { return "the other sign-in still works (HTTP $($otherRefresh.Status))" }
    $login = Invoke-Api POST '/auth/login' @{ email = $recorderEmail; password = $recorderOwnPassword }
    $ok = Expect $login 200; if ($ok -ne $true) { return "signing in with the chosen password: $ok" }
    $true
  }

  Step 'The platform owner deactivates the field worker' {
    $r = Invoke-Api POST "/users/$enumId/deactivate" $null $admin.accessToken
    $ok = Expect $r 200; if ($ok -ne $true) { return $ok }
    if ($r.Json.isActive -ne $false) { return 'isActive is still true' }
    $true
  }

  Step 'The deactivated field worker is locked out (token, refresh and login)' {
    $me = Invoke-Api GET '/me' $null $enum.accessToken
    if ($me.Status -ne 401) { return "access token still works (HTTP $($me.Status))" }
    $refresh = Invoke-Api POST '/auth/refresh' @{ refreshToken = $enum.refreshToken }
    if ($refresh.Status -ne 401) { return "refresh token still works (HTTP $($refresh.Status))" }
    $login = Invoke-Api POST '/auth/login' @{ email = $enumEmail; password = $enumPassword }
    if ($login.Status -ne 401) { return "login still works (HTTP $($login.Status))" }
    $true
  }
}
catch {
  Write-Host ''
  Write-Host "[FAIL] Setup: $($_.Exception.Message)" -ForegroundColor Red
  $script:results.Add([pscustomobject]@{ Name = 'Setup'; Passed = $false })
}
finally {
  # Clean up everything this script started, whatever happened above.
  if ($apiProcess -and -not $apiProcess.HasExited) { Stop-Process -Id $apiProcess.Id -Force -ErrorAction SilentlyContinue }
  if ($workerProcess -and -not $workerProcess.HasExited) { Stop-Process -Id $workerProcess.Id -Force -ErrorAction SilentlyContinue }
  if ($webProcess -and -not $webProcess.HasExited) { Stop-Process -Id $webProcess.Id -Force -ErrorAction SilentlyContinue }
  if ($mobileProcess -and -not $mobileProcess.HasExited) { Stop-Process -Id $mobileProcess.Id -Force -ErrorAction SilentlyContinue }
  docker rm -f $container 2>$null | Out-Null
  docker rm -f $redisContainer 2>$null | Out-Null
  foreach ($name in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($name, $savedEnv[$name], 'Process') }
}

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

$passed = @($script:results | Where-Object { $_.Passed }).Count
$failed = @($script:results | Where-Object { -not $_.Passed }).Count
Write-Host ''
if ($failed -eq 0 -and $passed -gt 0) {
  Write-Host "SMOKE TEST PASSED: all $passed steps passed." -ForegroundColor Green
  Remove-Item -Recurse -Force $logDir -ErrorAction SilentlyContinue
  exit 0
} else {
  Write-Host "SMOKE TEST FAILED: $failed failed, $passed passed." -ForegroundColor Red
  Write-Host "Logs: $logDir"
  exit 1
}
