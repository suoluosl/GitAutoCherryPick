# Git操作API

<cite>
**本文档引用的文件**
- [main.js](file://main.js)
- [preload.js](file://preload.js)
- [renderer.js](file://renderer.js)
- [index.html](file://index.html)
- [styles.css](file://styles.css)
- [package.json](file://package.json)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排除指南](#故障排除指南)
9. [结论](#结论)

## 简介
本文件为 GitAutoCherryPick 应用的 Git 操作 API 参考文档，聚焦以下核心接口：
- git:getBranches
- git:getCommits
- git:cherryPick
- git:pushAll
- git:resolveConflict
- git:abortCherryPick
- git:restoreWorkspace

文档涵盖参数类型与约束、返回值结构、错误处理机制、调用示例、内部流程、并发控制、性能与最佳实践，以及集成与排障建议。该应用基于 Electron，通过 IPC 在主进程执行 Git 命令，并将结果返回渲染进程。

## 项目结构
- 主进程负责 Git 命令执行、错误格式化与全局工作区恢复逻辑
- 预加载脚本暴露安全的 API 给渲染进程
- 渲染进程负责 UI 交互、状态管理与调用主进程 API
- HTML/CSS 提供界面与模态框、日志区域等

```mermaid
graph TB
UI["渲染进程<br/>renderer.js"] --> API["预加载桥接<br/>preload.js"]
API --> Main["主进程<br/>main.js"]
Main --> Git["系统Git命令"]
Main --> Log["日志系统<br/>sendLog()"]
```

图表来源
- [renderer.js](file://renderer.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [main.js](file://main.js#L110-L148)

章节来源
- [main.js](file://main.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [renderer.js](file://renderer.js#L1-L120)
- [index.html](file://index.html#L1-L120)
- [styles.css](file://styles.css#L1-L120)

## 核心组件
- 主进程 Git 命令执行器：封装异步/同步 Git 命令执行、日志输出与错误上下文构建
- 错误格式化器：将 Git 错误标准化为用户可读的弹窗信息，区分冲突与普通错误
- 工作区恢复器：统一清理工作区、中止 cherry-pick、恢复 stash 与分支
- 预加载桥接：通过 contextBridge.exposeInMainWorld 暴露安全 API
- 渲染进程：状态管理、UI 交互、调用主进程 API 并展示日志

章节来源
- [main.js](file://main.js#L110-L148)
- [main.js](file://main.js#L150-L313)
- [main.js](file://main.js#L315-L430)
- [preload.js](file://preload.js#L1-L27)
- [renderer.js](file://renderer.js#L1-L120)

## 架构总览
IPC 调用链路如下：
- 渲染进程调用 window.electronAPI.<api>(...)，通过 ipcRenderer.invoke
- 主进程 ipcMain.handle 接收请求，执行 Git 命令并返回结构化结果
- 主进程 sendLog 将命令与结果写入日志通道，渲染进程订阅并展示

```mermaid
sequenceDiagram
participant R as "渲染进程<br/>renderer.js"
participant P as "预加载桥接<br/>preload.js"
participant M as "主进程<br/>main.js"
participant G as "Git命令"
participant L as "日志系统"
R->>P : 调用 electronAPI.git : getCommits(...)
P->>M : ipcRenderer.invoke("git : getCommits", ...)
M->>M : runGitCommand(repoPath, "log ...")
M->>G : 执行 git log ...
G-->>M : stdout/stderr
M->>L : sendLog("执行命令/结果/错误")
M-->>P : 返回结构化结果
P-->>R : Promise.resolve(result)
```

图表来源
- [renderer.js](file://renderer.js#L644-L667)
- [preload.js](file://preload.js#L13-L16)
- [main.js](file://main.js#L641-L718)

章节来源
- [renderer.js](file://renderer.js#L644-L667)
- [preload.js](file://preload.js#L13-L16)
- [main.js](file://main.js#L641-L718)

## 详细组件分析

### git:getBranches
- 功能：获取仓库的本地与远程分支列表，去重并规范化名称
- 参数
  - repoPath: 字符串，仓库根路径（必填）
- 返回值
  - 成功：字符串数组，分支名列表
  - 失败：空数组
- 内部流程
  - 异步尝试执行 fetch --prune（不阻塞）
  - 并行获取本地分支与远程分支输出
  - 规范化远程分支名（去除 origin/ 前缀）
  - 合并本地与远程分支，去重；排除 HEAD、ugit-stash 分支
- 错误处理
  - 任何异常均捕获并返回空数组，不抛出错误
- 性能与并发
  - fetch 采用异步非阻塞方式，等待短时间后继续
  - 并行获取本地/远程分支，减少等待
- 使用限制
  - 需确保 repoPath 指向有效 Git 仓库
- 示例
  - 成功：["main","feature-a","origin/main"]
  - 失败：[]

章节来源
- [main.js](file://main.js#L553-L627)
- [preload.js](file://preload.js#L14-L14)
- [renderer.js](file://renderer.js#L264-L277)

### git:getCommits
- 功能：按分支获取提交历史，支持分页（limit/offset）
- 参数
  - repoPath: 字符串，仓库根路径（必填）
  - branch: 字符串，分支名或引用（必填）
  - limit: 整数，每页数量，默认 50（可选）
  - offset: 整数，偏移量，默认 0（可选）
- 返回值
  - 成功：数组，元素为对象，包含 hash、message、date、author
  - 失败：空数组
- 内部流程
  - 验证分支存在性（本地或远程），必要时转换为标准引用格式 refs/heads/<branch> 或 refs/remotes/origin/<branch>
  - 执行 git log --format="%H|%s|%ai|%an" --skip=<offset> -<limit>
  - 解析输出为结构化数组
- 错误处理
  - 分支不存在或引用无效时抛错并返回空数组
  - 输出静默化，仅记录结构化调试信息到控制台
- 使用限制
  - branch 必须存在于本地或远程仓库
- 示例
  - 成功：[{hash:"abc123...",message:"feat: ...",date:"2025-01-01T00:00:00Z",author:"Alice"}]
  - 失败：[]

章节来源
- [main.js](file://main.js#L641-L718)
- [preload.js](file://preload.js#L15-L15)
- [renderer.js](file://renderer.js#L644-L667)

### git:cherryPick
- 功能：对多个目标仓库批量执行 cherry-pick 指定提交
- 参数
  - options: 对象
    - sourceRepo: 字符串，源仓库路径（必填）
    - sourceBranch: 字符串，源分支名（必填）
    - commits: 字符串数组，提交哈希列表（必填）
    - targets: 数组，目标项数组，每项含 repoPath、branch（必填）
- 返回值
  - 成功：{success:true,results:[{repoPath,branch,success:true,commits,originalBranch}]}
  - 部分失败：{success:false,results:[...],error:string,formattedAlerts:[...]}
  - 冲突：{success:false,conflict:true,repoPath,branch,commit,conflictFiles,originalBranch,errorAlert}
- 内部流程
  - 保存当前分支与 stash
  - fetch/pull 目标分支，逐个提交执行 cherry-pick
  - 若发生冲突，检测工作区状态，提取冲突文件列表，返回冲突结果
  - 成功后切换回原分支并恢复 stash
- 错误处理
  - 冲突：通过 formatErrorForAlert 生成用户友好弹窗文本
  - 其他错误：记录并汇总返回
- 并发控制
  - targets 逐个目标串行执行，避免多仓库并发导致状态混乱
- 使用限制
  - 源分支与目标分支必须存在
  - 建议先在目标分支执行一次 fetch/pull，降低冲突概率
- 示例
  - 成功：{success:true,results:[{repoPath:"/path",branch:"main",success:true,commits:["abc123..."],originalBranch:"feature-a"}]}
  - 冲突：{success:false,conflict:true,repoPath:"/path",branch:"main",commit:"abc123...",conflictFiles:["a.txt","b.js"],originalBranch:"feature-a",errorAlert:"冲突文件: a.txt,b.js"}

章节来源
- [main.js](file://main.js#L720-L889)
- [main.js](file://main.js#L150-L313)
- [preload.js](file://preload.js#L16-L16)
- [renderer.js](file://renderer.js#L529-L549)

### git:pushAll
- 功能：将各目标仓库的变更推送至 origin
- 参数
  - targets: 数组，每项含 repoPath、branch（必填）
  - 可选：originalBranch（用于恢复原分支）
- 返回值
  - 成功：{success:true,hasError:false,results:[...],message:"所有推送成功完成"}
  - 部分失败：{success:false,hasError:true,results:[...],message:"部分推送失败，请查看详细日志"}
- 内部流程
  - 保存当前分支，执行 push origin <branch>
  - 如目标项包含 originalBranch，执行 checkout 回原分支并恢复 stash
- 错误处理
  - 每个目标独立错误，最终汇总返回
  - 生成用户友好弹窗文本
- 使用限制
  - 需具备推送权限与正确上游配置
- 示例
  - 成功：{success:true,results:[{repoName:"RepoA",repoPath:"/path/A",branch:"main",success:true,message:"推送成功"}]}

章节来源
- [main.js](file://main.js#L891-L972)
- [preload.js](file://preload.js#L17-L17)
- [renderer.js](file://renderer.js#L264-L277)

### git:resolveConflict
- 功能：根据用户选择的“使用 ours/their”策略解决冲突并继续 cherry-pick
- 参数
  - repoPath: 字符串（必填）
  - files: 数组，每项含 path 和 resolution（ours/theirs）（必填）
  - originalBranch: 字符串（可选）
- 返回值
  - 成功：{success:true}
  - 失败：{success:false,error:string}
- 内部流程
  - 依据 resolution 选择 --ours/--theirs 并 add
  - 执行 cherry-pick --continue
  - 可选：切换回 originalBranch
- 错误处理
  - 失败时仍尝试切换回原分支
- 使用限制
  - 需处于 cherry-pick 冲突状态
- 示例
  - 成功：{success:true}
  - 失败：{success:false,error:"..."}

章节来源
- [main.js](file://main.js#L974-L1015)
- [preload.js](file://preload.js#L18-L18)

### git:abortCherryPick
- 功能：中止当前 cherry-pick 操作并可选切换回原分支
- 参数
  - repoPath: 字符串（必填）
  - originalBranch: 字符串（可选）
- 返回值
  - 成功：{success:true}
  - 失败：{success:false,error:string}
- 内部流程
  - 执行 git cherry-pick --abort
  - 可选：切换回 originalBranch
- 错误处理
  - 失败时仍尝试切换回原分支
- 使用限制
  - 需处于 cherry-pick 冲突或进行中状态
- 示例
  - 成功：{success:true}
  - 失败：{success:false,error:"..."}

章节来源
- [main.js](file://main.js#L1031-L1060)
- [preload.js](file://preload.js#L19-L19)

### git:restoreWorkspace
- 功能：恢复工作区状态，清理冲突、中止 cherry-pick、恢复 stash 与分支
- 参数
  - repoPath: 字符串（必填）
  - originalBranch: 字符串（可选）
- 返回值
  - 成功：{success:true}
  - 失败：{success:false,error:string}
- 内部流程
  - 中止 cherry-pick（若存在）
  - reset --mixed HEAD、checkout . 清理工作区
  - 备用方法：逐个 checkout HEAD -- "<file>"
  - 切换回 originalBranch
  - 安全恢复 stash（仅在工作区干净时）
- 错误处理
  - 失败时记录详细错误与堆栈
- 使用限制
  - 需确保 repoPath 存在且为 Git 仓库
- 示例
  - 成功：{success:true}
  - 失败：{success:false,error:"缺少仓库路径参数"}

章节来源
- [main.js](file://main.js#L315-L430)
- [main.js](file://main.js#L1017-L1029)
- [preload.js](file://preload.js#L20-L20)

## 依赖关系分析
- 渲染进程依赖预加载桥接暴露的 API 名称与签名
- 预加载桥接依赖主进程 ipcMain.handle 的具体实现
- 主进程依赖 Node child_process.exec/execSync 与 fs 模块执行 Git 命令与文件操作
- 日志系统贯穿渲染与主进程，统一输出格式

```mermaid
graph LR
Renderer["renderer.js"] --> Preload["preload.js"]
Preload --> Main["main.js"]
Main --> ChildProc["child_process"]
Main --> FS["fs"]
Main --> LogSys["日志系统"]
```

图表来源
- [renderer.js](file://renderer.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [main.js](file://main.js#L1-L120)

章节来源
- [renderer.js](file://renderer.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [main.js](file://main.js#L1-L120)

## 性能考量
- 分支获取
  - fetch 采用异步非阻塞，等待短时间后继续，避免阻塞 UI
  - 并行获取本地/远程分支，减少等待
- 提交获取
  - 使用 --skip 与 -N 实现分页，避免一次性加载过多提交
  - 输出静默化，仅记录结构化调试信息
- cherry-pick
  - 目标仓库串行执行，避免并发导致的状态竞争
  - 每个提交执行一次 cherry-pick，冲突时立即停止并返回
- 推送
  - 目标仓库串行执行，失败时汇总错误
- 日志
  - 仅在需要时输出 stdout，避免大量日志影响性能

[本节为通用性能讨论，不直接分析具体文件]

## 故障排除指南
- 常见错误类型
  - 冲突：cherry-pick 过程中出现 UU/AA/DD 等状态
  - 权限/上游：推送失败（无权限或上游未设置）
  - 参数缺失：repoPath 为空
- 错误格式化
  - formatErrorForAlert 会提取冲突文件、操作上下文并生成用户友好提示
- 恢复策略
  - 使用 git:abortCherryPick 中止 cherry-pick
  - 使用 git:resolveConflict 应用 ours/theirs 并继续
  - 使用 git:restoreWorkspace 清理工作区并恢复分支
- 日志定位
  - 渲染进程订阅日志通道，查看执行命令与错误详情
  - 主进程 sendLog 输出详细上下文（命令、cwd、stderr、stdout）

章节来源
- [main.js](file://main.js#L150-L313)
- [main.js](file://main.js#L720-L889)
- [main.js](file://main.js#L974-L1060)
- [main.js](file://main.js#L315-L430)

## 结论
本 Git 操作 API 以 Electron IPC 为核心，围绕 Git 命令封装了分支、提交、拣选、推送与冲突处理能力。通过严格的错误格式化与工作区恢复机制，提升了自动化与可用性。建议在生产使用中：
- 明确参数约束与返回结构
- 在目标分支执行 fetch/pull 降低冲突
- 使用冲突处理与恢复 API 快速止损
- 关注日志输出，结合错误格式化信息快速定位问题