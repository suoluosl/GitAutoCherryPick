const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const path = require('path')
const { exec, execSync } = require('child_process')
const fs = require('fs')

let mainWindow = null

function createWindow() {
  // 读取窗口状态配置文件
  const windowStatePath = path.join(app.getPath('userData'), 'window-state.json');
  let windowState = {
    width: 1000,
    height: 750,
    x: undefined,
    y: undefined
  };
  
  try {
    const windowStateData = fs.readFileSync(windowStatePath, 'utf8');
    const parsedState = JSON.parse(windowStateData);
    windowState = { ...windowState, ...parsedState };
  } catch (err) {
    // 文件不存在或解析失败，使用默认值
  }

  mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    x: windowState.x,
    y: windowState.y,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    icon: path.join(__dirname, 'assets/icons/icon.ico'), // 设置窗口图标
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  })

  // 监听窗口尺寸变化，保存到配置文件
  mainWindow.on('resize', () => {
    const [width, height] = mainWindow.getSize();
    windowState.width = width;
    windowState.height = height;
    saveWindowState(windowState, windowStatePath);
  });

  // 监听窗口位置变化，保存到配置文件
  mainWindow.on('move', () => {
    const [x, y] = mainWindow.getPosition();
    windowState.x = x;
    windowState.y = y;
    saveWindowState(windowState, windowStatePath);
  });

  mainWindow.loadFile('index.html')
}

// 保存窗口状态到文件
function saveWindowState(windowState, filePath) {
  try {
    fs.writeFileSync(filePath, JSON.stringify({
      width: windowState.width,
      height: windowState.height,
      x: windowState.x,
      y: windowState.y
    }));
  } catch (err) {
    console.error('Failed to save window state:', err);
  }
}

app.whenReady().then(() => {
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// ============== 工具函数 ==============
function sendLog(message, type = 'info') {
  if (mainWindow) {
    mainWindow.webContents.send('log', { message, type });
  }
}

function sendCmd(command) {
  if (mainWindow) {
    mainWindow.webContents.send('log', { message: `${command}`, type: 'cmd' })
  }
}

// 增强的Git命令执行函数，包含完整的上下文信息
function runGitCommand(repoPath, command, logCommand = true, context = {}) {
  return new Promise((resolve, reject) => {
    // 总是显示命令执行日志
    sendLog(`执行命令: git ${command} (cwd: ${repoPath})`, 'info')
    
    exec(`git ${command}`, { cwd: repoPath, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        // 从context中提取控制选项，不传入errorContext
        const { suppressErrorLog, ...remainingContext } = context;
        
        // 构建完整的错误上下文
        const errorContext = {
          command: `git ${command}`,
          cwd: repoPath,
          error: error.message,
          stderr: stderr,
          stdout: stdout,
          ...remainingContext // 合并传入的上下文信息（不含控制选项）
        };
        
        // 预期内的失败（例如没有进行中的 cherry-pick）不污染控制台。
        if (!suppressErrorLog) {
          console.error(`Git命令执行失败:`, errorContext);
        }
        
        // 错误时显示错误信息（除非调用方明确要求静默）
        if (!suppressErrorLog) {
          if (stderr) {
            sendLog(`❌ 命令执行失败:\n${stderr}`, 'error')
          } else {
            sendLog(`❌ 命令执行失败: ${error.message}`, 'error')
          }
        }
        
        // 拒绝Promise并传递完整错误信息
        reject(new Error(JSON.stringify(errorContext)))
      } else {
        // 只有当logCommand为true时才显示执行结果
        if (stdout && logCommand) {
          sendLog(`✅ 操作结果: ${stdout.trim()}`, 'info')
        }
        resolve(stdout.trim())
      }
    })
  })
}

const repoOperationQueues = new Map()

// 同一仓库的写操作必须完整串行，避免 checkout/fetch/cherry-pick 相互穿插。
async function withRepoLock(repoPath, operation) {
  const key = path.resolve(repoPath).toLowerCase()
  const previous = repoOperationQueues.get(key) || Promise.resolve()
  let release
  const gate = new Promise(resolve => { release = resolve })
  const tail = previous.catch(() => {}).then(() => gate)
  repoOperationQueues.set(key, tail)

  await previous.catch(() => {})
  try {
    return await operation()
  } finally {
    release()
    if (repoOperationQueues.get(key) === tail) {
      repoOperationQueues.delete(key)
    }
  }
}

function isConcurrentRefUpdate(error) {
  return error && /cannot lock ref .* is at .* but expected/i.test(error.message || '')
}

async function runGitCommandWithRefRetry(repoPath, command, logCommand = true, context = {}, maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await runGitCommand(repoPath, command, logCommand, {
        ...context,
        suppressErrorLog: attempt < maxAttempts || context.suppressErrorLog
      })
    } catch (error) {
      if (!isConcurrentRefUpdate(error) || attempt === maxAttempts) {
        throw error
      }

      const delayMs = 250 * attempt
      sendLog(`检测到远端引用被其他进程更新，${delayMs}ms 后重试 (${attempt}/${maxAttempts - 1})`, 'warning')
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }
}

async function createOperationStash(repoPath, repoName) {
  const status = await runGitCommand(repoPath, 'status --porcelain', false)
  if (!status) {
    sendLog(`${repoName}: 工作区干净，无需暂存`, 'info')
    return null
  }

  const marker = `git-auto-cherry-pick-${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}`
  await runGitCommand(repoPath, `stash push --include-untracked -m "${marker}"`, false)
  let oid = null
  try {
    oid = await runGitCommand(repoPath, 'rev-parse --verify refs/stash', false, { suppressErrorLog: true })
  } catch (error) {
    // 后续仍可通过唯一 marker 找回，不能因为读取 OID 失败而失去本次 stash 的归属信息。
  }
  sendLog(`${repoName}: 已保存本次工作区`, 'success')
  return { marker, oid }
}

async function findOperationStashRef(repoPath, operationStash) {
  const stashList = await runGitCommand(repoPath, 'stash list --format="%H%x09%gd%x09%gs"', false)
  const match = stashList.split('\n')
    .map(line => line.split('\t'))
    .find(parts => (!operationStash.oid || parts[0] === operationStash.oid) &&
      parts.slice(2).join('\t').includes(operationStash.marker))
  return match ? match[1] : null
}

async function restoreOperationStash(repoPath, repoName, operationStash) {
  if (!operationStash) return true

  const stashRef = await findOperationStashRef(repoPath, operationStash)
  if (!stashRef) {
    sendLog(`${repoName}: 未找到本次创建的 stash，未触碰其他 stash`, 'warning')
    return false
  }

  sendLog(`${repoName}: 正在恢复本次工作区状态...`, 'info')
  try {
    await runGitCommand(repoPath, `stash apply --index "${stashRef}"`, false, { suppressErrorLog: true })
  } catch (error) {
    sendLog(`${repoName}: 本次 stash 恢复发生冲突，正在撤销已应用的跟踪文件；stash 将保留为 ${stashRef}`, 'warning')
    try {
      await runGitCommand(repoPath, 'reset --merge', false, { suppressErrorLog: true })
    } catch (resetError) {
      sendLog(`${repoName}: 撤销 stash 冲突失败，请手动处理；${stashRef} 仍保留`, 'error')
    }
    return false
  }

  try {
    await runGitCommand(repoPath, `stash drop "${stashRef}"`, false)
  } catch (error) {
    sendLog(`${repoName}: 工作区已恢复，但删除 ${stashRef} 失败，请稍后手动确认`, 'warning')
    return false
  }

  sendLog(`${repoName}: 已恢复本次工作区状态`, 'success')
  return true
}

async function getUnmergedFiles(repoPath) {
  const output = await runGitCommand(repoPath, 'diff --name-only --diff-filter=U', false)
  return output ? output.split('\n').filter(Boolean) : []
}

// 全局错误处理函数，生成详细的系统弹窗信息
function formatErrorForAlert(error, operationContext = {}) {
  let errorMessage = '';
  let errorDetails = {};
  
  // 解析错误信息
  try {
    if (typeof error === 'string') {
      // 尝试解析JSON格式的错误信息
      try {
        errorDetails = JSON.parse(error);
      } catch {
        // 如果不是JSON格式，直接使用原始字符串
        errorDetails = { stderr: error };
      }
    } else if (error instanceof Error) {
      // 尝试解析Error对象中的JSON信息
      try {
        errorDetails = JSON.parse(error.message);
      } catch {
        // 如果解析失败，使用Error对象的属性
        errorDetails = {
          error: error.message,
          stderr: error.message
        };
      }
    } else {
      errorDetails = error;
    }
  } catch (parseError) {
    // 如果所有解析都失败，使用最基础的错误信息
    errorDetails = {
      error: error?.toString() || '未知错误',
      stderr: error?.toString() || '未知错误'
    };
  }
  
  // 检查是否是冲突
  const isConflict = errorDetails.stderr && (
    errorDetails.stderr.includes('CONFLICT') ||
    errorDetails.stderr.includes('could not apply') ||
    errorDetails.stdout?.includes('CONFLICT')
  );
  
  if (isConflict) {
    // 冲突错误处理
    errorMessage += '🍒 Git Cherry-pick 冲突发生！\n\n';
    
    // 添加操作上下文
    if (operationContext.sourceBranch) {
      errorMessage += `源分支: ${operationContext.sourceBranch}\n`;
    }
    if (operationContext.targetBranch) {
      errorMessage += `目标分支: ${operationContext.targetBranch}\n`;
    }
    if (operationContext.commit) {
      errorMessage += `提交哈希: ${operationContext.commit.slice(0, 7)}\n`;
    }
    
    errorMessage += '\n💥 冲突文件:\n';
    
    // 提取冲突文件并去重
    const conflictFiles = [];
    const seenFiles = new Set();
    
    if (errorDetails.stdout) {
      const lines = errorDetails.stdout.split('\n');
      lines.forEach(line => {
        if (line.includes('CONFLICT') || line.includes('Auto-merging')) {
          const fileMatch = line.match(/(?:Auto-merging|CONFLICT.*)\s+(.+)$/);
          if (fileMatch && fileMatch[1]) {
            const fileName = fileMatch[1].trim();
            if (!seenFiles.has(fileName)) {
              conflictFiles.push(fileName);
              seenFiles.add(fileName);
            }
          }
        }
      });
    }
    
    // 如果从stdout没有提取到文件，尝试从stderr提取
    if (conflictFiles.length === 0 && errorDetails.stderr) {
      const stderrLines = errorDetails.stderr.split('\n');
      stderrLines.forEach(line => {
        const fileMatch = line.match(/merge\s+(.+)$/);
        if (fileMatch && fileMatch[1]) {
          const fileName = fileMatch[1].trim();
          if (!seenFiles.has(fileName)) {
            conflictFiles.push(fileName);
            seenFiles.add(fileName);
          }
        }
      });
    }
    
    if (conflictFiles.length > 0) {
      errorMessage += `${conflictFiles.map(f => `  • ${f}`).join('\n')}\n`;
    }
    
    errorMessage += '\n📋 解决建议:\n';
    errorMessage += '请恢复工作区后使用 UGit 手动拣选此提交\n';
    
  } else {
    // 普通错误处理 - 只显示用户需要的核心信息
    errorMessage += '❌ Git操作执行失败\n\n';
    
    // 添加关键操作上下文
    if (operationContext.operation) {
      errorMessage += `操作类型: ${operationContext.operation}\n`;
    }
    if (operationContext.sourceBranch) {
      errorMessage += `源分支: ${operationContext.sourceBranch}\n`;
    }
    if (operationContext.targetBranch) {
      errorMessage += `目标分支: ${operationContext.targetBranch}\n`;
    }
    if (operationContext.commit) {
      errorMessage += `提交哈希: ${operationContext.commit.slice(0, 7)}\n`;
    }
    
    errorMessage += '\n🔧 错误详情:\n';
    
    // 提取并格式化核心错误信息
    if (errorDetails.stderr) {
      // 清理错误信息，保留重要的hint提示
      let cleanError = errorDetails.stderr
        .replace(/\\n/g, '\n')  // 处理双反斜杠的换行符
        .replace(/\\t/g, '\t')  // 处理双反斜杠的制表符
        .replace(/\\/g, '\\')   // 处理其他转义字符
        .replace(/^error:\s*/i, '')
        // 只移除特定的hint行，保留有用的hint信息
        .replace(/^hint: Disable this message.*$\n?/gm, '')  // 移除禁用提示的消息
        .replace(/^hint:.*advice\.mergeConflict.*$\n?/gm, '')  // 移除合并冲突建议
        .replace(/^\s*\n/gm, '')  // 移除行首空行
        .replace(/\n\s*$/g, '')   // 移除行尾空行
        .trim();
      
      if (cleanError) {
        errorMessage += `${cleanError}\n`;
      }
    } else if (errorDetails.error) {
      // 如果没有stderr，使用error字段
      errorMessage += `${errorDetails.error}\n`;
    }
    
    // 只在必要时显示技术信息
    if (errorDetails.command) {
      errorMessage += `\n执行命令: ${errorDetails.command}\n`;
    }
    if (errorDetails.cwd) {
      errorMessage += `工作目录: ${errorDetails.cwd}\n`;
    }
  }
  
  // 为不同类型的错误提供简洁的提示
  if (isConflict) {
    errorMessage += '\n💡 提示：检测到合并冲突，请使用UGit手动处理或恢复工作区';
  } else {
    errorMessage += '\n💡 提示：操作失败，请检查错误信息并重试';
  }
  
  return errorMessage;
}

// 添加自动恢复工作区的函数
global.restoreWorkspace = async function(repoPath, originalBranch) {
  try {
    sendLog(`=== 开始恢复工作区 ===`, 'info');
    sendLog(`仓库路径: ${repoPath}`, 'info');
    sendLog(`原始分支: ${originalBranch}`, 'info');
    
    // 直接清理工作区，不恢复stash（因为stash可能包含冲突内容）
    sendLog(`跳过stash恢复，直接清理工作区`, 'info');
    
    // 中止当前的cherry-pick操作
    try {
      sendLog(`执行: git cherry-pick --abort`, 'info');
      const abortResult = await runGitCommand(repoPath, 'cherry-pick --abort', true, { suppressErrorLog: true });
      sendLog(`已中止cherry-pick操作: ${abortResult}`, 'success');
      
      // 添加短暂延迟确保abort完全生效
      await new Promise(resolve => setTimeout(resolve, 100));
      
    } catch (abortError) {
      sendLog(`中止cherry-pick失败: ${abortError.message}`, 'warning');
      sendLog(`stderr: ${abortError.stderr || '无'}`, 'warning');
      sendLog(`stdout: ${abortError.stdout || '无'}`, 'warning');
      // 如果没有进行中的cherry-pick，这个命令会失败，忽略即可
      sendLog(`无进行中的cherry-pick操作`, 'info');
    }
    
    // 检查当前状态
    try {
      sendLog(`检查当前Git状态`, 'info');
      const statusOutput = await runGitCommand(repoPath, 'status --porcelain', false);
      sendLog(`当前状态: ${statusOutput || '干净'}`, 'info');
    } catch (statusError) {
      sendLog(`检查状态失败: ${statusError.message}`, 'warning');
    }
    
    // 清理工作区中的冲突文件
    try {
      sendLog(`清理工作区冲突文件`, 'info');
      // 先尝试清理未跟踪的文件和暂存区
      await runGitCommand(repoPath, 'reset --mixed HEAD', true);
      // 然后强制清理工作区
      await runGitCommand(repoPath, 'checkout .', true);
      sendLog(`已清理工作区冲突`, 'success');
      
      // 再次检查状态
      const finalStatus = await runGitCommand(repoPath, 'status --porcelain', false);
      sendLog(`清理后状态: ${finalStatus || '干净'}`, 'info');
    } catch (resetError) {
      sendLog(`清理工作区失败: ${resetError.message}`, 'warning');
      sendLog(`尝试备用清理方法`, 'info');
      
      // 备用方法：逐个清理冲突文件
      try {
        const statusOutput = await runGitCommand(repoPath, 'status --porcelain', false);
        if (statusOutput) {
          const lines = statusOutput.split('\n').filter(line => line.trim());
          for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            if (parts.length >= 2) {
              const filePath = parts.slice(1).join(' ');
              sendLog(`清理文件: ${filePath}`, 'info');
              try {
                await runGitCommand(repoPath, `checkout HEAD -- "${filePath}"`, true);
              } catch (fileError) {
                sendLog(`清理文件失败 ${filePath}: ${fileError.message}`, 'warning');
              }
            }
          }
        }
      } catch (backupError) {
        sendLog(`备用清理方法也失败: ${backupError.message}`, 'error');
      }
    }
    
    // 切换回原始分支
    if (originalBranch) {
      sendLog(`切换回原始分支: ${originalBranch}`, 'info');
      await runGitCommand(repoPath, `checkout ${originalBranch}`, true);
      sendLog(`已切换回分支 ${originalBranch}`, 'success');
    }
    
    // 这里没有本次操作创建的 stash 标识，不能自动 pop，避免误恢复历史 stash。
    try {
      sendLog(`检查stash状态`, 'info');
      const stashList = await runGitCommand(repoPath, 'stash list', false);
      
      if (stashList && stashList.trim()) {
        sendLog(`检测到已有 stash，但无法确认其归属，已保留且未自动恢复`, 'warning');
      } else {
        sendLog(`无stash需要恢复`, 'info');
      }
    } catch (stashError) {
      sendLog(`stash操作失败: ${stashError.message}`, 'warning');
      sendLog(`stash恢复已跳过，不影响主要恢复流程`, 'info');
    }
    
    sendLog(`=== 工作区恢复完成 ===`, 'success');
    return { success: true };
  } catch (error) {
    sendLog(`工作区恢复失败: ${error.message}`, 'error');
    sendLog(`错误堆栈: ${error.stack}`, 'error');
    return { success: false, error: error.message };
  }
};

function runGitCommandSync(repoPath, command, logCommand = true) {
  // 总是显示命令执行日志
  sendLog(`执行同步命令: git ${command} (cwd: ${repoPath})`, 'info')
  
  try {
    const result = execSync(`git ${command}`, { cwd: repoPath, encoding: 'utf8' }).trim()
    // 只有当logCommand为true时才显示执行结果
    if (logCommand && result) {
      sendLog(`✅ 操作结果: ${result}`, 'info')
    }
    return result
  } catch (error) {
    // 向控制台输出详细错误信息，便于调试
    console.error(`Git同步命令执行失败:`, {
      command: `git ${command}`,
      cwd: repoPath,
      error: error.message,
      stderr: error.stderr,
      stdout: error.stdout
    });
    
    // 错误时总是显示错误信息
    if (error.stderr) {
      sendLog(`❌ 同步命令执行失败:\n${error.stderr}`, 'error')
    } else {
      sendLog(`❌ 同步命令执行失败: ${error.message}`, 'error')
    }
    throw new Error(error.stderr || error.message)
  }
}

function isGitRepo(dirPath) {
  try {
    sendLog(`检查目录是否存在: ${dirPath}`, 'info')
    if (!fs.existsSync(dirPath)) {
      sendLog(`目录不存在: ${dirPath}`, 'error')
      return false
    }
    
    const gitDir = path.join(dirPath, '.git')
    sendLog(`检查.git目录是否存在: ${gitDir}`, 'info')
    const exists = fs.existsSync(gitDir)
    sendLog(`.git目录存在: ${exists}`, 'info')
    return exists
  } catch (error) {
    sendLog(`检查Git仓库时发生错误: ${error.message}`, 'error')
    return false
  }
}

// ============== 窗口控制 ==============
ipcMain.handle('app:getVersion', async () => {
  return app.getVersion();
});

ipcMain.handle('window:minimize', () => {
  if (mainWindow) mainWindow.minimize()
})

ipcMain.handle('window:close', () => {
  if (mainWindow) mainWindow.close()
})

ipcMain.handle('window:setSize', (event, width, height) => {
  if (mainWindow) {
    mainWindow.setSize(width, height);
    // 更新窗口状态
    const windowStatePath = path.join(app.getPath('userData'), 'window-state.json');
    let windowState = {
      width: width,
      height: height,
      x: undefined,
      y: undefined
    };
    
    // 保持当前位置
    try {
      const [x, y] = mainWindow.getPosition();
      windowState.x = x;
      windowState.y = y;
    } catch (err) {
      console.error('Failed to get window position:', err);
    }
    
    saveWindowState(windowState, windowStatePath);
  }
})

// ============== 对话框 ==============
ipcMain.handle('dialog:selectFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  })
  
  if (result.canceled || result.filePaths.length === 0) {
    return null
  }
  
  const dirPath = result.filePaths[0]
  
  // 检查是否是 Git 仓库
  sendLog(`检查路径是否为Git仓库: ${dirPath}`, 'info')
  if (!isGitRepo(dirPath)) {
    sendLog(`路径不是有效的 Git 仓库: ${dirPath}`, 'error')
    dialog.showErrorBox('错误', '所选文件夹不是有效的 Git 仓库')
    return null
  }
  sendLog(`路径是有效的 Git 仓库: ${dirPath}`, 'success')
  
  // 获取仓库基本信息（不缓存分支列表）
  try {
    const name = path.basename(dirPath)
    
    return {
      path: dirPath,
      name: name,
      branches: [] // 不缓存分支列表
    }
  } catch (error) {
    dialog.showErrorBox('错误', `读取仓库信息失败: ${error.message}`)
    return null
  }
})

// ============== Git 操作 ==============
async function getBranches(repoPath) {
  try {
    // 直接读取远端分支，不修改 refs/remotes，避免与 cherry-pick 流程争抢引用锁。
    let remoteBranches = []
    try {
      const remoteOutput = await runGitCommand(repoPath, 'ls-remote --heads origin', false, { suppressErrorLog: true })
      remoteBranches = remoteOutput
        .split('\n')
        .map(line => line.match(/\srefs\/heads\/(.+)$/))
        .filter(Boolean)
        .map(match => match[1])
    } catch (remoteError) {
      // 网络不可用时退回现有远端跟踪分支，但不启动后台 fetch。
      sendLog(`读取远端分支失败，使用本地缓存: ${repoPath}`, 'warning')
      const cachedRemoteOutput = await runGitCommand(repoPath, 'branch -r', false)
      remoteBranches = cachedRemoteOutput
        .split('\n')
        .map(line => line.replace(/^\*?\s*/, '').trim())
        .filter(line => line && !line.includes(' -> ') && !line.endsWith('/HEAD'))
        .map(branch => branch.replace(/^remotes\/origin\//, '').replace(/^origin\//, ''))
    }
    
    // 获取本地分支并与远端结果合并。
    const localOutput = await runGitCommand(repoPath, 'branch', false);
    
    // 处理本地分支
    const localBranches = localOutput
      .split('\n')
      .map(line => line.replace(/^\*?\s*/, '').trim())
      .filter(line => line && line.length > 0)
      .filter(line => !line.includes(' -> '))
      .filter(branch => !branch.startsWith('ugit-stash/')) // 排除ugit-stash分支
      .filter(branch => branch !== 'HEAD');
    
    remoteBranches = remoteBranches
      .filter(branch => branch && !branch.startsWith('ugit-stash/') && branch !== 'HEAD')
    
    // 合并本地和远程分支，本地分支优先
    const allBranches = [...localBranches];
    const localBranchSet = new Set(localBranches);
    
    // 添加远程分支中本地没有的分支
    for (const remoteBranch of remoteBranches) {
      if (!localBranchSet.has(remoteBranch)) {
        allBranches.push(remoteBranch);
      }
    }
    
    // 最终去重（应该已经是唯一的了）
    const uniqueBranches = [];
    const seen = new Set();
    for (const branch of allBranches) {
      if (!seen.has(branch)) {
        seen.add(branch);
        uniqueBranches.push(branch);
      }
    }
    
    return uniqueBranches;
  } catch (error) {
    console.error('获取分支列表失败:', error);
    return [];
  }
}

ipcMain.handle('git:getBranches', async (event, repoPath) => {
  sendLog(`获取分支列表: ${repoPath}`, 'info');
  
  try {
    const result = await getBranches(repoPath);
    return result;
  } catch (error) {
    sendLog(`获取分支列表失败: ${error.message}`, 'error')
    return []
  }
})

ipcMain.handle('git:getCommits', async (event, repoPath, branch, limit = 50, offset = 0) => {
  try {
    const format = '%H|%s|%ai|%an'
    
    // 确定分支引用格式
    let resolvedBranch = branch;

    // 如果分支名不包含引用前缀，尝试确定正确的格式
    if (!branch.startsWith('refs/')) {
      // 获取仓库中的所有分支进行验证
      const allBranchesOutput = await runGitCommand(repoPath, `branch -a`, false);
      const allBranches = allBranchesOutput.split('\n')
        .map(b => b.trim())
        .filter(b => b && !b.includes(' -> ') && !b.endsWith('/HEAD'));
        
      // 标准化分支名称并检查分支是否存在
      const normalizedBranches = allBranches.map(b => {
        if (b.startsWith('remotes/origin/')) {
          return b.substring('remotes/origin/'.length);
        } else if (b.startsWith('origin/')) {
          return b.substring('origin/'.length);
        } else if (b.startsWith('refs/remotes/origin/')) {
          return b.substring('refs/remotes/origin/'.length);
        } else if (b.startsWith('refs/heads/')) {
          return b.substring('refs/heads/'.length);
        } else {
          return b.replace(/^\s*\*?\s*/, '');
        }
      }).filter(name => name);
      
      // 检查分支是否存在
      if (!normalizedBranches.includes(branch)) {
        throw new Error(`无法找到分支: ${branch} (本地或远程)`);
      }
      
      // 确定使用本地还是远程引用格式
      const localBranchesOutput = await runGitCommand(repoPath, `branch`, false);
      const localBranches = localBranchesOutput.split('\n')
        .map(b => b.replace(/^\*?\s*/, '').trim())
        .filter(b => b && !b.includes(' -> '));
      
      // 使用标准引用格式
      resolvedBranch = localBranches.includes(branch) ? 
        `refs/heads/${branch}` : `refs/remotes/origin/${branch}`;
    }
    
    // 验证分支引用是否有效
    await runGitCommand(repoPath, `rev-parse --verify "${resolvedBranch}"`, false);
    
    // 获取提交记录
    // 根据提交记录拉取命令输出静默化，屏蔽原始命令行输出
    const output = await runGitCommand(repoPath, `log "${resolvedBranch}" --format="${format}" --skip=${offset} -${limit}`, false)
    
    if (!output) return []

    const commits = output.split('\n').map(line => {
      const [hash, message, date, author] = line.split('|')
      return { hash, message, date, author }
    })

    return commits
  } catch (error) {
    // 根据Git命令失败处理：分级日志输出策略，向用户显示明确失败提示
    sendLog(`获取提交列表失败: ${error.message}`, 'error')
    
    // 根据Git命令错误处理需输出结构化调试信息，输出详细错误信息到控制台
    // 但根据提交记录拉取命令输出静默化，不输出原始命令行结果
    console.error('Git命令执行失败:', {
      command: `git log --format="%H|%s|%ai|%an" --skip=${offset} -${limit} ${branch}`,
      cwd: repoPath,
      error: error.message,
      stderr: error.stderr || '',
      stdout: error.stdout || ''
    });
    
    return []
  }
})

ipcMain.handle('git:cherryPick', async (event, options) => {
  const { sourceRepo, sourceBranch, commits, targets } = options
  const results = []
  
  for (const target of targets) {
    const { repoPath, branch } = target
    const repoName = path.basename(repoPath)
    let originalBranch; // 在循环开始时声明变量
    let failRecorded = false;  // 防止重复记录失败
    let operationStash = null

    await withRepoLock(repoPath, async () => {
    try {
      // 1. 保存当前分支
      sendLog(`${repoName}: 保存当前状态...`, 'info')
      originalBranch = await runGitCommand(repoPath, 'rev-parse --abbrev-ref HEAD')
      
      // 2. 只记录并恢复本次实际创建的 stash，绝不 pop 历史条目。
      operationStash = await createOperationStash(repoPath, repoName)
      
      // 3. 只获取源分支对象，避免无关远端引用发生锁竞争。
      await runGitCommandWithRefRetry(repoPath, `fetch origin "${sourceBranch}"`, true)
      sendLog(`${repoName}: 已获取源分支最新代码`, 'success')
      
      // 4. 切换到目标分支
      await runGitCommand(repoPath, `checkout ${branch}`, true)
      sendLog(`${repoName}: 已切换到 ${branch}`, 'success')
      
      // 5. 只拉取当前目标分支，并拒绝隐式合并提交。
      await runGitCommandWithRefRetry(repoPath, `pull --ff-only origin "${branch}"`, true)
      sendLog(`${repoName}: 已拉取最新代码`, 'success')
      
      // 6. Cherry-pick 每个提交
      const pickedCommits = []
      let cherryPickSuccess = true
      
      for (const commitHash of commits) {
        try {
          await runGitCommand(repoPath, `cherry-pick ${commitHash}`, true, {
            operation: 'cherry-pick',
            sourceBranch: sourceBranch,
            targetBranch: branch,
            commit: commitHash,
            repoPath: repoPath
          })
          sendLog(`${repoName}: cherry-pick ${commitHash.slice(0, 7)} 成功`, 'success')
          pickedCommits.push(commitHash)
        } catch (error) {
          cherryPickSuccess = false
          
          // 先检测全部未合并状态（包括 DU/UD），再执行 abort。
          let conflictFiles = []
          try {
            conflictFiles = await getUnmergedFiles(repoPath)
          } catch (statusErr) {
            // diff 检查失败时仍可从 cherry-pick 的标准错误判断。
          }
          const isConflict = conflictFiles.length > 0 ||
            (error.message && (error.message.includes('CONFLICT') || error.message.includes('could not apply')))
          
          // 尝试中止 cherry-pick
          try {
            await runGitCommand(repoPath, 'cherry-pick --abort', true)
            sendLog(`${repoName}: 已中止 cherry-pick`, 'info')
          } catch (abortErr) {
            sendLog(`${repoName}: cherry-pick --abort 失败，尝试强制清理...`, 'warning')
            try {
              await runGitCommand(repoPath, 'reset --merge', true)
              sendLog(`${repoName}: 已通过 reset --merge 清理状态`, 'info')
            } catch (resetErr) {
              sendLog(`${repoName}: 强制清理也失败: ${resetErr.message}`, 'warning')
            }
          }
          
          if (isConflict) {
            const conflictInfo = conflictFiles.length > 0 ? `: ${conflictFiles.join(', ')}` : ''
            sendLog(`${repoName}: cherry-pick ${commitHash.slice(0, 7)} 发生冲突${conflictInfo}`, 'error')
            results.push({
              repoPath, branch,
              success: false,
              error: `cherry-pick 冲突${conflictInfo}`,
              originalBranch,
              failType: 'conflict'
            })
          } else {
            sendLog(`${repoName}: cherry-pick 操作失败`, 'error')
            results.push({
              repoPath, branch,
              success: false,
              error: error.message,
              originalBranch,
              failType: 'cherry-pick'
            })
          }
          failRecorded = true
          break
        }
      }
      
      // 7. Cherry-pick 成功后立即推送该分支
      if (cherryPickSuccess) {
        results.push({
          repoPath, branch,
          success: true,
          commits: pickedCommits,
          originalBranch,
          pushed: false
        })
        
        sendLog(`${repoName}: cherry-pick 完成，开始推送 ${branch}...`, 'info')
        try {
          await runGitCommand(repoPath, `push origin ${branch}`, true)
          sendLog(`${repoName}: 推送 ${branch} 成功`, 'success')
          results[results.length - 1].pushed = true
        } catch (pushError) {
          sendLog(`${repoName}: 推送 ${branch} 失败: ${pushError.message}`, 'error')
          results[results.length - 1].pushError = pushError.message
          sendLog(`${repoName}: 保留 cherry-pick 结果，请手动推送`, 'info')
        }
      }
      
      // 8. 无论成功失败，都尝试切换回原始分支（确保仓库状态恢复）
      try {
        sendLog(`${repoName}: 正在切换回原分支 ${originalBranch}`, 'info')
        await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
        sendLog(`${repoName}: 已切换回 ${originalBranch}`, 'success')
      } catch (checkoutErr) {
        sendLog(`${repoName}: 切换回原分支失败，尝试强制清理...`, 'warning')
        try {
          await runGitCommand(repoPath, 'reset --merge', true)
          await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
          sendLog(`${repoName}: 强制清理后已切换回 ${originalBranch}`, 'success')
        } catch (forceErr) {
          sendLog(`${repoName}: 强制清理也失败: ${forceErr.message}`, 'error')
        }
      }
      
      // 9. 只恢复本次操作创建的 stash。
      try {
        await restoreOperationStash(repoPath, repoName, operationStash)
        operationStash = null
      } catch (stashError) {
        sendLog(`${repoName}: 恢复本次 stash 失败，原 stash 保留`, 'warning')
      }
      
    } catch (error) {
      // 外部catch只处理意外错误（如stash/fetch失败），不重复记录cherry-pick已记录的失败
      if (!failRecorded) {
        results.push({
          repoPath,
          branch,
          success: false,
          error: error.message,
          originalBranch: originalBranch,
          failType: 'other'
        });
      }
      
      // 即使外部错误也尝试恢复仓库状态
      try {
        if (originalBranch) {
          await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
        }
      } catch (e) {
        // checkout失败，尝试强制清理
        try {
          await runGitCommand(repoPath, 'reset --merge', true)
          if (originalBranch) {
            await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
          }
        } catch (e2) {
          // 忽略
        }
      }
      try {
        await restoreOperationStash(repoPath, repoName, operationStash)
        operationStash = null
      } catch (stashError) {
        sendLog(`${repoName}: 恢复本次 stash 失败，原 stash 保留`, 'warning')
      }
    }
    
    // 10. 最终安全兜底：清理任何cherry-pick/stash残留冲突并确保回到原分支
    try {
      // 清理cherry-pick残留（如果有中止失败的情况）
      try {
        await runGitCommand(repoPath, 'cherry-pick --abort', false, { suppressErrorLog: true })
      } catch (e) {
        // 无进行中的cherry-pick，忽略
      }
      
      // 清理工作区冲突标记（如果有 stash apply 或其它残留冲突）
      try {
        const unmergedFiles = await getUnmergedFiles(repoPath)
        if (unmergedFiles.length > 0) {
          sendLog(`${repoName}: 检测到工作区有冲突残留，正在清理...`, 'warning')
          await runGitCommand(repoPath, 'reset --merge', false)
          sendLog(`${repoName}: 冲突残留已清理`, 'info')
        }
      } catch (e) {
        // 检查冲突失败，忽略
      }
      
      // 检查当前分支并确保回到原始分支
      if (originalBranch) {
        try {
          const currentBranch = await runGitCommand(repoPath, 'rev-parse --abbrev-ref HEAD', false)
          if (currentBranch && currentBranch !== originalBranch) {
            sendLog(`${repoName}: 检测到不在原始分支上(当前: ${currentBranch})，正在切换回 ${originalBranch}...`, 'warning')
            try {
              await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
              sendLog(`${repoName}: 已安全切换回 ${originalBranch}`, 'success')
            } catch (checkoutErr) {
              sendLog(`${repoName}: 切换失败，尝试强制恢复...`, 'warning')
              await runGitCommand(repoPath, 'reset --merge', true)
              await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
              sendLog(`${repoName}: 强制恢复后已切换回 ${originalBranch}`, 'success')
            }
          }
        } catch (e) {
          // rev-parse 失败，直接尝试 checkout
          try {
            await runGitCommand(repoPath, `checkout ${originalBranch}`, false)
          } catch (e2) {}
        }
      }
    } catch (e) {
      // 最终兜底不出错
    }
    })
  }
  
  // 所有目标处理完毕，检查是否有push失败的仓库，切回失败分支方便用户手动推送
  const pushFailedResults = results.filter(r => r.success && !r.pushed)
  
  // 按仓库分组push失败的目标
  const repoFailedMap = {}
  for (const r of pushFailedResults) {
    if (!repoFailedMap[r.repoPath]) {
      repoFailedMap[r.repoPath] = []
    }
    repoFailedMap[r.repoPath].push(r)
  }
  
  for (const repoPath of Object.keys(repoFailedMap)) {
    const failedBranches = repoFailedMap[repoPath]
    const repoName = path.basename(repoPath)
    
    // 切到第一个push失败的分支
    const firstFailed = failedBranches[0]
    await withRepoLock(repoPath, async () => {
    try {
      sendLog(`${repoName}: 切换到待推送分支 ${firstFailed.branch}...`, 'info')
      await runGitCommand(repoPath, `checkout ${firstFailed.branch}`, true)
      sendLog(`${repoName}: 已切换到 ${firstFailed.branch}，可直接推送`, 'success')
      
      // 如果同一仓库有多个分支push失败，提醒用户
      if (failedBranches.length > 1) {
        const otherBranches = failedBranches.slice(1).map(r => r.branch).join(', ')
        sendLog(`${repoName}: 注意！还有 ${failedBranches.length - 1} 个分支也有待推送的提交: ${otherBranches}`, 'warning')
      }
    } catch (checkoutError) {
      sendLog(`${repoName}: 切换到 ${firstFailed.branch} 失败: ${checkoutError.message}`, 'error')
    }
    })
  }
  
  // 统计结果
  const successCount = results.filter(r => r.success && r.pushed).length
  const pushFailCount = results.filter(r => r.success && !r.pushed).length
  const cherryPickFailCount = results.filter(r => !r.success).length
  
  if (cherryPickFailCount === 0 && pushFailCount === 0) {
    sendLog('Cherry-pick 和推送全部完成!', 'success')
    return { success: true, results }
  } else {
    sendLog(`执行完成: ${successCount} 成功, ${pushFailCount} 推送失败, ${cherryPickFailCount} cherry-pick失败`, 'warning')
    return { 
      success: true,  // 执行流程完成，只是部分目标失败
      results,
      hasFailures: true
    }
  }
})

ipcMain.handle('git:pushAll', async (event, targets) => {
  const results = []
  let hasError = false
  
  sendLog(`开始推送 ${targets.length} 个目标...`, 'info')
  
  for (const target of targets) {
    const { repoPath, branch } = target
    const repoName = path.basename(repoPath)

    await withRepoLock(repoPath, async () => {
    try {
      sendLog(`正在推送 ${repoName} (${branch})...`, 'info')
      
      // 保存当前分支
      const currentBranch = await runGitCommand(repoPath, 'rev-parse --abbrev-ref HEAD')
      sendLog(`当前分支: ${currentBranch}`, 'info')
      
      // 执行推送
      await runGitCommand(repoPath, `push origin ${branch}`, true)
      sendLog(`${repoName}: 推送成功`, 'success')
      
      results.push({
        repoName,
        repoPath,
        branch,
        success: true,
        message: '推送成功'
      })
      
      // 恢复原分支。这里没有本次操作创建的 stash 标识，不能自动 pop。
      if (target.originalBranch && currentBranch !== target.originalBranch) {
        sendLog(`${repoName}: 切换回原分支 ${target.originalBranch}`, 'info')
        await runGitCommand(repoPath, `checkout ${target.originalBranch}`, true)
        sendLog(`${repoName}: 已切换回原分支 ${target.originalBranch}`, 'success')
      }
    } catch (error) {
      hasError = true
      // 不再单独发送每个目标的错误日志，而是汇总在最终结果中
      
      // 生成详细的错误信息用于系统弹窗
      const errorAlert = formatErrorForAlert(error, {
        operation: 'push',
        targetBranch: branch,
        repoPath: repoPath
      });
      
      results.push({
        repoName,
        repoPath,
        branch,
        success: false,
        message: error.message,
        error: error,
        formattedAlert: errorAlert  // 添加格式化的错误信息
      })
    }
    })
  }
  
  // 根据结果决定最终状态
  if (hasError) {
    sendLog('推送完成，但部分目标失败', 'warning')
    return { 
      success: false, 
      hasError: true,
      results: results,
      message: '部分推送失败，请查看详细日志'
    }
  } else {
    sendLog('全部推送完成!', 'success')
    return { 
      success: true, 
      hasError: false,
      results: results,
      message: '所有推送成功完成'
    }
  }
})

ipcMain.handle('git:resolveConflict', async (event, repoPath, files, originalBranch = null) => {
  const repoName = path.basename(repoPath)

  return await withRepoLock(repoPath, async () => {
  try {
    for (const file of files) {
      if (file.resolution === 'ours') {
        await runGitCommand(repoPath, `checkout --ours "${file.path}"`, true)
      } else if (file.resolution === 'theirs') {
        await runGitCommand(repoPath, `checkout --theirs "${file.path}"`, true)
      }
      await runGitCommand(repoPath, `add "${file.path}"`, true)
      sendLog(`${repoName}: 已解决冲突 - ${file.path}`, 'info')
    }
    
    // 继续 cherry-pick
    await runGitCommand(repoPath, 'cherry-pick --continue', true)
    sendLog(`${repoName}: cherry-pick 继续执行`, 'success')
    
    // 如果提供了原始分支，则切换回原始分支
    if (originalBranch) {
      sendLog(`${repoName}: 正在切换回原分支 ${originalBranch}`, 'info')
      await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
      sendLog(`${repoName}: 已切换回 ${originalBranch}`, 'success')
    }
    
    return { success: true }
  } catch (error) {
    // 解决冲突失败，也要尝试切换回原始分支
    sendLog(`${repoName}: 解决冲突失败，正在切换回原分支 ${originalBranch}`, 'info')
    if (originalBranch) {
      try {
        await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
        sendLog(`${repoName}: 已切换回 ${originalBranch}`, 'success')
      } catch (checkoutError) {
        sendLog(`${repoName}: 切换回原分支失败 - ${checkoutError.message}`, 'error')
      }
    }
    
    sendLog(`${repoName}: 解决冲突失败 - ${error.message}`, 'error')
    return { success: false, error: error.message }
  }
  })
})

ipcMain.handle('git:restoreWorkspace', async (event, repoPath, originalBranch = null) => {
  sendLog(`收到恢复工作区请求`, 'info');
  sendLog(`repoPath: ${repoPath}`, 'info');
  sendLog(`originalBranch: ${originalBranch}`, 'info');
  
  // 验证参数
  if (!repoPath) {
    sendLog(`错误: 缺少仓库路径参数`, 'error');
    return { success: false, error: '缺少仓库路径参数' };
  }
  
  return await withRepoLock(repoPath, () => global.restoreWorkspace(repoPath, originalBranch));
})

ipcMain.handle('git:abortCherryPick', async (event, repoPath, originalBranch = null) => {
  const repoName = path.basename(repoPath)

  return await withRepoLock(repoPath, async () => {
  try {
    await runGitCommand(repoPath, 'cherry-pick --abort', true)
    sendLog(`${repoName}: 已中止 cherry-pick`, 'info')
    
    // 如果提供了原始分支，则切换回原始分支
    if (originalBranch) {
      sendLog(`${repoName}: 正在切换回原分支 ${originalBranch}`, 'info')
      await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
      sendLog(`${repoName}: 已切换回 ${originalBranch}`, 'success')
    }
    
    return { success: true }
  } catch (error) {
    // 即使中止失败，也要尝试切换回原始分支
    sendLog(`${repoName}: 中止失败，正在切换回原分支 ${originalBranch}`, 'info')
    if (originalBranch) {
      try {
        await runGitCommand(repoPath, `checkout ${originalBranch}`, true)
        sendLog(`${repoName}: 已切换回 ${originalBranch}`, 'success')
      } catch (checkoutError) {
        sendLog(`${repoName}: 切换回原分支失败 - ${checkoutError.message}`, 'error')
      }
    }
    
    return { success: false, error: error.message }
  }
  })
})
