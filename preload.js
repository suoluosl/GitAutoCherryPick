const { contextBridge, ipcRenderer } = require('electron')

// 暴露安全的 API 给渲染进程
contextBridge.exposeInMainWorld('electronAPI', {
  // 窗口控制
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  setWindowSize: (width, height) => ipcRenderer.invoke('window:setSize', width, height),
  
  // 应用信息
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),
  
  // 文件夹选择
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  
  // Git 操作
  getBranches: (repoPath) => ipcRenderer.invoke('git:getBranches', repoPath),
  getCommits: (repoPath, branch, limit = 50, offset = 0) => ipcRenderer.invoke('git:getCommits', repoPath, branch, limit, offset),
  executeCherryPick: (options) => ipcRenderer.invoke('git:cherryPick', options),
  pushAll: (targets) => ipcRenderer.invoke('git:pushAll', targets),
  resolveConflict: (repoPath, files, originalBranch) => ipcRenderer.invoke('git:resolveConflict', repoPath, files, originalBranch),
  abortCherryPick: (repoPath, originalBranch) => ipcRenderer.invoke('git:abortCherryPick', repoPath, originalBranch),
  restoreWorkspace: (repoPath, originalBranch) => ipcRenderer.invoke('git:restoreWorkspace', repoPath, originalBranch),
  
  // 日志监听
  onLog: (callback) => {
    ipcRenderer.on('log', (event, data) => callback(event, data))
  }
})
