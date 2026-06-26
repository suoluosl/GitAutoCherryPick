# Windows兼容性

<cite>
**本文档引用的文件**
- [package.json](file://package.json)
- [build-release.bat](file://build-release.bat)
- [install.bat](file://install.bat)
- [start.bat](file://start.bat)
- [main.js](file://main.js)
- [renderer.js](file://renderer.js)
- [preload.js](file://preload.js)
- [index.html](file://index.html)
- [styles.css](file://styles.css)
- [release/win-unpacked/Git Auto Cherry-Pick.exe](file://release/win-unpacked/Git Auto Cherry-Pick.exe)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml)
- [release/builder-debug.yml](file://release/builder-debug.yml)
- [打包流程文档.md](file://打包流程文档.md)
</cite>

## 更新摘要
**所做更改**
- 更新构建配置章节以反映从多平台支持简化为专注于Windows便携版
- 新增便携版运行说明和优化流程
- 更新故障排除指南中的构建相关问题
- 移除macOS和Linux相关配置说明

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
本指南聚焦于GitAutoCherryPick在Windows平台的兼容性与故障排除，覆盖以下主题：
- Windows版本支持范围与系统架构兼容性
- 权限模型差异与UAC提示处理
- Electron在Windows上的特性与限制
- Windows特定的Git安装与配置问题
- 常见Windows错误的解决方案

**更新** 应用现已简化为专注于Windows便携版构建，移除了macOS和Linux相关配置

## 项目结构
该项目采用Electron桌面应用的标准组织方式，前端资源与主进程逻辑分离，构建产物位于release目录。便携版构建配置已简化为仅支持Windows平台。

```mermaid
graph TB
subgraph "应用根目录"
P["package.json"]
M["main.js"]
R["renderer.js"]
Pre["preload.js"]
H["index.html"]
S["styles.css"]
I["install.bat"]
SB["start.bat"]
BR["build-release.bat"]
end
subgraph "构建产物"
Rel["release/"]
Bin["Git Auto Cherry-Pick.exe"]
Res["resources/"]
RS["chrome_*.pak<br/>icudtl.dat<br/>ffmpeg.dll"]
Config["builder-effective-config.yaml"]
Debug["builder-debug.yml"]
end
P --> M
P --> R
P --> Pre
H --> R
S --> H
M --> Rel
Rel --> Bin
Rel --> Res
Rel --> Config
Rel --> Debug
SB --> M
BR --> P
```

**图表来源**
- [package.json](file://package.json#L1-L49)
- [build-release.bat](file://build-release.bat#L1-L87)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L1-L28)

**章节来源**
- [package.json](file://package.json#L1-L49)
- [build-release.bat](file://build-release.bat#L1-L87)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L1-L28)

## 核心组件
- 主进程（main.js）：负责窗口创建、IPC通信、Git命令执行、错误格式化与工作区恢复。
- 渲染进程（renderer.js）：负责UI交互、状态管理、日志展示、对话框与用户确认流程。
- 预加载脚本（preload.js）：通过contextBridge暴露安全的IPC接口给渲染进程。
- 构建配置（package.json）：定义Windows便携版目标、请求执行级别、打包资源与压缩策略。

**更新** 构建配置已简化为仅包含Windows便携版相关设置

**章节来源**
- [main.js](file://main.js#L1-L200)
- [renderer.js](file://renderer.js#L1-L80)
- [preload.js](file://preload.js#L1-L30)
- [package.json](file://package.json#L15-L47)

## 架构总览
应用采用Electron经典三层架构：主进程负责系统级操作与安全边界，渲染进程负责用户界面，预加载脚本作为安全桥接。

```mermaid
graph TB
subgraph "主进程"
MP["main.js"]
IPC["IPC通道"]
FS["文件系统"]
Child["child_process(Git)"]
end
subgraph "预加载"
PL["preload.js"]
end
subgraph "渲染进程"
UI["renderer.js"]
HTML["index.html"]
CSS["styles.css"]
end
UI --> PL
PL --> MP
MP --> Child
MP --> FS
UI --> HTML
UI --> CSS
```

**图表来源**
- [main.js](file://main.js#L1-L200)
- [preload.js](file://preload.js#L1-L30)
- [renderer.js](file://renderer.js#L1-L80)
- [index.html](file://index.html#L1-L50)
- [styles.css](file://styles.css#L1-L60)

## 详细组件分析

### 主进程（Windows相关特性）
- 请求执行级别：Windows构建配置中设置为"asInvoker"，避免默认提升权限导致的UAC提示。
- Git命令执行：通过child_process调用git，统一捕获stderr/stdout并格式化错误信息。
- 窗口状态持久化：使用userData目录保存窗口尺寸与位置，避免跨版本兼容性问题。
- 错误格式化：针对cherry-pick冲突与一般错误分别生成用户可读提示，并提取冲突文件列表。

```mermaid
sequenceDiagram
participant UI as "渲染进程"
participant PL as "预加载"
participant MP as "主进程"
participant Git as "Git命令"
UI->>PL : 调用 git : cherryPick(options)
PL->>MP : ipcRenderer.invoke("git : cherryPick", options)
MP->>Git : 执行 git cherry-pick
Git-->>MP : 返回 stdout/stderr
alt 出现冲突
MP->>MP : 提取冲突文件列表
MP-->>PL : 返回 {conflict : true, conflictFiles, ...}
PL-->>UI : 显示冲突对话框
else 正常完成
MP-->>PL : 返回 {success : true, ...}
PL-->>UI : 显示推送确认
end
```

**图表来源**
- [main.js](file://main.js#L110-L148)
- [preload.js](file://preload.js#L16-L23)
- [renderer.js](file://renderer.js#L1794-L1804)

**章节来源**
- [package.json](file://package.json#L21-L25)
- [main.js](file://main.js#L110-L148)
- [main.js](file://main.js#L151-L313)
- [main.js](file://main.js#L725-L800)

### 渲染进程（UI与交互）
- 日志系统：统一记录命令与结果，支持展开/收起与拖拽调整高度。
- 对话框：包含确认执行、冲突处理、推送确认等模态框。
- 状态管理：保存仓库、配置、目标分支、选中提交等状态。

```mermaid
flowchart TD
Start(["用户点击执行"]) --> Validate["校验源/目标/提交"]
Validate --> |通过| Confirm["显示确认对话框"]
Validate --> |失败| Alert["提示错误并阻止执行"]
Confirm --> |取消| End(["结束"])
Confirm --> |确认| Exec["调用主进程执行cherry-pick"]
Exec --> Result{"返回结果"}
Result --> |冲突| Conflict["显示冲突文件列表"]
Result --> |成功| Push["显示推送确认"]
Conflict --> End
Push --> End
```

**图表来源**
- [renderer.js](file://renderer.js#L529-L549)
- [renderer.js](file://renderer.js#L1794-L1804)

**章节来源**
- [renderer.js](file://renderer.js#L93-L135)
- [renderer.js](file://renderer.js#L529-L549)
- [renderer.js](file://renderer.js#L1794-L1804)

### 预加载脚本（安全桥接）
- 暴露有限的IPC接口给渲染进程，避免直接注入全局对象带来的安全风险。
- 包含窗口控制、应用信息、Git操作、日志监听等方法。

**章节来源**
- [preload.js](file://preload.js#L1-L30)

### 构建配置（Windows便携版）
**更新** 构建配置已简化为专注于Windows便携版，移除了macOS和Linux相关设置

- 便携版目标：electron-builder配置为portable目标，适用于x64与x86系统。
- 请求执行级别：设置为asInvoker，避免不必要的权限提升。
- 压缩与优化：启用maximum压缩，过滤无关文件，asar打包。
- 运行时依赖：electron 28，Node.js 14+（由electron-builder要求）。

```mermaid
graph LR
NPM["npm scripts"] --> EB["electron-builder"]
EB --> Win["Windows portable"]
Win --> Out["release/"]
Pkg["package.json"] --> EB
Pkg --> Win
Config["builder-effective-config.yaml"] --> EB
```

**图表来源**
- [package.json](file://package.json#L6-L14)
- [package.json](file://package.json#L15-L47)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L6-L7)

**章节来源**
- [package.json](file://package.json#L6-L14)
- [package.json](file://package.json#L15-L47)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L1-L28)

## 依赖关系分析
- 构建工具链：electron-builder负责打包，目标为portable（便携版），包含压缩与资源过滤。
- 运行时依赖：electron 28，Node.js 14+（由electron-builder要求）。
- Windows目标：请求执行级别为asInvoker，避免不必要的权限提升。

**更新** 依赖关系已简化为仅包含Windows便携版相关配置

```mermaid
graph LR
NPM["npm scripts"] --> EB["electron-builder"]
EB --> Win["Windows portable"]
Win --> Out["release/"]
Pkg["package.json"] --> EB
Pkg --> Win
Config["builder-effective-config.yaml"] --> EB
```

**图表来源**
- [package.json](file://package.json#L6-L14)
- [package.json](file://package.json#L15-L47)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L6-L7)

**章节来源**
- [package.json](file://package.json#L6-L14)
- [package.json](file://package.json#L15-L47)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L1-L28)

## 性能考量
- 打包优化：启用最大压缩、过滤无关文件、asarUnpack部分依赖以提升运行时性能。
- 日志与UI：日志区域支持折叠与拖拽，减少渲染压力；提交列表分页加载，避免一次性渲染大量DOM节点。
- Git操作：对fetch设置超时，避免长时间阻塞；对cherry-pick逐个提交执行，便于定位冲突。

**更新** 性能考量保持不变，但构建优化已针对便携版进行专门配置

**章节来源**
- [package.json](file://package.json#L32-L36)
- [renderer.js](file://renderer.js#L644-L694)
- [main.js](file://main.js#L557-L572)
- [main.js](file://main.js#L755-L767)

## 故障排除指南

### Windows版本支持范围
- 支持Windows 7/8/10/11：Electron 28在上述系统上均受支持；构建目标为便携版，无需安装程序即可运行。
- 注意：若系统为Windows 7/8，建议使用较新版本的Git for Windows以获得更好的兼容性。

**更新** 便携版构建已简化，支持范围保持不变

**章节来源**
- [package.json](file://package.json#L67-L70)

### 系统架构兼容性（x64/x86）
- 便携版构建：electron-builder配置为portable，适用于x64与x86系统。
- 运行注意事项：确保系统已安装对应架构的Git for Windows与Node.js（若需要开发环境）。

**更新** 架构兼容性说明保持不变

**章节来源**
- [package.json](file://package.json#L21-L25)

### 权限模型与UAC提示
- 请求执行级别：构建配置中设置为asInvoker，避免默认提升权限导致的UAC提示。
- 常见问题：
  - 若因权限不足导致无法写入某些路径，建议将应用放置在用户可写目录（如用户文档目录）。
  - 若需要访问系统级路径，可在执行前以管理员身份运行，或在应用中显式请求提升（需修改构建配置）。

**更新** 权限模型说明保持不变

**章节来源**
- [package.json](file://package.json#L21-L25)

### Electron在Windows上的特性与限制
- 窗口状态持久化：使用app.getPath('userData')保存窗口尺寸与位置，避免跨版本丢失。
- 日志与对话框：渲染进程通过IPC接收日志并动态更新UI，冲突与推送流程通过模态框引导用户操作。
- 路径处理：主进程使用path模块拼接路径，避免硬编码反斜杠导致的跨平台问题。

**更新** Electron特性说明保持不变

**章节来源**
- [main.js](file://main.js#L9-L78)
- [renderer.js](file://renderer.js#L93-L135)
- [index.html](file://index.html#L1-L50)

### Windows特定的Git安装与配置
- Git Bash路径：应用通过系统PATH查找git命令，确保已安装Git for Windows并将安装目录加入PATH。
- WSL集成：若需要WSL支持，建议在Git for Windows中启用WSL集成，并在应用中选择合适的终端。
- PowerShell执行策略：若遇到脚本执行受限，可在PowerShell中临时调整执行策略（开发环境建议）。

**更新** Git配置说明保持不变

**章节来源**
- [main.js](file://main.js#L110-L148)

### 构建与运行问题
**新增** 便携版构建和运行相关问题的解决方案

- 便携版构建失败
  - 现象：构建过程中出现权限错误或文件访问失败。
  - 解决：以管理员身份运行构建脚本，确保有足够的文件系统权限。
  - 参考：build-release.bat包含权限错误处理提示。
- 便携版运行异常
  - 现象：便携版exe无法正常启动或功能异常。
  - 解决：检查release/win-unpacked目录中的所有必需文件是否存在，确保完整的便携版包。
- 构建优化问题
  - 现象：构建产物过大或缺少必要的运行时文件。
  - 解决：使用优化脚本移除不必要的语言包文件，确保electron-builder配置正确。
- 版本更新问题
  - 现象：版本号更新后构建失败。
  - 解决：使用build-release.bat的版本参数功能，确保package.json正确更新。

**章节来源**
- [build-release.bat](file://build-release.bat#L47-L51)
- [release/builder-effective-config.yaml](file://release/builder-effective-config.yaml#L1-L28)
- [打包流程文档.md](file://打包流程文档.md#L205-L237)

### 常见Windows错误与解决方案
- 权限不足
  - 现象：无法写入配置文件或日志文件。
  - 解决：以管理员身份运行或调整目标目录权限至当前用户可写。
  - 参考：窗口状态保存路径位于userData目录，主进程使用fs.writeFileSync写入。
- 路径过长
  - 现象：Windows路径超过MAX_PATH限制导致操作失败。
  - 解决：将仓库与应用放置在较短的路径下，或启用长路径支持（需系统策略允许）。
  - 参考：主进程使用path.join拼接路径，渲染进程通过对话框选择仓库路径。
- 防病毒软件干扰
  - 现象：文件被隔离或锁定，导致cherry-pick失败。
  - 解决：将仓库目录加入防病毒软件白名单，或暂时关闭实时保护后重试。
- Git命令失败
  - 现象：cherry-pick过程中出现冲突或远程仓库不可达。
  - 解决：查看执行日志中的stderr信息，根据提示修复冲突或检查网络连接；必要时使用工作区恢复功能。
- UAC提示过多
  - 现象：每次运行都需要UAC确认。
  - 解决：保持asInvoker配置；如需系统级操作，再考虑提升权限并明确告知用户。

**更新** 构建相关错误已合并到新的构建与运行问题章节

**章节来源**
- [main.js](file://main.js#L67-L78)
- [main.js](file://main.js#L110-L148)
- [main.js](file://main.js#L151-L313)
- [renderer.js](file://renderer.js#L1794-L1804)

## 结论
GitAutoCherryPick在Windows平台上具备良好的兼容性，通过简化的便携版构建与合理的权限配置，能够在主流Windows版本上稳定运行。针对权限、路径与Git环境等常见问题，建议遵循本文提供的排查步骤与最佳实践，以获得顺畅的使用体验。

**更新** 应用现已专注于Windows便携版，构建配置更加简洁高效，减少了跨平台支持的复杂性。