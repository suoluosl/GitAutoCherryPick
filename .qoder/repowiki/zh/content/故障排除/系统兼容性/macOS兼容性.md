# macOS兼容性

<cite>
**本文档引用的文件**
- [package.json](file://package.json)
- [main.js](file://main.js)
- [preload.js](file://preload.js)
- [renderer.js](file://renderer.js)
- [index.html](file://index.html)
- [styles.css](file://styles.css)
- [install.bat](file://install.bat)
- [start.bat](file://start.bat)
- [用户使用说明.txt](file://用户使用说明.txt)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构概览](#架构概览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考虑](#性能考虑)
8. [故障排除指南](#故障排除指南)
9. [结论](#结论)

## 简介
GitAutoCherryPick是一个基于Electron的Git多分支批量Cherry-pick自动化工具。该项目支持macOS平台，具有完整的应用签名、沙盒权限模型适配以及Electron在macOS上的特性支持。本文档专注于提供详细的macOS兼容性故障排除指南，涵盖版本支持范围、硬件兼容性、沙盒权限模型、Electron特性限制以及常见的macOS错误解决方案。

## 项目结构
该项目采用标准的Electron应用结构，包含主进程、渲染进程和预加载脚本三个核心部分：

```mermaid
graph TB
subgraph "Electron应用结构"
A[main.js<br/>主进程] --> B[preload.js<br/>预加载脚本]
B --> C[renderer.js<br/>渲染进程]
C --> D[index.html<br/>主界面]
C --> E[styles.css<br/>样式文件]
end
subgraph "构建配置"
F[package.json<br/>应用配置] --> G[electron-builder<br/>打包工具]
G --> H[macOS应用包<br/>Git Auto Cherry-Pick.app]
end
subgraph "资源文件"
I[assets/icons<br/>图标资源]
J[build/icons<br/>构建图标]
K[dist<br/>发布产物]
end
A -.-> I
G -.-> J
G -.-> K
```

**图表来源**
- [main.js](file://main.js#L1-L1066)
- [preload.js](file://preload.js#L1-L30)
- [renderer.js](file://renderer.js#L1-L1834)
- [index.html](file://index.html#L1-L353)

**章节来源**
- [package.json](file://package.json#L1-L71)
- [main.js](file://main.js#L1-L100)
- [renderer.js](file://renderer.js#L1-L100)

## 核心组件
项目的核心组件包括：

### 主进程组件
- **应用生命周期管理**：负责窗口创建、应用退出处理
- **Git命令执行**：封装Git操作，提供错误处理和日志记录
- **IPC通信**：与渲染进程进行安全的数据交换

### 渲染进程组件
- **UI状态管理**：管理应用界面状态和用户交互
- **Git操作界面**：提供仓库选择、分支管理、提交列表等功能
- **日志系统**：实时显示操作日志和错误信息

### 预加载脚本
- **安全桥接**：通过contextBridge暴露受限制的API给渲染进程
- **IPC封装**：简化渲染进程与主进程的通信

**章节来源**
- [main.js](file://main.js#L1-L200)
- [renderer.js](file://renderer.js#L1-L200)
- [preload.js](file://preload.js#L1-L30)

## 架构概览
应用采用典型的Electron三层架构模式：

```mermaid
sequenceDiagram
participant User as 用户
participant Renderer as 渲染进程
participant Preload as 预加载脚本
participant Main as 主进程
participant Git as Git命令
User->>Renderer : 选择仓库和分支
Renderer->>Preload : electronAPI.getBranches(path)
Preload->>Main : ipcRenderer.invoke('git : getBranches', path)
Main->>Git : 执行git branch命令
Git-->>Main : 返回分支列表
Main-->>Preload : 分支数据
Preload-->>Renderer : 更新UI
User->>Renderer : 点击执行Cherry-pick
Renderer->>Preload : electronAPI.executeCherryPick(options)
Preload->>Main : ipcRenderer.invoke('git : cherryPick', options)
Main->>Git : 执行git cherry-pick
Git-->>Main : 返回执行结果
Main-->>Preload : 结果数据
Preload-->>Renderer : 显示结果
```

**图表来源**
- [renderer.js](file://renderer.js#L529-L549)
- [preload.js](file://preload.js#L4-L29)
- [main.js](file://main.js#L634-L644)

## 详细组件分析

### 应用签名和权限系统
项目使用electron-builder进行构建，支持macOS应用签名和权限配置：

```mermaid
flowchart TD
A[应用构建] --> B[electron-builder]
B --> C[签名配置]
C --> D[notarization]
D --> E[沙盒权限]
E --> F[最终应用包]
G[权限检查] --> H[应用权限]
H --> I[文件访问]
I --> J[网络请求]
J --> K[系统集成]
```

**图表来源**
- [package.json](file://package.json#L15-L65)

### Git命令执行系统
主进程提供了完整的Git命令执行框架：

```mermaid
classDiagram
class GitCommandExecutor {
+runGitCommand(repoPath, command, logCommand, context)
+runGitCommandSync(repoPath, command, logCommand)
+formatErrorForAlert(error, operationContext)
+isGitRepo(dirPath)
}
class BranchManager {
+getBranches(repoPath)
+getCommits(repoPath, branch, limit, offset)
}
class WorkspaceManager {
+restoreWorkspace(repoPath, originalBranch)
+abortCherryPick(repoPath, originalBranch)
}
GitCommandExecutor --> BranchManager : "调用"
GitCommandExecutor --> WorkspaceManager : "调用"
```

**图表来源**
- [main.js](file://main.js#L110-L148)
- [main.js](file://main.js#L557-L632)
- [main.js](file://main.js#L316-L430)

**章节来源**
- [main.js](file://main.js#L110-L430)

### UI组件系统
渲染进程实现了完整的用户界面管理系统：

```mermaid
classDiagram
class StateManager {
+repos : []
+configs : []
+sourceRepo : null
+sourceBranch : null
+commits : []
+targets : []
+selectedCommits : []
}
class UIManager {
+updateCommitList(commits, append)
+updateTargetList()
+showModal(id)
+hideModal(id)
+log(message, type)
}
class EventManager {
+bindCommitEvents()
+bindTargetEvents()
+handleWindowControls()
+handleSearch()
}
StateManager --> UIManager : "驱动"
UIManager --> EventManager : "响应"
```

**图表来源**
- [renderer.js](file://renderer.js#L4-L24)
- [renderer.js](file://renderer.js#L142-L176)
- [renderer.js](file://renderer.js#L178-L314)

**章节来源**
- [renderer.js](file://renderer.js#L1-L800)
- [styles.css](file://styles.css#L1-L200)

## 依赖关系分析
项目的主要依赖关系如下：

```mermaid
graph LR
subgraph "运行时依赖"
A[electron ^28.0.0] --> B[主进程运行]
C[electron-builder ^26.7.0] --> D[应用打包]
E[electron-icon-builder ^2.0.1] --> F[图标生成]
end
subgraph "构建工具链"
G[@electron/osx-sign] --> H[macOS签名]
I[@electron/notarize] --> J[公证服务]
K[@electron/fuses] --> L[安全配置]
end
subgraph "应用功能"
M[fs-extra] --> N[文件操作]
O[graceful-fs] --> P[文件系统]
Q[semver] --> R[版本管理]
end
A -.-> G
C -.-> H
C -.-> I
C -.-> K
```

**图表来源**
- [package.json](file://package.json#L66-L70)
- [package-lock.json](file://package-lock.json#L1555-L1606)

**章节来源**
- [package.json](file://package.json#L66-L70)
- [package-lock.json](file://package-lock.json#L1555-L1606)

## 性能考虑
应用在性能方面采用了多项优化措施：

1. **异步Git操作**：所有Git命令都使用异步执行，避免阻塞UI线程
2. **分页加载**：提交列表采用分页加载机制，减少内存占用
3. **状态缓存**：合理使用状态缓存，避免重复计算
4. **资源优化**：使用ASAR打包和资源压缩，减小应用体积

## 故障排除指南

### macOS版本兼容性问题

#### 支持范围确认
- **最低版本要求**：macOS 10.15及以上版本
- **推荐版本**：macOS 12.0及以上版本
- **测试环境**：Intel和Apple Silicon芯片均支持

#### 版本检测和兼容性处理
```mermaid
flowchart TD
A[应用启动] --> B{检查macOS版本}
B --> |10.15以下| C[显示兼容性警告]
B --> |10.15及以上| D[继续启动]
D --> E{检查芯片架构}
E --> |Intel| F[加载x64二进制]
E --> |Apple Silicon| G[加载arm64二进制]
F --> H[应用正常运行]
G --> H
C --> I[优雅降级或退出]
```

**章节来源**
- [main.js](file://main.js#L80-L94)

### 应用签名和公证问题

#### 常见签名错误及解决方案

**问题1：应用无法打开，提示"无法验证开发者"**
- **原因**：应用未正确签名或公证
- **解决方案**：
  1. 确保使用有效的Apple Developer证书
  2. 配置正确的Bundle Identifier
  3. 启用公证流程
  4. 检查Gatekeeper设置

**问题2：首次运行被阻止**
- **原因**：未通过公证流程
- **解决方案**：
  1. 右键点击应用选择"打开"
  2. 在弹出的安全警告中选择"仍要打开"
  3. 或者在系统偏好设置中允许来自App Store和已验证开发者的应用

#### 签名配置要点
- **Bundle Identifier**：com.git-auto-cherry-pick.app
- **应用权限**：文件系统访问权限
- **公证要求**：必须通过Apple公证服务

**章节来源**
- [package.json](file://package.json#L15-L20)
- [package.json](file://package.json#L66-L70)

### 沙盒权限模型问题

#### 权限配置和限制

**文件系统权限**
- **默认权限**：仅限应用沙盒内的文件访问
- **扩展权限**：需要用户明确授权才能访问外部文件
- **解决方案**：使用系统文件对话框让用户选择仓库路径

**网络访问权限**
- **限制**：默认不允许网络访问
- **解决方案**：通过系统设置或用户授权启用

**系统集成权限**
- **Dock集成**：应用自动出现在Dock中
- **菜单栏操作**：支持菜单栏快捷操作
- **通知权限**：需要用户授权发送通知

#### 权限请求流程
```mermaid
sequenceDiagram
participant App as 应用
participant System as macOS系统
participant User as 用户
App->>System : 请求文件访问权限
System->>User : 显示权限请求对话框
User->>System : 授权或拒绝
System->>App : 返回权限状态
App->>App : 根据权限状态执行相应操作
```

**章节来源**
- [renderer.js](file://renderer.js#L521-L554)
- [main.js](file://main.js#L521-L554)

### Electron在macOS上的特性限制

#### 窗口管理限制
- **原生标题栏**：使用自定义标题栏实现跨平台一致性
- **窗口拖拽**：通过webkit-app-region属性实现拖拽区域
- **窗口控制**：最小化、关闭按钮的自定义实现

#### 应用生命周期管理
- **应用激活**：支持Dock点击激活
- **窗口关闭**：遵循macOS的窗口关闭行为
- **后台运行**：支持应用在后台运行

#### 系统集成功能
- **Dock集成**：应用图标显示在Dock中
- **菜单栏操作**：支持菜单栏快捷方式
- **全局热键**：支持系统级快捷键

**章节来源**
- [styles.css](file://styles.css#L30-L85)
- [main.js](file://main.js#L80-L94)

### Git安装和配置问题

#### Homebrew安装问题
**问题1：git命令不可用**
- **症状**：应用提示找不到git命令
- **原因**：系统未安装Git或PATH配置不正确
- **解决方案**：
  1. 安装Homebrew：`/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"`
  2. 安装Git：`brew install git`
  3. 验证安装：`git --version`

**问题2：Git版本过旧**
- **症状**：某些Git功能不可用
- **解决方案**：
  1. 更新Git：`brew upgrade git`
  2. 检查版本：`git --version`
  3. 确保版本≥2.0.0

#### Xcode命令行工具问题
**问题1：编译错误**
- **症状**：构建过程中出现编译错误
- **原因**：缺少Xcode命令行工具
- **解决方案**：
  1. 安装Xcode命令行工具：`xcode-select --install`
  2. 验证安装：`gcc --version`

**问题2：权限不足**
- **症状**：安装过程中提示权限错误
- **解决方案**：
  1. 以管理员身份运行
  2. 检查磁盘空间
  3. 关闭杀毒软件干扰

#### 系统Git vs Homebrew Git差异
```mermaid
flowchart TD
A[Git命令查找] --> B{系统Git可用?}
B --> |是| C[使用系统Git]
B --> |否| D{Homebrew Git可用?}
D --> |是| E[使用Homebrew Git]
D --> |否| F[提示安装Git]
C --> G[检查版本兼容性]
E --> G
G --> H{版本满足要求?}
H --> |是| I[继续执行]
H --> |否| J[提示升级]
```

**章节来源**
- [main.js](file://main.js#L110-L148)
- [main.js](file://main.js#L463-L480)

### 常见macOS错误解决方案

#### 应用无法启动错误

**错误1：应用程序损坏**
- **症状**：应用图标闪烁后消失
- **原因**：应用文件损坏或签名无效
- **解决方案**：
  1. 重新下载应用
  2. 检查磁盘完整性：`diskutil verifyVolume /`
  3. 重新安装应用

**错误2：启动时崩溃**
- **症状**：应用启动几秒钟后崩溃
- **原因**：依赖库缺失或版本不兼容
- **解决方案**：
  1. 检查系统版本是否满足要求
  2. 重新安装应用
  3. 清理应用缓存：`rm -rf ~/Library/Application\ Support/Git\ Auto\ Cherry-Pick`

**错误3：权限拒绝错误**
- **症状**：提示无权访问某些文件或目录
- **原因**：文件权限设置不当
- **解决方案**：
  1. 检查仓库目录权限：`ls -la /path/to/repo`
  2. 修改权限：`chmod -R 755 /path/to/repo`
  3. 检查用户所有权：`chown -R $USER:$GROUP /path/to/repo`

#### Git操作错误

**错误1：Cherry-pick冲突**
- **症状**：Git操作失败，提示冲突
- **原因**：目标分支与源分支存在文件冲突
- **解决方案**：
  1. 手动解决冲突文件
  2. 使用Git工具查看冲突详情
  3. 手动标记冲突已解决
  4. 继续Cherry-pick操作

**错误2：权限不足**
- **症状**：Git操作提示权限不足
- **原因**：仓库目录权限设置不当
- **解决方案**：
  1. 检查仓库权限：`sudo chown -R $(whoami) /path/to/repo`
  2. 检查.git目录权限：`sudo chmod -R 755 /path/to/repo/.git`
  3. 重新尝试操作

**错误3：网络连接问题**
- **症状**：git fetch/pull失败
- **原因**：网络连接不稳定或代理设置问题
- **解决方案**：
  1. 检查网络连接
  2. 配置Git代理：`git config --global http.proxy http://proxy:port`
  3. 重试操作

#### 沙盒限制相关问题

**问题1：无法访问外部文件**
- **症状**：应用无法读取用户选择的仓库
- **原因**：沙盒权限限制
- **解决方案**：
  1. 使用系统文件对话框选择文件
  2. 确保用户明确授权访问
  3. 检查沙盒权限配置

**问题2：Dock集成问题**
- **症状**：应用图标不显示在Dock中
- **原因**：应用未正确注册到系统
- **解决方案**：
  1. 重新启动应用
  2. 检查应用是否在活动进程中
  3. 重启Dock：`killall Dock`

**问题3：菜单栏操作失效**
- **症状**：菜单栏快捷键无响应
- **原因**：系统权限设置
- **解决方案**：
  1. 检查辅助功能权限
  2. 重新授予权限
  3. 重启应用

### 调试和诊断工具

#### 日志系统
应用内置了完整的日志系统，可用于问题诊断：

**日志级别分类**：
- **info**：普通操作信息
- **success**：成功操作反馈
- **error**：错误信息
- **cmd**：命令执行信息

**日志收集方法**：
1. 打开应用日志区域
2. 重现问题操作
3. 复制日志内容
4. 分析错误信息

#### 系统诊断命令
```bash
# 检查应用状态
ls -la ~/Library/Application\ Support/Git\ Auto\ Cherry-Pick

# 检查Git安装
which git
git --version

# 检查权限
ls -la /path/to/repo

# 清理缓存
rm -rf ~/Library/Caches/Git\ Auto\ Cherry-Pick
```

**章节来源**
- [renderer.js](file://renderer.js#L93-L109)
- [main.js](file://main.js#L97-L107)

## 结论
GitAutoCherryPick在macOS平台上提供了完整的功能支持，包括应用签名、沙盒权限模型适配、Electron特性支持以及Git操作集成。通过本文档提供的故障排除指南，用户可以有效解决常见的macOS兼容性问题。

主要优势：
1. **完整的macOS支持**：支持从macOS 10.15到最新版本
2. **硬件兼容性**：同时支持Intel和Apple Silicon芯片
3. **安全可靠**：严格的沙盒权限模型和应用签名
4. **用户体验**：原生的macOS集成体验

建议的最佳实践：
1. 确保使用最新版本的macOS和Git
2. 正确配置应用权限和签名
3. 使用系统文件对话框进行文件访问
4. 定期更新应用以获得最新的安全补丁