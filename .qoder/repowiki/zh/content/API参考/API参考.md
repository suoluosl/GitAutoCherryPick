# API参考

<cite>
**本文档引用的文件**
- [main.js](file://main.js)
- [preload.js](file://preload.js)
- [renderer.js](file://renderer.js)
- [package.json](file://package.json)
- [index.html](file://index.html)
- [styles.css](file://styles.css)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)
10. [附录](#附录)

## 简介
本文件为 GitAutoCherryPick 应用的 IPC API 参考文档，面向希望集成或扩展该 Electron 应用的第三方开发者与内部团队。文档覆盖以下核心 IPC 接口：
- git:getBranches
- git:getCommits
- git:cherryPick
- git:pushAll
- git:resolveConflict
- git:abortCherryPick
- git:restoreWorkspace

同时，文档提供各接口的参数说明、返回值格式、错误处理机制、使用示例、最佳实践、设计原则与数据类型规范，并给出请求/响应示例与典型调用流程图。此外，还包含版本管理、向后兼容性与废弃功能迁移建议。

## 项目结构
应用采用 Electron 主进程与渲染进程分离的架构，通过 preload 桥接暴露受控的 API 给渲染进程。核心文件职责如下：
- main.js：主进程，负责窗口生命周期、对话框、日志、Git 命令执行与 IPC 注册。
- preload.js：通过 contextBridge 暴露安全 API 至渲染进程。
- renderer.js：渲染进程，负责 UI 交互、状态管理、调用 preload 暴露的 API 并处理结果。
- package.json：应用元数据与构建配置。
- index.html：应用入口页面与模态框结构。
- styles.css：应用样式与日志区域交互。

```mermaid
graph TB
subgraph "渲染进程"
R["renderer.js"]
UI["index.html<br/>UI与模态框"]
CSS["styles.css"]
end
subgraph "预加载层"
P["preload.js<br/>contextBridge 暴露API"]
end
subgraph "主进程"
M["main.js<br/>ipcMain.handle注册<br/>Git命令执行"]
end
UI --> R
CSS --> R
R --> P
P --> M
```

图表来源
- [main.js](file://main.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [renderer.js](file://renderer.js#L1-L120)
- [index.html](file://index.html#L1-L60)

章节来源
- [main.js](file://main.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [renderer.js](file://renderer.js#L1-L120)
- [package.json](file://package.json#L1-L81)
- [index.html](file://index.html#L1-L60)
- [styles.css](file://styles.css#L1-L60)

## 核心组件
- 主进程 Git 命令执行器：封装子进程调用、日志输出、错误上下文构建与统一错误格式化。
- 预加载桥接层：通过 contextBridge.exposeInMainWorld 暴露安全 API，限定调用方仅能通过指定方法访问。
- 渲染进程控制器：负责 UI 状态、事件绑定、调用 preload API、处理结果与错误弹窗。

章节来源
- [main.js](file://main.js#L96-L148)
- [preload.js](file://preload.js#L4-L26)
- [renderer.js](file://renderer.js#L1-L120)

## 架构总览
IPC 调用链路：渲染进程调用 preload 暴露的方法，主进程通过 ipcMain.handle 实现对应业务逻辑，返回结构化结果；错误通过统一格式化函数转换为用户可读提示。

```mermaid
sequenceDiagram
participant UI as "渲染进程<br/>renderer.js"
participant Bridge as "预加载桥接<br/>preload.js"
participant Main as "主进程<br/>main.js"
participant Git as "Git命令执行器<br/>runGitCommand"
UI->>Bridge : 调用 electronAPI.getBranches(repoPath)
Bridge->>Main : ipcRenderer.invoke("git : getBranches", repoPath)
Main->>Git : runGitCommand(repoPath, "branch", silent=true)
Git-->>Main : 分支列表或错误上下文
Main-->>Bridge : 返回结果或抛出错误
Bridge-->>UI : Promise.resolve(result)
```

图表来源
- [preload.js](file://preload.js#L14-L15)
- [main.js](file://main.js#L615-L625)
- [main.js](file://main.js#L110-L148)

章节来源
- [preload.js](file://preload.js#L4-L26)
- [main.js](file://main.js#L615-L625)
- [main.js](file://main.js#L110-L148)

## 详细组件分析

### git:getBranches
- 功能：获取指定仓库的本地与远程分支列表，去除无效条目与特殊分支，合并去重后返回。
- 请求
  - 方法：ipcRenderer.invoke("git:getBranches", repoPath)
  - 参数
    - repoPath: 字符串，本地仓库路径
- 返回
  - 成功：字符串数组，包含去重后的分支名
  - 失败：空数组 []
- 错误处理
  - 统一捕获并记录日志，返回空数组
- 使用示例
  - 渲染进程：await window.electronAPI.getBranches(repoPath)
  - 结果：["main","feature-a","origin/main","origin/dev"]

章节来源
- [preload.js](file://preload.js#L14-L15)
- [main.js](file://main.js#L615-L625)
- [main.js](file://main.js#L553-L613)

### git:getCommits
- 功能：按分支获取提交历史，支持分页（limit/offset），返回标准化的提交信息。
- 请求
  - 方法：ipcRenderer.invoke("git:getCommits", repoPath, branch, limit=50, offset=0)
  - 参数
    - repoPath: 字符串，本地仓库路径
    - branch: 字符串，分支名或引用（如 refs/heads/<branch> 或 refs/remotes/origin/<branch>）
    - limit: 整数，每页数量，默认 50
    - offset: 整数，偏移量，默认 0
- 返回
  - 成功：数组，元素为对象，包含
    - hash: 字符串，提交哈希
    - message: 字符串，提交信息
    - date: 字符串，ISO 时间
    - author: 字符串，作者
  - 失败：空数组 []
- 错误处理
  - 若分支不存在或引用无效，记录错误并返回空数组
  - 输出结构化日志，不回显原始命令输出
- 使用示例
  - 渲染进程：await window.electronAPI.getCommits(repoPath, "main", 50, 0)

章节来源
- [preload.js](file://preload.js#L15-L16)
- [main.js](file://main.js#L627-L704)
- [main.js](file://main.js#L629-L678)

### git:cherryPick
- 功能：对目标仓库逐一执行 cherry-pick，自动 stash 当前工作区、fetch/pull、切换分支、执行 cherry-pick，并处理冲突与错误。
- 请求
  - 方法：ipcRenderer.invoke("git:cherryPick", options)
  - 参数 options
    - sourceRepo: 字符串，源仓库路径
    - sourceBranch: 字符串，源分支名
    - commits: 字符串数组，要拣选的提交哈希列表
    - targets: 数组，目标仓库与分支列表，元素形如 { repoPath, branch }
- 返回
  - 成功：对象
    - success: 布尔，整体是否成功
    - results: 数组，每个目标的结果对象
      - repoPath: 字符串
      - branch: 字符串
      - success: 布尔
      - commits: 字符串数组，成功拣选的提交哈希
      - originalBranch: 字符串，原始分支名
  - 失败：
    - 若发生冲突：返回对象包含
      - success: false
      - conflict: true
      - repoPath, branch, commit, conflictFiles, originalBranch, errorAlert
    - 若其他错误：返回对象包含
      - success: false
      - results: 数组，每个目标包含 success=false 与 error/formattedAlert
      - formattedAlerts: 数组（若存在）
- 错误处理
  - 冲突检测：通过 git status --porcelain 判断 UU/AA/DD 等状态
  - 统一格式化错误：调用 formatErrorForAlert 生成用户可读提示
  - 恢复工作区：调用 git:restoreWorkspace 或 git:abortCherryPick
- 使用示例
  - 渲染进程：await window.electronAPI.executeCherryPick(options)

章节来源
- [preload.js](file://preload.js#L16-L16)
- [main.js](file://main.js#L706-L875)
- [main.js](file://main.js#L708-L851)
- [main.js](file://main.js#L150-L313)

### git:pushAll
- 功能：将每个目标仓库的当前分支推送至 origin。
- 请求
  - 方法：ipcRenderer.invoke("git:pushAll", targets)
  - 参数
    - targets: 数组，元素形如 { repoPath, branch }，可包含 originalBranch
- 返回
  - 成功：对象
    - success: true
    - hasError: false
    - results: 数组，每个目标包含 { repoName, repoPath, branch, success: true, message }
    - message: 字符串，汇总信息
  - 失败：对象
    - success: false
    - hasError: true
    - results: 数组，每个目标包含 { success: false, message, error, formattedAlert }
    - message: 字符串，汇总信息
- 错误处理
  - 统一格式化错误：调用 formatErrorForAlert
  - 恢复原分支与 stash（若存在）
- 使用示例
  - 渲染进程：await window.electronAPI.pushAll(targets)

章节来源
- [preload.js](file://preload.js#L17-L17)
- [main.js](file://main.js#L877-L958)
- [main.js](file://main.js#L921-L936)

### git:resolveConflict
- 功能：根据用户选择的“使用 ours/theirs”策略解决冲突文件，随后继续 cherry-pick。
- 请求
  - 方法：ipcRenderer.invoke("git:resolveConflict", repoPath, files, originalBranch?)
  - 参数
    - repoPath: 字符串
    - files: 数组，元素形如 { path, resolution: "ours"|"theirs" }
    - originalBranch: 字符串（可选）
- 返回
  - 成功：{ success: true }
  - 失败：{ success: false, error: 字符串 }
- 错误处理
  - 若失败，仍尝试切回 originalBranch（若提供）
- 使用示例
  - 渲染进程：await window.electronAPI.resolveConflict(repoPath, files, originalBranch)

章节来源
- [preload.js](file://preload.js#L18-L18)
- [main.js](file://main.js#L960-L1001)
- [main.js](file://main.js#L964-L976)

### git:abortCherryPick
- 功能：中止当前 cherry-pick 操作，可选切回 originalBranch。
- 请求
  - 方法：ipcRenderer.invoke("git:abortCherryPick", repoPath, originalBranch?)
  - 参数
    - repoPath: 字符串
    - originalBranch: 字符串（可选）
- 返回
  - 成功：{ success: true }
  - 失败：{ success: false, error: 字符串 }
- 错误处理
  - 若失败，仍尝试切回 originalBranch（若提供）
- 使用示例
  - 渲染进程：await window.electronAPI.abortCherryPick(repoPath, originalBranch)

章节来源
- [preload.js](file://preload.js#L19-L19)
- [main.js](file://main.js#L1017-L1046)
- [main.js](file://main.js#L1020-L1029)

### git:restoreWorkspace
- 功能：恢复工作区到执行前状态，中止 cherry-pick、清理工作区、可选恢复 stash 并切回 originalBranch。
- 请求
  - 方法：ipcRenderer.invoke("git:restoreWorkspace", repoPath, originalBranch?)
  - 参数
    - repoPath: 字符串
    - originalBranch: 字符串（可选）
- 返回
  - 成功：{ success: true }
  - 失败：{ success: false, error: 字符串 }
- 错误处理
  - 参数校验：缺失 repoPath 时返回错误
  - 逐步清理与回退，尽量保证安全
- 使用示例
  - 渲染进程：await window.electronAPI.restoreWorkspace(repoPath, originalBranch)

章节来源
- [preload.js](file://preload.js#L20-L20)
- [main.js](file://main.js#L1003-L1015)
- [main.js](file://main.js#L316-L430)

## 依赖关系分析
- 渲染进程依赖 preload 暴露的 API 名称与签名，主进程严格实现 ipcMain.handle 对应方法。
- 主进程依赖 Node child_process 执行 Git 命令，依赖 fs/path 进行文件系统操作。
- 错误处理依赖统一的格式化函数与日志通道，确保用户可读提示与调试信息分离。

```mermaid
graph LR
Renderer["renderer.js"] --> Preload["preload.js"]
Preload --> Main["main.js"]
Main --> ChildProc["child_process.exec/execSync"]
Main --> FS["fs/path"]
Main --> Log["sendLog/formatErrorForAlert"]
```

图表来源
- [renderer.js](file://renderer.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [main.js](file://main.js#L1-L60)
- [main.js](file://main.js#L110-L148)

章节来源
- [renderer.js](file://renderer.js#L1-L120)
- [preload.js](file://preload.js#L1-L27)
- [main.js](file://main.js#L1-L60)

## 性能考量
- 分页加载：git:getCommits 支持 limit/offset，避免一次性加载大量提交导致 UI 卡顿。
- 异步执行：Git 命令异步执行，避免阻塞主线程。
- 日志输出：命令执行日志与结果日志分离，减少冗余输出。
- 冲突检测：通过 status 简单判断冲突文件，避免复杂解析开销。

[本节为通用指导，不直接分析具体文件]

## 故障排查指南
- 常见错误类型
  - 冲突：cherry-pick 检测到 UU/AA/DD 等状态，返回 conflict 与 conflictFiles
  - 权限/网络：push 失败，返回 formattedAlert 与错误详情
  - 参数缺失：restoreWorkspace 缺少 repoPath，返回错误
- 日志定位
  - 渲染进程日志区域可查看详细错误与命令输出
  - 主进程日志通过 sendLog 输出，包含命令、cwd、stderr/stdout
- 建议流程
  - 冲突：使用 resolveConflict 或 abortCherryPick，再调用 restoreWorkspace
  - 推送失败：查看 formattedAlert，使用 UGit 手动推送
  - 一般错误：根据错误提示修正后重试

章节来源
- [main.js](file://main.js#L150-L313)
- [main.js](file://main.js#L750-L781)
- [renderer.js](file://renderer.js#L1034-L1131)
- [renderer.js](file://renderer.js#L1160-L1200)

## 结论
本 API 参考文档梳理了 GitAutoCherryPick 的核心 IPC 接口，明确了参数、返回值、错误处理与使用流程。建议集成方遵循统一的错误处理与日志规范，合理使用分页与异步调用，确保在复杂场景下的稳定性与可维护性。

[本节为总结性内容，不直接分析具体文件]

## 附录

### API 设计原则与命名约定
- 命名：统一使用 git:<action> 命名空间，语义清晰、与 Git 操作一一对应。
- 参数：尽量使用简单类型与结构化对象，避免隐式转换。
- 返回：统一返回对象，包含 success 字段与结构化数据；错误时提供 formattedAlert 与 error 字段。
- 错误：区分业务错误与系统错误，冲突场景提供 conflictFiles 与 originalBranch 以便恢复。

[本节为通用原则，不直接分析具体文件]

### 数据类型规范
- 字符串：路径、分支名、提交哈希、作者、消息、时间等
- 数组：分支列表、提交列表、目标列表、冲突文件列表
- 对象：请求参数 options、返回结果 results、错误对象

[本节为通用规范，不直接分析具体文件]

### 版本管理与兼容性
- 版本：应用版本为 1.0.0（package.json）
- 兼容性：Electron 28，构建目标 Windows/Mac/Linux 可执行包
- 迁移建议：新增 API 时保持现有接口不变，提供迁移指引与降级策略

章节来源
- [package.json](file://package.json#L1-L81)

### 请求/响应示例（文本描述）
- git:getBranches
  - 请求：invoke("git:getBranches", "/path/to/repo")
  - 响应：["main","feature-a","origin/main"]
- git:getCommits
  - 请求：invoke("git:getCommits", "/path/to/repo", "main", 50, 0)
  - 响应：[{ hash, message, date, author }, ...]
- git:cherryPick
  - 请求：invoke("git:cherryPick", { sourceRepo, sourceBranch, commits:[], targets:[{repoPath,branch}] })
  - 成功响应：{ success:true, results:[{repoPath,branch,success:true,commits:[],originalBranch}] }
  - 冲突响应：{ success:false, conflict:true, repoPath, branch, commit, conflictFiles:[], originalBranch, errorAlert }
- git:pushAll
  - 请求：invoke("git:pushAll", [{ repoPath, branch }])
  - 成功响应：{ success:true, hasError:false, results:[], message:"..." }
  - 失败响应：{ success:false, hasError:true, results:[{success:false,formattedAlert}], message:"..." }
- git:resolveConflict
  - 请求：invoke("git:resolveConflict", repoPath, [{ path, resolution:"ours"|"theirs" }], originalBranch?)
  - 响应：{ success:true } 或 { success:false, error:"..." }
- git:abortCherryPick
  - 请求：invoke("git:abortCherryPick", repoPath, originalBranch?)
  - 响应：{ success:true } 或 { success:false, error:"..." }
- git:restoreWorkspace
  - 请求：invoke("git:restoreWorkspace", repoPath, originalBranch?)
  - 响应：{ success:true } 或 { success:false, error:"..." }

[本节为示例描述，不直接分析具体文件]

### 典型调用流程图

#### Cherry-pick 流程（含冲突处理）
```mermaid
flowchart TD
Start(["开始"]) --> GetBranches["获取分支列表"]
GetBranches --> GetCommits["获取提交列表"]
GetCommits --> ExecCP["执行 cherry-pick"]
ExecCP --> Status{"是否冲突?"}
Status --> |否| Push["推送所有目标"]
Status --> |是| Resolve["解决冲突并继续"]
Resolve --> Continue{"继续成功?"}
Continue --> |是| Push
Continue --> |否| Abort["中止并恢复工作区"]
Push --> Done(["完成"])
Abort --> Done
```

图表来源
- [main.js](file://main.js#L706-L875)
- [main.js](file://main.js#L960-L1001)
- [main.js](file://main.js#L1017-L1046)

#### 推送流程（含错误处理）
```mermaid
flowchart TD
Start(["开始推送"]) --> ForEach["遍历目标"]
ForEach --> PushOne["推送单个目标"]
PushOne --> Ok{"推送成功?"}
Ok --> |是| Next["下一个目标"]
Ok --> |否| FormatErr["格式化错误并记录"]
FormatErr --> Next
Next --> Done(["汇总结果"])
```

图表来源
- [main.js](file://main.js#L877-L958)