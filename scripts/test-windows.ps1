# Pirten Orchestrator - Windows 端综合自检与兼容性测试脚本
# 用法：powershell -ExecutionPolicy Bypass -File scripts\test-windows.ps1
# 无需安装开发依赖，可在任意 Windows 10/11 机器上直接运行。

$ErrorActionPreference = 'Continue'
$script:Passed = 0
$script:Warned = 0
$script:Failed = 0

function Report-Result([string]$Status, [string]$Label, [string]$Detail = '') {
  switch ($Status) {
    'PASS' { $script:Passed++; Write-Host "[PASS] $Label" -ForegroundColor Green }
    'WARN' { $script:Warned++; Write-Host "[WARN] $Label" -ForegroundColor Yellow }
    'FAIL' { $script:Failed++; Write-Host "[FAIL] $Label" -ForegroundColor Red }
  }
  if ($Detail) {
    Write-Host "       $Detail" -ForegroundColor DarkGray
  }
}

Write-Host "=== Pirten Orchestrator Windows 自检 ===" -ForegroundColor Cyan
Write-Host "OS: $([System.Environment]::OSVersion.VersionString) | Arch: $env:PROCESSOR_ARCHITECTURE"
Write-Host "UserProfile: $env:USERPROFILE"
Write-Host ""

# 1. 基础环境检测
foreach ($tool in @(
  @{ Name = 'node'; Args = @('--version') },
  @{ Name = 'npm'; Args = @('--version') },
  @{ Name = 'git'; Args = @('--version') }
)) {
  $cmd = Get-Command $tool.Name -ErrorAction SilentlyContinue
  if ($cmd) {
    try {
      $ver = (& $cmd.Source @($tool.Args) 2>&1 | Select-Object -First 1)
      if ($tool.Name -eq 'node' -and $ver -match '^v(\d+)\.' -and [int]$Matches[1] -lt 24) {
        Report-Result 'WARN' "Node.js 版本 ($ver)" "DSH 建议 Node.js 24+，当前版本可能偏旧。"
      } else {
        Report-Result 'PASS' "$($tool.Name) ($ver)" $cmd.Source
      }
    } catch {
      Report-Result 'FAIL' "$($tool.Name) 调用异常" $_.Exception.Message
    }
  } else {
    Report-Result 'FAIL' "$($tool.Name) 未找到" "请检查是否已安装并加入 PATH。"
  }
}

# 2. CLI 与 .cmd / 无后缀 POSIX shim 陷阱检测
Write-Host ""
Write-Host "--- CLI 可执行文件解析检查 ---" -ForegroundColor Cyan
foreach ($bin in @('dsh', 'codex', 'claude', 'opencode', 'gemini')) {
  $whereOut = (& where.exe $bin 2>$null)
  if (-not $whereOut) {
    $level = if ($bin -eq 'dsh') { 'WARN' } else { 'WARN' }
    Report-Result $level "CLI '$bin' 未安装" "如需使用请在软件「环境与设置」一键安装。"
    continue
  }
  $lines = @($whereOut | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  $first = $lines[0]
  $hasCmdOrExe = $lines | Where-Object { $_ -match '\.(exe|cmd|bat)$' } | Select-Object -First 1
  if ($first -notmatch '\.(exe|cmd|bat|ps1)$' -and $hasCmdOrExe) {
    Report-Result 'WARN' "CLI '$bin' 存在无后缀 shim 优先陷阱" "where 首位是 $first；新版本软件已自动优先选用 $hasCmdOrExe。"
  } elseif ($hasCmdOrExe) {
    Report-Result 'PASS' "CLI '$bin' 解析正常" $hasCmdOrExe
  } else {
    Report-Result 'WARN' "CLI '$bin' 仅发现 $first" "未找到 .exe/.cmd/.bat。"
  }
}

# 3. 含空格路径 + 特殊字符参数 spawn 测试
Write-Host ""
Write-Host "--- 含空格路径与特殊字符参数测试 ---" -ForegroundColor Cyan
$tempRoot = Join-Path $env:TEMP "Pirten Orchestrator WinTest $(Get-Random)"
try {
  New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
  $scriptFile = Join-Path $tempRoot 'echo arg.js'
  Set-Content -Path $scriptFile -Value "console.log(JSON.stringify(process.argv.slice(2)))" -Encoding UTF8
  $specialArg = 'hello & world | <test> "quoted" 100%'
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCmd) {
    $rawOut = & $nodeCmd.Source $scriptFile $specialArg 2>&1
    if ($rawOut -and $rawOut.ToString().Contains('hello & world')) {
      Report-Result 'PASS' "含空格路径与特殊字符参数传递" "$scriptFile"
    } else {
      Report-Result 'FAIL' "含空格路径与特殊字符参数传递失败" "$rawOut"
    }
  } else {
    Report-Result 'WARN' "跳过 Node 参数传递测试" "未检测到 node。"
  }

  # 4. Git Worktree 隔离测试（含空格路径）
  Write-Host ""
  Write-Host "--- Git Worktree 隔离测试 ---" -ForegroundColor Cyan
  $gitCmd = Get-Command git -ErrorAction SilentlyContinue
  if ($gitCmd) {
    $repoDir = Join-Path $tempRoot 'repo'
    $wtDir = Join-Path $tempRoot 'worktrees\wt-1'
    New-Item -ItemType Directory -Path $repoDir -Force | Out-Null
    Push-Location $repoDir
    git init -b main 2>&1 | Out-Null
    git config user.email "test@example.com"
    git config user.name "WinTest"
    Set-Content -Path 'index.ts' -Value 'export const ok = true' -Encoding UTF8
    git add . 2>&1 | Out-Null
    git commit -m 'init' 2>&1 | Out-Null
    git worktree add -b 'pirten/win-test' $wtDir main 2>&1 | Out-Null
    if (Test-Path (Join-Path $wtDir 'index.ts')) {
      Set-Content -Path (Join-Path $wtDir 'part.ts') -Value 'export const part = 1' -Encoding UTF8
      git -C $wtDir add . 2>&1 | Out-Null
      git -C $wtDir commit -m 'feat: win test' 2>&1 | Out-Null
      git merge --no-ff 'pirten/win-test' -m 'merge win test' 2>&1 | Out-Null
      git worktree remove --force $wtDir 2>&1 | Out-Null
      if (Test-Path (Join-Path $repoDir 'part.ts')) {
        Report-Result 'PASS' "Git Worktree 创建/提交/合并/清理" $wtDir
      } else {
        Report-Result 'FAIL' "Git Worktree 合并后缺少产物" "part.ts 不存在"
      }
    } else {
      Report-Result 'FAIL' "Git Worktree 创建失败" $wtDir
    }
    Pop-Location
  } else {
    Report-Result 'WARN' "跳过 Git Worktree 测试" "未检测到 git。"
  }

  # 5. DSH SDK JSON-RPC 隔离握手测试
  Write-Host ""
  Write-Host "--- DSH 隔离启动与进程树清理测试 ---" -ForegroundColor Cyan
  $dshPath = (& where.exe dsh 2>$null | Where-Object { $_ -match '\.(cmd|exe)$' } | Select-Object -First 1)
  if ($dshPath) {
    $dshHome = Join-Path $tempRoot 'dsh-home'
    New-Item -ItemType Directory -Path $dshHome -Force | Out-Null
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'cmd.exe'
    $psi.Arguments = "/d /s /c `"`"$dshPath`" --version`""
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.EnvironmentVariables['DSH_HOME'] = $dshHome
    $proc = [System.Diagnostics.Process]::Start($psi)
    if ($proc.WaitForExit(10000) -and $proc.ExitCode -eq 0) {
      $ver = $proc.StandardOutput.ReadToEnd().Trim()
      Report-Result 'PASS' "隔离 DSH_HOME 启动与退出 ($ver)" $dshPath
    } else {
      try { taskkill /PID $proc.Id /T /F 2>$null | Out-Null } catch {}
      Report-Result 'FAIL' "隔离 DSH_HOME 启动超时或失败" "ExitCode=$($proc.ExitCode)"
    }
  } else {
    Report-Result 'WARN' "跳过 DSH 隔离测试" "本机未检测到 dsh.cmd / dsh.exe。"
  }

  # 6. GitHub Releases 更新检查接口测试
  Write-Host ""
  Write-Host "--- GitHub Releases 更新接口测试 ---" -ForegroundColor Cyan
  try {
    $releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/wzj1122/pirten-orchestrator/releases?per_page=5' -Headers @{ Accept = 'application/vnd.github+json'; 'User-Agent' = 'pirten-win-test' } -TimeoutSec 10
    if ($releases -and $releases.Count -gt 0) {
      $latest = $releases[0]
      $winAsset = $latest.assets | Where-Object { $_.name -match 'Setup\.exe$' } | Select-Object -First 1
      if ($winAsset) {
        Report-Result 'PASS' "GitHub 更新接口可达 ($($latest.tag_name))" $winAsset.name
      } else {
        Report-Result 'WARN' "GitHub 更新接口可达，但未找到 Setup.exe 资产" $latest.tag_name
      }
    } else {
      Report-Result 'WARN' "GitHub 更新接口返回空列表" "请确认仓库已公开且存在 Release。"
    }
  } catch {
    Report-Result 'WARN' "GitHub 更新接口访问失败" $_.Exception.Message
  }
} finally {
  if (Test-Path $tempRoot) {
    Remove-Item -Path $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host ""
Write-Host "=== 汇总: PASS=$($script:Passed)  WARN=$($script:Warned)  FAIL=$($script:Failed) ===" -ForegroundColor Cyan
if ($script:Failed -gt 0) { exit 1 } else { exit 0 }
