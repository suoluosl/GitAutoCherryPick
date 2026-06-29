# Cherry-pick执行流程

<cite>
**本文档引用的文件**
- [main.js](file://main.js)
- [renderer.js](file://renderer.js)
- [preload.js](file://preload.js)
- [index.html](file://index.html)
- [styles.css](file://styles.css)
- [package.json](file://package.json)
</cite>

## 更新摘要
**变更内容**
- 更新了git:cherryPick主流程，实现原子化处理每个目标仓库
- 新增立即推送机制，在每个目标的cherry-pick完成后立即推送
- 改进冲突检测和恢复机制，增强工作区恢复功能
- 优化错误处理和用户交互流程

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
本文件面向GitAutoCherryPick项目中git:cherryPick接口的完整执行流程，重点阐述以下方面：
- 工作区保存与恢复机制（stash）
- 分支切换与代码获取流程
- 提交拣选（cherry-pick）的逐个执行与冲突检测
- 冲突识别、错误信息格式化与用户交互
- 错误处理与恢复策略（自动恢复工作区、中止cherry-pick）
- 性能优化与用户体验改进建议

该文档既适合开发者深入理解实现细节，也适合普通用户把握操作流程与注意事项。

## 项目结构
项目采用Electron桌面应用架构，分为主进程（main.js）、渲染进程（renderer.js）、预加载桥接（preload.js）与UI界面（index.html、styles.css）。核心的git:cherryPick执行逻辑位于主进程，渲染进程负责用户交互与日志展示，preload.js暴露安全的IPC接口给渲染进程。

```mermaid
graph TB
subgraph "渲染进程"
UI["UI界面<br/>index.html"]
R["渲染进程逻辑<br/>renderer.js"]
CSS["样式<br/>styles.css"]
end
subgraph "预加载桥接"
P["预加载脚本<br/>preload.js"]
end
subgraph "主进程"
M["主进程逻辑<br/>main.js"]
GIT["Git命令执行<br/>runGitCommand()"]
STASH["工作区恢复<br/>restoreWorkspace()"]
END["立即推送<br/>pushAll()"]
end
UI --> R
CSS --> R
R --> P
P --> M
M --> GIT
M --> STASH
M --> END
```

**图表来源**
- [main.js:1-1158](file://main.js#L1-L1158)
- [renderer.js:1-1985](file://renderer.js#L1-L1985)
- [preload.js:1-30](file://preload.js#L1-L30)
- [index.html:1-353](file://index.html#L1-L353)
- [styles.css:1-929](file://styles.css#L1-L929)

**章节来源**
- [main.js:1-1158](file://main.js#L1-L1158)
- [renderer.js:1-1985](file://renderer.js#L1-L1985)
- [preload.js:1-30](file://preload.js#L1-L30)
- [index.html:1-353](file://index.html#L1-L353)
- [styles.css:1-929](file://styles.css#L1-L929)

## 核心组件
- git:cherryPick主进程处理器：负责保存工作区、获取最新代码、切换分支、逐个执行cherry-pick、立即推送、冲突检测与结果返回。
- 工作区恢复函数restoreWorkspace：在冲突或错误时自动清理工作区、中止cherry-pick、切换回原始分支、安全恢复stash。
- 错误格式化函数formatErrorForAlert：统一格式化错误信息，区分冲突与非冲突场景，增强可读性。
- 渲染进程executeCherryPick：发起IPC调用，处理返回结果，弹出冲突或错误对话框，引导用户恢复工作区或继续操作。
- IPC桥接：preload.js暴露安全API，供渲染进程调用主进程能力。

**章节来源**
- [main.js:725-986](file://main.js#L725-L986)
- [main.js:315-430](file://main.js#L315-L430)
- [main.js:150-313](file://main.js#L150-L313)
- [renderer.js:1023-1133](file://renderer.js#L1023-L1133)
- [preload.js:4-29](file://preload.js#L4-L29)

## 架构总览
git:cherryPick执行流程由"保存工作区→获取最新代码→切换分支→拉取代码→逐个拣选→立即推送→冲突检测→结果返回"构成；若发生冲突，主进程返回包含冲突文件列表与原始分支信息的结果，渲染进程弹出自定义对话框，允许用户恢复工作区或保留当前状态。

```mermaid
sequenceDiagram
participant UI as "渲染进程UI"
participant Renderer as "渲染进程"
participant Preload as "预加载桥接"
participant Main as "主进程"
participant Git as "Git命令执行"
UI->>Renderer : 点击"执行"
Renderer->>Preload : electronAPI.executeCherryPick(options)
Preload->>Main : ipcMain.handle('git : cherryPick', options)
Main->>Git : 保存工作区(stash)
Main->>Git : 获取最新(fetch)
Main->>Git : 切换分支(checkout)
Main->>Git : 拉取代码(pull)
loop 对每个目标仓库
Main->>Git : 逐个cherry-pick提交
Git-->>Main : 成功/失败
alt 失败
Main->>Git : 检查状态(冲突检测)
Main-->>Renderer : 返回冲突结果(含冲突文件/原始分支)
Renderer->>UI : 弹出冲突对话框
UI->>Renderer : 用户选择"恢复工作区"
Renderer->>Preload : electronAPI.restoreWorkspace(repoPath, originalBranch)
Preload->>Main : ipcMain.handle('git : restoreWorkspace', ...)
Main->>Git : 中止cherry-pick/清理工作区/切换分支/恢复stash
Main-->>Renderer : 返回恢复结果
Renderer-->>UI : 显示恢复成功/失败
else 成功
Main->>Git : 立即推送(push)
Main-->>Renderer : 返回推送结果
end
end
Main-->>Renderer : 返回所有目标结果
Renderer-->>UI : 展示结果并引导推送
```

**图表来源**
- [main.js:725-986](file://main.js#L725-L986)
- [main.js:315-430](file://main.js#L315-L430)
- [renderer.js:1023-1133](file://renderer.js#L1023-L1133)
- [preload.js:19-23](file://preload.js#L19-L23)

## 详细组件分析

### git:cherryPick主流程（主进程）
- 保存当前分支与工作区：记录originalBranch，执行stash保存当前修改。
- 获取最新代码：fetch origin，确保目标分支与上游一致。
- 切换到目标分支并拉取：checkout目标分支，pull最新代码。
- 逐个执行cherry-pick：对每个提交执行cherry-pick，成功则记录，失败则进入冲突处理。
- **新增** 立即推送：每个目标的cherry-pick完成后立即推送对应分支。
- 冲突检测：通过git status判断是否存在未解决的冲突文件（如UU/AA/DD等），提取冲突文件列表并返回。
- 结果聚合：成功时返回pickedCommits与originalBranch；失败时返回formattedAlert与冲突信息。

```mermaid
flowchart TD
Start(["开始: git:cherryPick"]) --> SaveBranch["保存当前分支<br/>rev-parse --abbrev-ref HEAD"]
SaveBranch --> Stash["保存工作区<br/>stash"]
Stash --> Fetch["获取最新代码<br/>fetch origin"]
Fetch --> Checkout["切换到目标分支<br/>checkout branch"]
Checkout --> Pull["拉取最新代码<br/>pull"]
Pull --> LoopTargets{"遍历目标仓库"}
LoopTargets --> |逐个| ProcessTarget["处理单个目标"]
ProcessTarget --> LoopCommits{"遍历提交"}
LoopCommits --> |逐个| CherryPick["cherry-pick commit"]
CherryPick --> CPResult{"成功?"}
CPResult --> |是| RecordSuccess["记录成功提交"]
CPResult --> |否| DetectConflict["检测冲突<br/>status --porcelain"]
DetectConflict --> ConflictFound{"存在冲突?"}
ConflictFound --> |是| RecordConflict["记录冲突结果<br/>含冲突文件/原始分支"]
ConflictFound --> |否| RecordError["记录错误结果"]
RecordSuccess --> PushNow["立即推送<br/>push origin branch"]
PushNow --> NextCommit["下一个提交"]
NextCommit --> LoopCommits
LoopCommits --> |结束| SwitchBack["切换回原始分支<br/>checkout originalBranch"]
SwitchBack --> PopStash["恢复stash<br/>stash pop"]
PopStash --> NextTarget["下一个目标"]
NextTarget --> LoopTargets
LoopTargets --> |结束| HandlePushFailures["处理推送失败的分支"]
HandlePushFailures --> Done(["返回所有结果"])
```

**图表来源**
- [main.js:725-986](file://main.js#L725-L986)

**章节来源**
- [main.js:725-986](file://main.js#L725-L986)

### 工作区恢复机制（restoreWorkspace）
- 中止cherry-pick：执行cherry-pick --abort，忽略"无cherry-pick进行中"的提示。
- 清理工作区：reset --mixed HEAD + checkout .，若失败则逐个checkout HEAD -- "<file>"清理。
- 切回原始分支：确保回到操作前分支。
- 安全恢复stash：仅在工作区干净时执行stash pop，避免与冲突内容混合导致二次冲突。
- 返回恢复结果：统一返回{success: true/false, error}。

```mermaid
flowchart TD
RSStart(["开始: restoreWorkspace"]) --> AbortCP["中止cherry-pick<br/>cherry-pick --abort"]
AbortCP --> CheckStatus["检查Git状态<br/>status --porcelain"]
CheckStatus --> CleanUp["清理工作区<br/>reset --mixed HEAD + checkout ."]
CleanUp --> Fallback{"清理成功?"}
Fallback --> |否| FallbackClean["逐个文件清理<br/>checkout HEAD -- <file>"]
Fallback --> |是| SwitchBack["切换回原始分支<br/>checkout originalBranch"]
FallbackClean --> SwitchBack
SwitchBack --> SafePop{"工作区是否干净?"}
SafePop --> |是| PopStash["恢复stash<br/>stash pop"]
SafePop --> |否| SkipStash["跳过stash恢复"]
PopStash --> RSDone(["返回成功"])
SkipStash --> RSDone
```

**图表来源**
- [main.js:315-430](file://main.js#L315-L430)

**章节来源**
- [main.js:315-430](file://main.js#L315-L430)

### 冲突检测与错误格式化
- 冲突检测：通过status --porcelain识别冲突文件（UU/AA/DD等），提取文件列表。
- 错误格式化：formatErrorForAlert根据stderr/stdout识别冲突，提取冲突文件并格式化为用户可读提示；非冲突错误时保留关键上下文（操作类型、源分支、目标分支、提交哈希、命令、工作目录等）。
- 冲突对话框：渲染进程弹出自定义对话框，显示工作区信息与格式化错误，提供"恢复工作区/保留当前状态"选项。

```mermaid
flowchart TD
Detect(["检测冲突"]) --> Status["git status --porcelain"]
Status --> Parse["解析冲突文件列表"]
Parse --> FormatErr["formatErrorForAlert<br/>生成用户友好错误信息"]
FormatErr --> ShowDialog["渲染进程显示冲突对话框"]
ShowDialog --> UserChoice{"用户选择?"}
UserChoice --> |恢复工作区| Restore["调用restoreWorkspace"]
UserChoice --> |保留状态| Keep["保留当前状态"]
Restore --> Result(["返回恢复结果"])
Keep --> Result
```

**图表来源**
- [main.js:150-313](file://main.js#L150-L313)
- [main.js:769-821](file://main.js#L769-L821)
- [renderer.js:1335-1504](file://renderer.js#L1335-L1504)

**章节来源**
- [main.js:150-313](file://main.js#L150-L313)
- [main.js:769-821](file://main.js#L769-L821)
- [renderer.js:1335-1504](file://renderer.js#L1335-L1504)

### IPC与前端交互
- 预加载桥接：preload.js通过contextBridge.exposeInMainWorld暴露electronAPI，包含executeCherryPick、restoreWorkspace、onLog等。
- 渲染进程：监听日志、发起执行、处理结果、弹出对话框、引导推送。
- UI设计：index.html提供确认执行、冲突处理、推送确认等模态框；styles.css提供暗色主题与响应式布局。

```mermaid
sequenceDiagram
participant R as "渲染进程(renderer.js)"
participant P as "预加载(preload.js)"
participant M as "主进程(main.js)"
R->>P : electronAPI.executeCherryPick(options)
P->>M : ipcMain.handle('git : cherryPick', options)
M-->>R : 返回结果(success/conflict/error)
R->>R : 根据结果弹出对话框/推送确认
R->>P : electronAPI.restoreWorkspace(repoPath, originalBranch)
P->>M : ipcMain.handle('git : restoreWorkspace', ...)
M-->>R : 返回恢复结果
```

**图表来源**
- [preload.js:4-29](file://preload.js#L4-L29)
- [renderer.js:1023-1133](file://renderer.js#L1023-L1133)
- [main.js:1022-1034](file://main.js#L1022-L1034)

**章节来源**
- [preload.js:4-29](file://preload.js#L4-L29)
- [renderer.js:1023-1133](file://renderer.js#L1023-L1133)
- [main.js:1022-1034](file://main.js#L1022-L1034)

## 依赖关系分析
- Electron主进程与渲染进程通过IPC通信，主进程负责执行Git命令与系统级操作，渲染进程负责UI与用户交互。
- 预加载脚本通过contextBridge限制渲染进程访问Node.js全局对象，仅暴露必要的API。
- package.json定义构建配置与依赖，确保应用打包与发布。

```mermaid
graph LR
Renderer["renderer.js"] --> Preload["preload.js"]
Preload --> Main["main.js"]
Main --> Git["Git命令执行"]
Renderer --> UI["index.html/styles.css"]
```

**图表来源**
- [main.js:1-1158](file://main.js#L1-L1158)
- [renderer.js:1-1985](file://renderer.js#L1-L1985)
- [preload.js:1-30](file://preload.js#L1-L30)
- [index.html:1-353](file://index.html#L1-L353)
- [styles.css:1-929](file://styles.css#L1-L929)
- [package.json:1-71](file://package.json#L1-L71)

**章节来源**
- [package.json:1-71](file://package.json#L1-L71)

## 性能考量
- 并发与串行：当前实现对每个目标仓库串行执行，避免并发写入冲突；对每个提交也逐个cherry-pick，确保冲突可控。
- **新增** 立即推送优化：每个目标的cherry-pick完成后立即推送，避免长时间持有工作区状态。
- fetch超时：主进程在获取分支列表时对fetch设置了5秒超时，超时不影响后续流程，提升稳定性。
- 日志与UI：渲染进程使用虚拟滚动与懒加载，减少DOM压力；日志区域支持拖拽调整高度，提升可用性。
- 用户体验：在执行前弹出确认对话框，执行期间显示loading与子文本提示，执行后引导推送，降低误操作风险。

**章节来源**
- [main.js:559-572](file://main.js#L559-L572)
- [renderer.js:112-139](file://renderer.js#L112-L139)
- [renderer.js:1335-1504](file://renderer.js#L1335-L1504)

## 故障排除指南
- 冲突处理
  - 现象：cherry-pick失败，状态显示冲突文件。
  - 处理：渲染进程弹出冲突对话框，提供"恢复工作区/保留当前状态"。恢复工作区会自动中止cherry-pick、清理工作区、切换回原始分支、安全恢复stash。
  - 建议：冲突文件较多时，建议使用UGit手动解决，完成后继续cherry-pick。
- 非冲突错误
  - 现象：命令执行失败但无冲突。
  - 处理：渲染进程弹出错误对话框，显示格式化后的错误信息与建议；可选择恢复工作区或保留当前状态。
- 推送失败
  - 现象：cherry-pick成功但推送失败。
  - 处理：渲染进程弹出推送错误对话框，显示完整错误日志与提示，建议使用UGit手动推送。
- 工作区恢复
  - 方法：在冲突或错误对话框中选择"恢复工作区"，或在主进程调用restoreWorkspace接口。
  - 注意：若工作区存在未提交修改，将跳过stash恢复以避免污染。

**章节来源**
- [main.js:150-313](file://main.js#L150-L313)
- [main.js:315-430](file://main.js#L315-L430)
- [renderer.js:1041-1133](file://renderer.js#L1041-L1133)
- [renderer.js:1509-1629](file://renderer.js#L1509-L1629)

## 结论
git:cherryPick接口通过严谨的工作区保存与恢复、完善的冲突检测与错误格式化、清晰的用户交互与恢复策略，实现了在多仓库、多分支场景下的自动化拣选。主进程负责可靠执行与恢复，渲染进程负责直观反馈与引导，预加载桥接保障了安全的IPC通信。**新增的原子化处理每个目标和立即推送机制**进一步提升了执行效率和用户体验，建议在大规模拣选前做好备份与测试，遇到复杂冲突时优先使用UGit手动处理，以确保代码质量与一致性。