// Git Auto Cherry-Pick - 渲染进程脚本

// ============== 状态管理 ==============
const state = {
  repos: [],           // 已添加的仓库列表
  configs: [],         // 已保存的配置组合
  sourceRepo: null,    // 当前选中的源仓库
  sourceBranch: null,  // 当前选中的源分支
  commits: [],         // 当前分支的 commit 列表
  allCommits: [],      // 所有已加载的 commits（用于分页）
  selectedCommits: [], // 已选中的 commits
  targets: [],         // 已添加的目标列表 [{repoPath, repoName, branch}]
  commitOffset: 0,     // 当前加载的 commit 偏移量
  commitLimit: 50,     // 每次加载的 commit 数量
  hasMoreCommits: false, // 是否有更多 commits
  noticeCollapsed: false, // 使用须知是否收起
  logHeight: 150,      // 日志区域高度
  isLogExpanded: false, // 日志区域是否展开
  isExecuting: false,  // 是否正在执行
  pendingConfigName: null, // 待保存的配置名（用于覆盖确认）
  windowWidth: 1000,   // 窗口宽度
  windowHeight: 750,   // 窗口高度
  logWasExpandedBeforeExecution: false  // 执行前日志是否已展开
};

// ============== DOM 元素引用 ==============
const elements = {
  // 提示区域
  noticeToggle: document.getElementById('notice-toggle'),
  noticeContent: document.getElementById('notice-content'),
  noticeToggleText: document.getElementById('notice-toggle-text'),
  
  // 工具栏
  configSelect: document.getElementById('config-select'),
  btnManageConfig: document.getElementById('btn-manage-config'),
  btnManageRepo: document.getElementById('btn-manage-repo'),
  
  // 源面板
  sourceRepo: document.getElementById('source-repo'),
  sourceBranch: document.getElementById('source-branch'),
  
  // 目标面板
  targetList: document.getElementById('target-list'),
  btnAddTarget: document.getElementById('btn-add-target'),
  
  // 提交面板
  commitSearch: document.getElementById('commit-search'),
  btnSelectAll: document.getElementById('btn-select-all'),
  commitItems: document.getElementById('commit-items'),
  commitCount: document.getElementById('commit-count'),
  selectedCommitCount: document.getElementById('selected-commit-count'),
  btnLoadMore: document.getElementById('btn-load-more'),
  
  // 操作按钮
  btnSaveConfig: document.getElementById('btn-save-config'),
  btnExecute: document.getElementById('btn-execute'),
  
  // 日志
  logSection: document.getElementById('log-section'),
  logToggle: document.getElementById('log-toggle'),
  logContent: document.getElementById('log-content'),
  logToggleText: document.getElementById('log-toggle-text'),
  btnClearLog: document.getElementById('btn-clear-log'),
  logResizeHandle: document.getElementById('log-resize-handle'),
  
  // Loading
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingSubtext: document.getElementById('loading-subtext'),
  
  // 窗口控制
  btnMinimize: document.getElementById('btn-minimize'),
  btnClose: document.getElementById('btn-close'),
};

// ============== 工具函数 ==============
function formatTime(date) {
  const now = new Date();
  const diff = now - date;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

function getTimeString() {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

function log(message, type = 'info') {
  const logContent = elements.logContent;
  const line = document.createElement('div');
  line.className = 'log-line';
  line.innerHTML = `<span class="time">[${getTimeString()}]</span> <span class="${type}">${message}</span>`;
  logContent.appendChild(line);
  logContent.scrollTop = logContent.scrollHeight;
}

function logCmd(command) {
  const logContent = elements.logContent;
  const line = document.createElement('div');
  line.className = 'log-line';
  line.innerHTML = `<span class="time">[${getTimeString()}]</span> <span class="cmd">$ ${command}</span>`;
  logContent.appendChild(line);
  logContent.scrollTop = logContent.scrollHeight;
}

// ============== Loading 控制 ==============
function showLoading(text = '正在执行 Cherry-pick...') {
  state.isExecuting = true;
  document.querySelector('.loading-text').textContent = text;
  elements.loadingOverlay.classList.add('active');
}

function hideLoading() {
  state.isExecuting = false;
  elements.loadingOverlay.classList.remove('active');
}

// 恢复执行前的日志状态
function restoreLogState() {
  // 如果执行前日志是收起状态，而现在是展开的，则恢复收起状态
  if (!state.logWasExpandedBeforeExecution && state.isLogExpanded) {
    elements.logContent.classList.remove('expanded');
    elements.logToggleText.innerHTML = '展开 &#9660;';
    state.isLogExpanded = false;
    saveState();
    log('执行完成，日志已恢复到之前状态', 'info');
  }
  // 重置标志位
  state.logWasExpandedBeforeExecution = false;
}

function updateLoadingText(text) {
  elements.loadingSubtext.textContent = text;
}

// ============== UI 更新函数 ==============
function updateCommitList(commits, append = false) {
  if (!commits || commits.length === 0) {
    if (!append) {
      elements.commitItems.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">&#128193;</div>
          <div>暂无提交</div>
        </div>
      `;
      elements.commitCount.textContent = '0 个提交';
    }
    return;
  }
  
  const html = commits.map((commit, index) => `
    <div class="list-item" data-hash="${commit.hash}" data-author="${commit.author}">
      <input type="checkbox" ${state.selectedCommits.includes(commit.hash) ? 'checked' : ''}>
      <span class="commit-hash">${commit.hash.slice(0, 7)}</span>
      <span class="commit-message" title="${commit.message}">${commit.message}</span>
      <span class="commit-author" title="${commit.author}">${commit.author}</span>
      <span class="commit-time">${formatTime(new Date(commit.date))}</span>
    </div>
  `).join('');
  
  if (append) {
    elements.commitItems.insertAdjacentHTML('beforeend', html);
  } else {
    elements.commitItems.innerHTML = html;
  }
  
  elements.commitCount.textContent = `${state.allCommits.length} 个提交`;
  elements.btnLoadMore.disabled = !state.hasMoreCommits;
  
  bindCommitEvents();
}

function bindCommitEvents() {
  elements.commitItems.querySelectorAll('.list-item').forEach(item => {
    item.onclick = (e) => {
      if (e.target.type !== 'checkbox') {
        const checkbox = item.querySelector('input[type="checkbox"]');
        checkbox.checked = !checkbox.checked;
      }
      const hash = item.dataset.hash;
      toggleCommitSelection(hash);
    };
  });
}

function updateTargetList() {
  try {
    if (state.targets.length === 0) {
      elements.targetList.innerHTML = `
        <div class="empty-state-small">
          <div>点击上方按钮添加目标</div>
        </div>
      `;
      return;
    }
    
    // 生成仓库选项
    const repoOptions = state.repos.map(repo => 
      `<option value="${repo.path}">${repo.name}</option>`
    ).join('');
    
    elements.targetList.innerHTML = state.targets.map((target, index) => {
      // 为每个目标生成分支选项
      const targetRepo = state.repos.find(r => r.path === target.repoPath);
      const branchOptions = targetRepo ?
        (targetRepo.branches || []).map(branch =>
          branchOptionHtml(branch, branch === target.branch)
        ).join('') :
        (target.branch ? branchOptionHtml(target.branch, true) : '');
      return `
        <div class="target-item" data-index="${index}">
          <div class="panel-row">
            <label>仓库:</label>
            <select class="target-repo-select" data-index="${index}">
              <option value="">选择仓库...</option>
              ${repoOptions}
            </select>
          </div>
          <div class="panel-row">
            <label>分支:</label>
            <select class="target-branch-select" data-index="${index}">
              <option value="">选择分支...</option>
              ${branchOptions}
            </select>
          </div>
          <div class="target-item-actions">
            <button class="target-item-remove" data-index="${index}" title="移除目标">&#10005; 移除</button>
          </div>
        </div>
      `;
    }).join('');
    
    // 绑定事件
    bindTargetEvents();
  } catch (error) {
    console.error('更新目标列表错误:', error);
    log(`更新目标列表失败: ${error.message}`, 'error');
  }
}

function bindTargetEvents() {
  // 绑定仓库选择事件
  elements.targetList.querySelectorAll('.target-repo-select').forEach(select => {
    const index = parseInt(select.dataset.index);
    select.value = state.targets[index].repoPath || '';
    
    select.addEventListener('change', (e) => {
      const index = parseInt(select.dataset.index);
      const repoPath = e.target.value;
      
      if (repoPath) {
        const repo = state.repos.find(r => r.path === repoPath);
        state.targets[index].repoPath = repoPath;
        state.targets[index].repoName = repo ? repo.name : repoPath;
        
        // 每次都从Git实时获取分支列表，同时更新缓存
        const branchSelect = select.closest('.target-item').querySelector('.target-branch-select');
        if (window.electronAPI) {
          showLoading('正在获取分支列表...');
          window.electronAPI.getBranches(repoPath).then(branches => {
            hideLoading();
            updateBranchDropdown(branchSelect, branches);
            // 更新仓库的分支缓存，确保重新渲染时不丢失新分支
            const repoIndex = state.repos.findIndex(r => r.path === repoPath);
            if (repoIndex !== -1) {
              state.repos[repoIndex].branches = branches;
            }
            log(`✅ 已获取 ${branches.length} 个分支 from ${repo ? repo.name : repoPath}`, 'success');
          }).catch(error => {
            hideLoading();
            log(`❌ 获取分支列表失败 (${repo ? repo.name : repoPath}): ${error.message}`, 'error');
            branchSelect.innerHTML = '<option value="">选择分支...</option>';
          });
        } else {
          branchSelect.innerHTML = '<option value="">选择分支...</option>';
        }
        
        log(`目标${index + 1}仓库已更改为: ${state.targets[index].repoName}`, 'info');
      } else {
        state.targets[index].repoPath = '';
        state.targets[index].repoName = '';
        state.targets[index].branch = '';
      }
    });
  });
  
  // 绑定分支选择事件
  elements.targetList.querySelectorAll('.target-branch-select').forEach(select => {
    select.addEventListener('change', (e) => {
      const index = parseInt(select.dataset.index);
      const branch = e.target.value;
      
      if (branch) {
        state.targets[index].branch = branch;
        log(`目标${index + 1}分支已更改为: ${branch}`, 'info');
      } else {
        state.targets[index].branch = '';
      }
    });
  });
  
  // 绑定删除按钮事件
  elements.targetList.querySelectorAll('.target-item-remove').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const index = parseInt(btn.dataset.index);
      const target = state.targets[index];
      state.targets.splice(index, 1);
      updateTargetList();
      log(`已移除目标: ${target.repoName} / ${target.branch}`, 'info');
    };
  });
}

function updateSelectedCounts() {
  elements.selectedCommitCount.textContent = state.selectedCommits.length;
}

function updateRepoDropdowns() {
  const options = state.repos.map(repo => 
    `<option value="${repo.path}">${repo.name}</option>`
  ).join('');
  
  elements.sourceRepo.innerHTML = `<option value="">选择仓库...</option>${options}`;
  // targetRepo元素已被移除，不再需要更新
}

function updateBranchDropdown(selectElement, branches) {
  if (!branches || branches.length === 0) {
    selectElement.innerHTML = '<option value="">选择分支...</option>';
    return;
  }
  
  const options = branches.map(branch => branchOptionHtml(branch)).join('');
  
  selectElement.innerHTML = `<option value="">选择分支...</option>${options}`;
}

function branchOptionHtml(branch, selected = false) {
  const maxDisplayLen = 30;
  const displayText = branch.length > maxDisplayLen
    ? branch.substring(0, maxDisplayLen - 3) + '...'
    : branch;
  const sel = selected ? ' selected' : '';
  return `<option value="${branch}"${sel} title="${branch}">${displayText}</option>`;
}

// ============== 选择状态管理 ==============
function toggleCommitSelection(hash) {
  const index = state.selectedCommits.indexOf(hash);
  if (index === -1) {
    state.selectedCommits.push(hash);
  } else {
    state.selectedCommits.splice(index, 1);
  }
  updateSelectedCounts();
}

function selectAllCommits() {
  const visibleCommits = state.commits;
  const allSelected = visibleCommits.every(c => state.selectedCommits.includes(c.hash));
  
  if (allSelected) {
    visibleCommits.forEach(c => {
      const idx = state.selectedCommits.indexOf(c.hash);
      if (idx !== -1) state.selectedCommits.splice(idx, 1);
    });
  } else {
    visibleCommits.forEach(c => {
      if (!state.selectedCommits.includes(c.hash)) {
        state.selectedCommits.push(c.hash);
      }
    });
  }
  
  updateCommitList(state.commits);
  updateSelectedCounts();
}

// ============== 模态框管理 ==============
function showModal(id) {
  document.getElementById(id).classList.add('active');
}

function hideModal(id) {
  document.getElementById(id).classList.remove('active');
}

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => {
    hideModal(btn.dataset.close);
  });
});

// 移除点击空白处关闭弹窗的功能
// document.querySelectorAll('.modal-overlay').forEach(overlay => {
//   overlay.addEventListener('click', (e) => {
//     if (e.target === overlay) {
//       overlay.classList.remove('active');
//     }
//   });
// });

// ============== 日志区域拖拽调整高度 ==============
let isResizingLog = false;
let startY = 0;
let startHeight = 0;

elements.logResizeHandle.addEventListener('mousedown', (e) => {
  isResizingLog = true;
  startY = e.clientY;
  startHeight = elements.logContent.offsetHeight;
  document.body.style.cursor = 'ns-resize';
  e.preventDefault();
});

document.addEventListener('mousemove', (e) => {
  if (!isResizingLog) return;
  
  const diff = startY - e.clientY;
  const newHeight = Math.min(Math.max(startHeight + diff, 80), 400);
  elements.logContent.style.height = newHeight + 'px';
  state.logHeight = newHeight;
});

document.addEventListener('mouseup', () => {
  if (isResizingLog) {
    isResizingLog = false;
    document.body.style.cursor = '';
    saveState();
  }
});

// ============== 事件绑定 ==============
// 提示区域折叠（记住状态）
elements.noticeToggle.addEventListener('click', () => {
  const isExpanded = elements.noticeContent.classList.toggle('expanded');
  state.noticeCollapsed = !isExpanded;
  elements.noticeToggleText.innerHTML = isExpanded ? '收起 &#9650;' : '展开 &#9660;';
  saveState();
});

// 日志区域折叠
elements.logToggle.addEventListener('click', (e) => {
  if (e.target.id === 'btn-clear-log') return;
  const isExpanded = elements.logContent.classList.toggle('expanded');
  elements.logToggleText.innerHTML = isExpanded ? '收起 &#9650;' : '展开 &#9660;';
  state.isLogExpanded = isExpanded;
  saveState();
});

// 清空日志
elements.btnClearLog.addEventListener('click', (e) => {
  e.stopPropagation();
  elements.logContent.innerHTML = `
    <div class="log-line">
      <span class="time">[${getTimeString()}]</span>
      <span class="info">日志已清空</span>
    </div>
  `;
});

// 全选按钮
elements.btnSelectAll.addEventListener('click', selectAllCommits);

// 加载更多按钮
elements.btnLoadMore.addEventListener('click', loadMoreCommits);

// 刷新提交列表按钮
document.getElementById('btn-refresh-commits').addEventListener('click', async () => {
  if (!state.sourceRepo || !state.sourceBranch) {
    log('请先选择源仓库和分支', 'warning');
    return;
  }
  
  log('正在刷新提交列表...', 'info');
  
  // 保存当前的分页状态
  const currentOffset = state.commitOffset;
  
  // 重置分页状态以获取最新提交
  state.commitOffset = 0;
  
  try {
    await loadCommits();
    log('提交列表刷新完成', 'success');
  } catch (error) {
    // 如果刷新失败，恢复原来的分页状态
    state.commitOffset = currentOffset;
    log(`刷新失败: ${error.message}`, 'error');
  }
});

// 管理仓库按钮
elements.btnManageRepo.addEventListener('click', () => {
  renderRepoList();
  showModal('modal-repos');
});

// 管理组合按钮
elements.btnManageConfig.addEventListener('click', () => {
  renderConfigList();
  showModal('modal-configs');
});

// 保存组合按钮
elements.btnSaveConfig.addEventListener('click', () => {
  renderConfigPreview();
  showModal('modal-save-config');
});

// 添加目标按钮
elements.btnAddTarget.addEventListener('click', () => {
  try {
    // 添加一个空的目标
    state.targets.push({
      repoPath: '',
      repoName: '',
      branch: ''
    });
    
    updateTargetList();
    log(`已添加新的目标项，请选择仓库和分支`, 'info');
  } catch (error) {
    console.error('添加目标错误:', error);
    log(`添加目标失败: ${error.message}`, 'error');
  }
});



// 目标仓库选择变化（已移除，因为目标现在使用常驻下拉选择器）

// 执行按钮
elements.btnExecute.addEventListener('click', () => {
  if (state.isExecuting) return;
  
  if (state.selectedCommits.length === 0) {
    log('请先选择要 cherry-pick 的提交', 'error');
    return;
  }
  if (state.targets.length === 0) {
    log('请先添加目标仓库和分支', 'error');
    return;
  }
  
  renderConfirmModal();
  showModal('modal-confirm');
});

// 确认执行
document.getElementById('btn-confirm-execute').addEventListener('click', () => {
  hideModal('modal-confirm');
  executeCherryPick();
});

// 源仓库选择变化
elements.sourceRepo.addEventListener('change', async (e) => {
  state.sourceRepo = e.target.value;
  state.sourceBranch = null;
  state.commits = [];
  state.allCommits = [];
  state.selectedCommits = [];
  state.commitOffset = 0;
  state.hasMoreCommits = false;
  
  if (state.sourceRepo) {
    // 每次都从Git实时获取分支列表，不使用缓存
    if (window.electronAPI) {
      try {
        showLoading('正在获取分支列表...');
        const branches = await window.electronAPI.getBranches(state.sourceRepo);
        hideLoading();
        updateBranchDropdown(elements.sourceBranch, branches);
        // 更新仓库的分支缓存，确保重新渲染时不丢失新分支
        const repoIndex = state.repos.findIndex(r => r.path === state.sourceRepo);
        if (repoIndex !== -1) {
          state.repos[repoIndex].branches = branches;
        }
        const repo = state.repos.find(r => r.path === state.sourceRepo);
        log(`✅ 已获取 ${branches.length} 个分支 from ${repo ? repo.name : state.sourceRepo}`, 'success');
      } catch (error) {
        hideLoading();
        log(`获取分支列表失败: ${error.message}`, 'error');
        updateBranchDropdown(elements.sourceBranch, []);
      }
    }
  } else {
    updateBranchDropdown(elements.sourceBranch, []);
  }
  
  updateCommitList([]);
  updateSelectedCounts();
});

// 源分支选择变化
elements.sourceBranch.addEventListener('change', async (e) => {
  state.sourceBranch = e.target.value;
  state.commits = [];
  state.allCommits = [];
  state.selectedCommits = [];
  state.commitOffset = 0;
  state.hasMoreCommits = false;
  
  if (state.sourceBranch) {
    await loadCommits();
  } else {
    updateCommitList([]);
  }
  
  updateSelectedCounts();
});

// 搜索提交
let searchTimeout;

function filterCommits(searchTerm) {
  const term = searchTerm.toLowerCase().trim();
  
  if (!term) {
    // 如果搜索词为空，显示所有提交
    state.commits = [...state.allCommits];
  } else {
    // 根据搜索词过滤提交（消息、作者或提交哈希）
    state.commits = state.allCommits.filter(commit => 
      commit.message.toLowerCase().includes(term) || 
      commit.author.toLowerCase().includes(term) ||
      commit.hash.toLowerCase().includes(term)
    );
  }
  
  updateCommitList(state.commits);
  updateSelectedCounts();
}

// 在搜索后重新加载更多时，需要考虑搜索状态
elements.commitSearch.addEventListener('input', (e) => {
  // 防抖处理，避免频繁搜索
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => {
    filterCommits(e.target.value);
  }, 300);
});

// 窗口控制
elements.btnMinimize.addEventListener('click', () => {
  if (window.electronAPI) window.electronAPI.minimize();
});

elements.btnClose.addEventListener('click', () => {
  if (window.electronAPI) window.electronAPI.close();
});

// ============== 加载 Commits ==============
async function loadCommits() {
  if (!state.sourceRepo || !state.sourceBranch) return;
  
  if (window.electronAPI) {
    const commits = await window.electronAPI.getCommits(state.sourceRepo, state.sourceBranch, state.commitLimit, state.commitOffset);
    state.allCommits = commits;
    state.commits = commits;
    state.hasMoreCommits = commits.length >= state.commitLimit;
    state.commitOffset = commits.length;
    updateCommitList(commits);
  } else {
    const mockCommits = Array.from({ length: 30 }, (_, i) => ({
      hash: `abc${String(i).padStart(4, '0')}def1234567890`,
      message: `feat: 模拟提交消息 ${i + 1}`,
      date: new Date(Date.now() - i * 3600000).toISOString(),
      author: 'Developer'
    }));
    state.allCommits = mockCommits;
    state.commits = mockCommits;
    state.hasMoreCommits = true;
    state.commitOffset = mockCommits.length;
    updateCommitList(mockCommits);
  }
}

async function loadMoreCommits() {
  if (!state.sourceRepo || !state.sourceBranch || !state.hasMoreCommits) return;
  
  if (window.electronAPI) {
    const newCommits = await window.electronAPI.getCommits(state.sourceRepo, state.sourceBranch, state.commitLimit, state.commitOffset);
    state.allCommits = [...state.allCommits, ...newCommits];
    state.commits = [...state.commits, ...newCommits];
    state.hasMoreCommits = newCommits.length >= state.commitLimit;
    state.commitOffset += newCommits.length;
    updateCommitList(newCommits, true); // 只传递新加载的提交进行追加
  } else {
    const more = Array.from({ length: 20 }, (_, i) => ({
      hash: `xyz${String(state.commitOffset + i).padStart(4, '0')}def1234567890`,
      message: `feat: 更多模拟提交 ${state.commitOffset + i + 1}`,
      date: new Date(Date.now() - (state.commitOffset + i) * 3600000).toISOString(),
      author: 'Developer'
    }));
    state.allCommits = [...state.allCommits, ...more];
    state.commits = [...state.commits, ...more];
    state.commitOffset += more.length;
    state.hasMoreCommits = state.commitOffset < 100;
    updateCommitList(more, true); // 只传递新加载的提交进行追加
  }
  
  log(`已加载 ${state.allCommits.length} 个提交`, 'info');
}

// ============== 渲染函数 ==============
function renderRepoList() {
  const container = document.getElementById('repo-list');
  if (state.repos.length === 0) {
    container.innerHTML = '<div style="color: #888; text-align: center; padding: 20px;">暂无仓库，请添加</div>';
    return;
  }
  
  container.innerHTML = state.repos.map((repo, index) => `
    <div class="conflict-item">
      <div>
        <div style="color: #81d4fa;">${repo.name}</div>
        <div style="font-size: 11px; color: #666; margin-top: 4px;">${repo.path}</div>
      </div>
      <button class="btn btn-secondary btn-small repo-delete-btn" data-index="${index}">删除</button>
    </div>
  `).join('');
  
  // 为删除按钮添加事件监听器
  document.querySelectorAll('.repo-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const index = parseInt(btn.dataset.index);
      removeRepo(index);
    });
  });
}

function renderConfigList() {
  const container = document.getElementById('config-list');
  if (state.configs.length === 0) {
    container.innerHTML = '<div style="color: #888; text-align: center; padding: 20px;">暂无保存的配置组合</div>';
    return;
  }
  
  container.innerHTML = state.configs.map((config, index) => `
    <div class="conflict-item">
      <div>
        <div style="color: #e0e0e0;">${config.name}</div>
        <div style="font-size: 11px; color: #666; margin-top: 4px;">
          ${config.sourceRepoName} / ${config.sourceBranch} → ${config.targets.length} 个目标
        </div>
      </div>
      <button class="btn btn-secondary btn-small config-delete-btn" data-index="${index}">删除</button>
    </div>
  `).join('');
  
  // 为删除按钮添加事件监听器
  document.querySelectorAll('.config-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const index = parseInt(btn.dataset.index);
      removeConfig(index);
    });
  });
  
  // 为仓库删除按钮添加事件监听器
  document.querySelectorAll('.repo-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const index = parseInt(btn.dataset.index);
      removeRepo(index);
    });
  });
}

function renderConfigPreview() {
  const sourceRepo = state.repos.find(r => r.path === state.sourceRepo);
  const preview = document.getElementById('config-preview');
  
  let html = `
    <div class="config-preview-section">
      <div class="config-preview-label">源:</div>
      <div class="config-preview-value">${sourceRepo ? sourceRepo.name : state.sourceRepo || '未选择'} / ${state.sourceBranch || '未选择'}</div>
    </div>
    <div class="config-preview-section">
      <div class="config-preview-label">目标:</div>
  `;
  
  if (state.targets.length === 0) {
    html += '<div class="config-preview-value" style="color: #888;">未添加目标</div>';
  } else {
    html += state.targets.map(t => 
      `<div class="config-preview-value">→ ${t.repoName} / ${t.branch}</div>`
    ).join('');
  }
  
  html += '</div>';
  preview.innerHTML = html;
}

function renderConfirmModal() {
  const sourceRepo = state.repos.find(r => r.path === state.sourceRepo);
  document.getElementById('confirm-source').textContent = 
    `${sourceRepo ? sourceRepo.name : state.sourceRepo} / ${state.sourceBranch}`;
  
  document.getElementById('confirm-commits').innerHTML = 
    state.selectedCommits.slice(0, 10).map(hash => {
      const commit = state.allCommits.find(c => c.hash === hash);
      return `<div class="confirm-commit">${hash.slice(0, 7)} - ${commit ? commit.message : ''}</div>`;
    }).join('') + (state.selectedCommits.length > 10 ? `<div class="confirm-commit">... 还有 ${state.selectedCommits.length - 10} 个</div>` : '');
  
  document.getElementById('confirm-targets').innerHTML = 
    state.targets.map(t => `
      <div class="confirm-target">${t.repoName} / ${t.branch}</div>
    `).join('');
}


// ============== 全局函数 ==============
window.removeRepo = function(index) {
  state.repos.splice(index, 1);
  saveState();
  renderRepoList();
  updateRepoDropdowns();
};

window.removeConfig = function(index) {
  state.configs.splice(index, 1);
  saveState();
  renderConfigList();
  updateConfigDropdown();
};

// ============== 添加仓库 ==============
document.getElementById('btn-add-repo').addEventListener('click', async () => {
  if (window.electronAPI) {
    const result = await window.electronAPI.selectFolder();
    if (result) {
      if (state.repos.some(r => r.path === result.path)) {
        log('该仓库已添加', 'error');
        return;
      }
      
      state.repos.push({
        path: result.path,
        name: result.name,
        branches: result.branches || []
      });
      
      saveState();
      renderRepoList();
      updateRepoDropdowns();
      log(`已添加仓库: ${result.name}`, 'success');
    }
  } else {
    const mockRepo = {
      path: `/path/to/repo-${state.repos.length + 1}`,
      name: `Repo-${state.repos.length + 1}`,
      branches: ['main', 'develop', 'en_main', 'cn_main', 'feature-x', 'release']
    };
    state.repos.push(mockRepo);
    saveState();
    renderRepoList();
    updateRepoDropdowns();
  }
});

// ============== 保存组合（带覆盖确认） ==============
document.getElementById('btn-do-save-config').addEventListener('click', () => {
  const name = document.getElementById('config-name').value.trim();
  if (!name) {
    log('请输入组合名称', 'error');
    return;
  }
  
  if (!state.sourceRepo || !state.sourceBranch) {
    log('请先选择源仓库和分支', 'error');
    return;
  }
  
  if (state.targets.length === 0) {
    log('请先添加目标', 'error');
    return;
  }
  
  // 检查是否存在同名配置
  const existingIndex = state.configs.findIndex(c => c.name === name);
  if (existingIndex !== -1) {
    state.pendingConfigName = name;
    document.getElementById('overwrite-name').textContent = name;
    hideModal('modal-save-config');
    showModal('modal-overwrite');
    return;
  }
  
  doSaveConfig(name);
});

// 确认覆盖
document.getElementById('btn-confirm-overwrite').addEventListener('click', () => {
  if (state.pendingConfigName) {
    // 删除旧配置
    const existingIndex = state.configs.findIndex(c => c.name === state.pendingConfigName);
    if (existingIndex !== -1) {
      state.configs.splice(existingIndex, 1);
    }
    doSaveConfig(state.pendingConfigName);
    state.pendingConfigName = null;
  }
  hideModal('modal-overwrite');
});

function doSaveConfig(name) {
  const sourceRepo = state.repos.find(r => r.path === state.sourceRepo);
  
  const config = {
    name,
    sourceRepo: state.sourceRepo,
    sourceRepoName: sourceRepo ? sourceRepo.name : state.sourceRepo,
    sourceBranch: state.sourceBranch,
    targets: state.targets.map(t => ({
      repoPath: t.repoPath,
      repoName: t.repoName,
      branch: t.branch
    }))
  };
  
  state.configs.push(config);
  saveState();
  updateConfigDropdown();
  hideModal('modal-save-config');
  document.getElementById('config-name').value = '';
  log(`已保存配置组合: ${name}`, 'success');
}

// ============== 加载配置组合 ==============
elements.configSelect.addEventListener('change', async (e) => {
  const index = parseInt(e.target.value);
  if (isNaN(index)) return;
  
  const config = state.configs[index];
  if (!config) return;
  
  state.sourceRepo = config.sourceRepo;
  state.sourceBranch = config.sourceBranch;
  elements.sourceRepo.value = config.sourceRepo;
  
  const repo = state.repos.find(r => r.path === config.sourceRepo);
  if (repo && repo.branches) {
    updateBranchDropdown(elements.sourceBranch, repo.branches);
    elements.sourceBranch.value = config.sourceBranch;
  }
  
  state.targets = config.targets.map(t => ({
    repoPath: t.repoPath,
    repoName: t.repoName,
    branch: t.branch
  }));
  
  updateTargetList();
  
  // 重置提交相关状态
  state.commits = [];
  state.allCommits = [];
  state.selectedCommits = [];
  state.commitOffset = 0;
  state.hasMoreCommits = false;
  
  // 如果配置中有有效的分支，加载提交列表
  if (config.sourceBranch) {
    await loadCommits();
  } else {
    updateCommitList([]);
  }
  
  log(`已加载配置组合: ${config.name}`, 'info');
  // 刷新所有仓库的分支缓存
  refreshAllRepoBranches();
});

function updateConfigDropdown() {
  elements.configSelect.innerHTML = '<option value="">选择已保存的组合...</option>' +
    state.configs.map((c, i) => `<option value="${i}">${c.name}</option>`).join('');
}

// ============== Cherry-pick 执行 ==============
async function executeCherryPick() {
  showLoading('正在执行 Cherry-pick...');
  log('开始执行 Cherry-pick...', 'info');
  
  // 按时间升序排列提交（最早的先 cherry-pick，避免依赖顺序错误）
  state.selectedCommits.sort((a, b) => {
    const ca = state.allCommits.find(c => c.hash === a)
    const cb = state.allCommits.find(c => c.hash === b)
    if (ca && cb) return new Date(ca.date) - new Date(cb.date)
    return 0
  })
  
  // 记录执行前的日志展开状态
  state.logWasExpandedBeforeExecution = state.isLogExpanded;
  
  // 只有当日志区域未展开时才自动展开
  if (!state.isLogExpanded) {
    elements.logContent.classList.add('expanded');
    elements.logToggleText.innerHTML = '收起 &#9650;';
    state.isLogExpanded = true;
    saveState();
  }
  
  if (!window.electronAPI) {
    // 模拟执行
    const mockResults = [];
    for (const target of state.targets) {
      updateLoadingText(`正在处理 ${target.repoName}...`);
      
      logCmd(`cd "${target.repoPath}"`);
      await sleep(200);
      
      logCmd('git stash');
      log(`${target.repoName}: 已保存工作区`, 'info');
      await sleep(500);
      
      logCmd(`git fetch origin "${state.sourceBranch}"`);
      log(`${target.repoName}: 已获取源分支最新代码`, 'info');
      await sleep(500);
      
      logCmd(`git checkout ${target.branch}`);
      log(`${target.repoName}: 已切换到 ${target.branch}`, 'info');
      await sleep(300);
      
      logCmd(`git pull --ff-only origin "${target.branch}"`);
      log(`${target.repoName}: 已拉取最新代码`, 'info');
      await sleep(300);
      
      for (const hash of state.selectedCommits) {
        logCmd(`git cherry-pick ${hash}`);
        await sleep(300);
        log(`${target.repoName}: cherry-pick ${hash.slice(0, 7)} 成功`, 'success');
      }
      
      // 模拟推送
      logCmd(`git push origin ${target.branch}`);
      await sleep(500);
      log(`${target.repoName}: 推送 ${target.branch} 成功`, 'success');
      
      mockResults.push({
        repoPath: target.repoPath,
        branch: target.branch,
        success: true,
        pushed: true
      });
    }
    
    hideLoading();
    // 执行结束后恢复日志状态
    restoreLogState();
    log('全部完成!', 'success');
    renderCompletionSummary(mockResults);
    return;
  }
  
  const result = await window.electronAPI.executeCherryPick({
    sourceRepo: state.sourceRepo,
    sourceBranch: state.sourceBranch,
    commits: state.selectedCommits,
    targets: state.targets.map(t => ({ repoPath: t.repoPath, branch: t.branch }))
  });
  
  hideLoading();
  
  // 执行结束后恢复日志状态
  restoreLogState();
  
  // 显示执行结果摘要（包括成功和失败的目标）
  renderCompletionSummary(result.results);
}

function renderCompletionSummary(results) {
  // 统计执行结果
  const successCount = results.filter(r => r.success && r.pushed).length;
  const pushFailCount = results.filter(r => r.success && !r.pushed).length;
  const failCount = results.filter(r => !r.success).length;
  
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━', 'info');
  log(`执行结果摘要:`, 'info');
  
  results.forEach(r => {
    const repoName = r.repoPath ? r.repoPath.split(/[\\/]/).pop() : 'unknown';
    if (r.success && r.pushed) {
      log(`  ✅ ${repoName} / ${r.branch} - 成功`, 'success');
    } else if (r.success && !r.pushed) {
      log(`  ⚠️ ${repoName} / ${r.branch} - cherry-pick 成功但推送失败，已保留结果，请自行推送`, 'warning');
    } else {
      const failType = r.failType === 'conflict' ? '冲突' : '失败';
      // 解析错误信息
      let errorMsg = r.error || '未知原因';
      try {
        const parsed = JSON.parse(errorMsg);
        errorMsg = parsed.stderr || parsed.error || parsed.stdout || errorMsg;
      } catch (e) {
        // 不是JSON，直接使用
      }
      // 取前几行信息，避免被截断
      const lines = errorMsg.split('\n').filter(l => l.trim());
      const displayLines = lines.slice(0, 4);
      const displayText = displayLines.join(' | ');
      const summary = lines.length > 4 ? `${displayText} | ...` : displayText;
      log(`  ❌ ${repoName} / ${r.branch} - ${failType}: ${summary}`, 'error');
    }
  });
  
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━', 'info');
  
  if (failCount === 0 && pushFailCount === 0) {
    log(`全部完成! ${successCount} 个目标已成功应用并推送`, 'success');
    // 全部成功也弹窗确认
    showCompletionDialog(results, successCount, pushFailCount, failCount);
  } else {
    const msgs = [];
    if (successCount > 0) msgs.push(`${successCount} 个成功`);
    if (pushFailCount > 0) msgs.push(`${pushFailCount} 个待推送`);
    if (failCount > 0) msgs.push(`${failCount} 个失败`);
    log(`执行结果: ${msgs.join(', ')}`, 'warning');
    if (pushFailCount > 0) {
      // 检查同一仓库是否有多个分支push失败
      const pushFailed = results.filter(r => r.success && !r.pushed);
      const repoMap = {};
      pushFailed.forEach(r => {
        if (!repoMap[r.repoPath]) repoMap[r.repoPath] = [];
        repoMap[r.repoPath].push(r.branch);
      });
      for (const repoPath of Object.keys(repoMap)) {
        const repoName = repoPath.split(/[\\/]/).pop();
        const branches = repoMap[repoPath];
        if (branches.length > 1) {
          log(`⚠️ ${repoName} 有 ${branches.length} 个分支待推送: ${branches.join(', ')}`, 'warning');
          log(`  当前已切到 ${branches[0]}，推送后请切换处理其他分支`, 'info');
        } else {
          log(`已切到 ${repoName} / ${branches[0]}，可直接推送`, 'info');
        }
      }
    }
    if (failCount > 0) {
      log(`失败的目标请使用 UGit 手动处理`, 'info');
    }
    // 有失败时弹出提示框，确保用户注意到
    showCompletionDialog(results, successCount, pushFailCount, failCount);
  }
}

function renderPushConfirmModal() {
  // 保留函数以兼容旧代码调用，实际不再使用
}

// 执行完成提示对话框（有失败时弹出）
function showCompletionDialog(results, successCount, pushFailCount, failCount) {
  try {
    const dialog = document.createElement('div');
    dialog.id = 'completion-dialog';
    dialog.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(0,0,0,0.7); display: flex; justify-content: center;
      align-items: center; z-index: 2000;
    `;

    const content = document.createElement('div');
    content.style.cssText = `
      background: #2d2d2d; border-radius: 8px; padding: 24px;
      max-width: 600px; width: 90%; max-height: 80vh; overflow-y: auto;
      box-shadow: 0 8px 32px rgba(0,0,0,0.5);
    `;

    // 标题
    const allSuccess = failCount === 0 && pushFailCount === 0;
    const title = document.createElement('div');
    title.style.cssText = `color:${allSuccess ? '#4caf50' : '#ff9800'};font-size:18px;font-weight:bold;margin-bottom:16px;text-align:center;`;
    title.textContent = allSuccess ? '✅ 全部完成' : '⚠️ 执行完成 - 部分目标失败';

    // 结果列表
    const listDiv = document.createElement('div');
    listDiv.style.cssText = `
      margin-bottom: 20px; background: #1e1e1e; border-radius: 4px;
      padding: 12px; border: 1px solid #333; max-height: 300px; overflow-y: auto;
    `;

    results.forEach(r => {
      const repoName = r.repoPath ? r.repoPath.split(/[\\/]/).pop() : 'unknown';
      const item = document.createElement('div');
      item.style.cssText = 'padding:8px 10px;border-bottom:1px solid #333;';

      if (r.success && r.pushed) {
        item.innerHTML = `<span style="color:#4caf50;">✅</span> ${repoName} / ${r.branch} <span style="color:#4caf50;font-size:12px;">成功</span>`;
      } else if (r.success && !r.pushed) {
        item.innerHTML = `<span style="color:#ffa726;">⚠️</span> ${repoName} / ${r.branch} <span style="color:#ffa726;font-size:12px;">cherry-pick成功，推送失败 - 请自行推送</span>`;
      } else {
        const failType = r.failType === 'conflict' ? '冲突' : '失败';
        // 解析错误信息，提取可读内容
        let errorMsg = r.error || '未知原因';
        try {
          const parsed = JSON.parse(errorMsg);
          errorMsg = parsed.stderr || parsed.error || parsed.stdout || errorMsg;
        } catch (e) {
          // 不是JSON，直接使用
        }
        // 显示更多错误行，避免被截断隐藏关键信息
        const lines = errorMsg.split('\n').filter(l => l.trim());
        const displayLines = lines.slice(0, 4);
        let displayText = displayLines.join(' | ');
        if (lines.length > 4) displayText += ' | ...';
        item.innerHTML = `<span style="color:#f44336;">❌</span> ${repoName} / ${r.branch} <span style="color:#f44336;font-size:12px;">${failType}: ${displayText}</span>`;
      }
      listDiv.appendChild(item);
    });

    // 提示
    const hint = document.createElement('div');
    hint.style.cssText = `
      color:${allSuccess ? '#4caf50' : '#4fc3f7'}; font-size:13px; margin-bottom:20px; padding:10px;
      background:${allSuccess ? 'rgba(76,175,80,0.1)' : 'rgba(79,195,247,0.1)'}; border-radius:4px; 
      border-left:3px solid ${allSuccess ? '#4caf50' : '#4fc3f7'};
    `;
    if (allSuccess) {
      hint.innerHTML = `✅ ${successCount} 个目标已全部成功应用并推送到远程`;
    } else {
      const hints = [];
      if (pushFailCount > 0) hints.push('• 推送失败的分支已保留 cherry-pick 结果，已切到失败分支，可直接推送');
      if (failCount > 0) hints.push('• Cherry-pick 失败的目标请使用 UGit 手动处理（本地仓库已恢复原状态）');
      hints.push('💡 具体错误详情请打开log窗口查看');
      hint.innerHTML = hints.join('<br>');
    }

    // 关闭按钮
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '我知道了';
    closeBtn.style.cssText = `
      display:block; margin:0 auto; padding:12px 32px; background:#4caf50;
      color:white; border:none; border-radius:4px; cursor:pointer; font-size:16px; font-weight:bold;
    `;
    closeBtn.onclick = () => document.body.removeChild(dialog);

    content.appendChild(title);
    content.appendChild(listDiv);
    content.appendChild(hint);
    content.appendChild(closeBtn);
    dialog.appendChild(content);
    
    // 阻止点击遮罩层关闭弹窗，强制用户点击按钮
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) e.stopPropagation();
    });
    // 阻止ESC键关闭
    const escHandler = (e) => {
      if (e.key === 'Escape') e.preventDefault();
    };
    document.addEventListener('keydown', escHandler);
    // 关闭时移除监听
    const origClose = closeBtn.onclick;
    closeBtn.onclick = (e) => {
      document.removeEventListener('keydown', escHandler);
      if (origClose) origClose(e);
    };
    
    document.body.appendChild(dialog);
  } catch (error) {
    console.error('showCompletionDialog 执行出错:', error);
  }
}

document.getElementById('btn-confirm-push').addEventListener('click', async () => {
  hideModal('modal-push');
  showLoading('正在推送...');
  log('开始推送...', 'info');
  
  if (!window.electronAPI) {
    for (const target of state.targets) {
      updateLoadingText(`正在推送 ${target.repoName}...`);
      logCmd(`git push origin ${target.branch}`);
      await sleep(500);
      log(`${target.repoName}: 推送成功`, 'success');
    }
    hideLoading();
    log('全部推送完成!', 'success');
    return;
  }
  
  try {
    const result = await window.electronAPI.pushAll(state.targets.map(t => ({ repoPath: t.repoPath, branch: t.branch })));
    hideLoading();
    
    if (result.success) {
      log(result.message || '全部推送完成!', 'success');
    } else {
      // 根据规范，只显示一次结构化错误信息，不重复显示详细内容
      log(result.message || '推送完成，但部分失败', 'warning');
      // 显示错误弹窗
      if (result.results && result.results.length > 0) {
        // 检查是否是推送阶段的错误
        const isPushError = result.message && result.message.includes('推送');
        
        if (isPushError) {
          // 推送错误：显示推送相关的错误信息和处理建议
          // 收集所有失败的详细错误信息
          let detailedErrorMessage = result.message || '推送过程中发生错误';
          if (result.results) {
            const failedResults = result.results.filter(r => !r.success);
            if (failedResults.length > 0) {
              detailedErrorMessage += '\n\n详细错误信息:\n';
              failedResults.forEach((failedResult, index) => {
                detailedErrorMessage += `\n${index + 1}. ${failedResult.repoName} (${failedResult.branch}):\n`;
                
                // 优先使用格式化后的错误信息，如果没有则处理原始错误
                let errorInfo = '';
                if (failedResult.formattedAlert) {
                  // 如果有预格式化的错误信息，直接使用
                  errorInfo = failedResult.formattedAlert;
                } else if (failedResult.error) {
                  // 处理原始错误对象
                  if (typeof failedResult.error === 'object' && failedResult.error.message) {
                    errorInfo = failedResult.error.message;
                  } else if (typeof failedResult.error === 'string') {
                    errorInfo = failedResult.error;
                  } else {
                    errorInfo = failedResult.message || '未知错误';
                  }
                  
                  // 处理换行符和转义字符
                  errorInfo = errorInfo
                    .replace(/\\n/g, '\n')      // 处理 \n 转义
                    .replace(/\\r/g, '\r')      // 处理 \r 转义
                    .replace(/\\t/g, '\t')      // 处理 \t 转义
                    .replace(/\\\\/g, '\\')     // 处理双反斜杠
                    .replace(/\n\s*$/g, '');    // 移除末尾空行
                } else {
                  errorInfo = failedResult.message || '未知错误';
                }
                
                detailedErrorMessage += errorInfo;
              });
            }
          }
          showPushErrorDialog(detailedErrorMessage);
        } else {
          // cherry-pick错误：显示工作区恢复选项
          const firstFailed = result.results.find(r => !r.success);
          if (firstFailed && firstFailed.repoPath) {
            showErrorResolutionDialog(result.message || '操作过程中发生错误', firstFailed.repoPath, null);
          } else {
            alert(result.message || '操作过程中发生错误');
          }
        }
      } else {
        alert(result.message || '操作过程中发生错误');
      }
    }
  } catch (error) {
    hideLoading();
    log(`推送执行失败: ${error.message}`, 'error');
    alert(`推送执行失败: ${error.message}`);
  }
});

// ============== 配置导出/导入 ==============
function exportConfig() {
  const configData = {
    repos: state.repos,
    configs: state.configs,
    timestamp: new Date().toISOString(),
    version: '1.0'
  };
  
  const dataStr = JSON.stringify(configData, null, 2);
  const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(dataStr);
  
  const exportFileDefaultName = `git-cherry-pick-config-${new Date().toISOString().split('T')[0]}.json`;
  
  const linkElement = document.createElement('a');
  linkElement.setAttribute('href', dataUri);
  linkElement.setAttribute('download', exportFileDefaultName);
  linkElement.click();
  
  log('配置已导出', 'success');
}

function importConfig(file) {
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const configData = JSON.parse(e.target.result);
      
      if (configData.repos) state.repos = configData.repos;
      if (configData.configs) state.configs = configData.configs;
      
      saveState();
      updateRepoDropdowns();
      updateConfigDropdown();
      updateTargetList();
      
      log('配置已导入', 'success');
    } catch (error) {
      log(`配置导入失败: ${error.message}`, 'error');
    }
  };
  reader.readAsText(file);
}
function saveState() {
  localStorage.setItem('git-cherry-pick-state', JSON.stringify({
    repos: state.repos,
    configs: state.configs,
    noticeCollapsed: state.noticeCollapsed,
    logHeight: state.logHeight,
    isLogExpanded: state.isLogExpanded,
    windowWidth: state.windowWidth,
    windowHeight: state.windowHeight
  }));
}

// 定时保存状态（每30秒）
setInterval(saveState, 30000);

function loadState() {
  try {
    const saved = localStorage.getItem('git-cherry-pick-state');
    if (saved) {
      const data = JSON.parse(saved);
      state.repos = data.repos || [];
      state.configs = data.configs || [];
      state.noticeCollapsed = data.noticeCollapsed || false;
      state.logHeight = data.logHeight || 150;
      state.isLogExpanded = data.isLogExpanded || false;
      state.windowWidth = data.windowWidth || 1000;
      state.windowHeight = data.windowHeight || 750;
    }
  } catch (e) {
    console.error('Failed to load state:', e);
  }
}

function applyStoredState() {
  // 应用使用须知折叠状态
  if (state.noticeCollapsed) {
    elements.noticeContent.classList.remove('expanded');
    elements.noticeToggleText.innerHTML = '展开 &#9660;';
  }
  
  // 应用日志高度
  elements.logContent.style.height = state.logHeight + 'px';
  
  // 应用日志展开状态
  if (state.isLogExpanded) {
    elements.logContent.classList.add('expanded');
    elements.logToggleText.innerHTML = '收起 &#9650;';
  } else {
    // 确保日志区域保持收起状态
    elements.logContent.classList.remove('expanded');
    elements.logToggleText.innerHTML = '展开 &#9660;';
  }
}

// 自定义冲突解决对话框
function showConflictResolutionDialog(message, repoPath, originalBranch) {
  try {
    // 创建自定义对话框容器
    const dialog = document.createElement('div');
    dialog.id = 'custom-conflict-dialog';
    dialog.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.7);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 2000;
      // 禁止点击遮罩关闭
      pointer-events: none;
    `;

    // 创建对话框内容
    const content = document.createElement('div');
    content.style.cssText = `
      background: #2d2d2d;
      border-radius: 8px;
      padding: 24px;
      max-width: 600px;
      width: 90%;
      max-height: 80vh;
      overflow-y: auto;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
      // 允许内容区域接收点击事件
      pointer-events: auto;
    `;
    
    // 添加标题
    const titleDiv = document.createElement('div');
    titleDiv.style.cssText = `
      color: #f44336;
      font-size: 18px;
      font-weight: bold;
      margin-bottom: 16px;
      text-align: center;
    `;
    titleDiv.textContent = '⚠️ Git冲突处理';
    
    // 添加工作区信息
    const workspaceInfo = document.createElement('div');
    workspaceInfo.style.cssText = `
      background: #1e1e1e;
      border: 1px solid #333;
      border-radius: 4px;
      padding: 12px;
      margin-bottom: 16px;
      font-family: "Consolas", "Monaco", monospace;
      font-size: 13px;
    `;
    
    const repoName = repoPath ? repoPath.split('\\').pop().split('/').pop() : '未知仓库';
    workspaceInfo.innerHTML = `
      <div style="color: #81d4fa; margin-bottom: 8px;">📁 当前工作区信息</div>
      <div style="color: #e0e0e0; margin-bottom: 4px;">仓库: ${repoName}</div>
      <div style="color: #e0e0e0; margin-bottom: 4px;">路径: ${repoPath || '未知路径'}</div>
      ${originalBranch ? `<div style="color: #e0e0e0;">分支: ${originalBranch}</div>` : ''}
    `;
    
    // 添加消息内容
    const messageDiv = document.createElement('div');
    
    // 设置样式确保换行符正确显示
    messageDiv.style.whiteSpace = 'pre-wrap';
    messageDiv.style.wordBreak = 'break-word';
    messageDiv.style.marginBottom = '24px';
    messageDiv.style.color = '#e0e0e0';
    messageDiv.style.lineHeight = '1.5';
    messageDiv.style.fontFamily = '"Consolas", "Monaco", monospace';
    messageDiv.style.backgroundColor = '#1e1e1e';
    messageDiv.style.padding = '12px';
    messageDiv.style.borderRadius = '4px';
    messageDiv.style.border = '1px solid #333';
    
    // 简单处理换行符
    let processedMessage = message
      .replace(/\\n/g, '\n')
      .replace(/\\r\\n/g, '\n')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    
    messageDiv.textContent = processedMessage;
    
    // 创建按钮容器
    const buttonContainer = document.createElement('div');
    buttonContainer.style.display = 'flex';
    buttonContainer.style.gap = '12px';
    buttonContainer.style.justifyContent = 'flex-end';
    
    // 恢复工作区按钮
    const restoreBtn = document.createElement('button');
    restoreBtn.textContent = '🔄 恢复工作区';
    restoreBtn.style.cssText = `
      padding: 10px 20px;
      background: #ff9800;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
    `;
    restoreBtn.onclick = async () => {
      try {
        showLoading('正在恢复工作区...');
        log('🔄 正在调用恢复工作区功能...', 'info');
        const result = await window.electronAPI.restoreWorkspace(repoPath, originalBranch);
        hideLoading();
        
        // 立即关闭弹窗
        document.body.removeChild(dialog);
        
        // 使用非阻塞方式显示结果
        if (result.success) {
          log('✅ 工作区已恢复到操作前状态', 'success');
          showMessage('工作区已成功恢复！', 'success');
        } else {
          log(`❌ 工作区恢复失败: ${result.error}`, 'error');
          showMessage(`工作区恢复失败: ${result.error}`, 'error');
        }
      } catch (error) {
        console.error('恢复工作区异常:', error);
        hideLoading();
        document.body.removeChild(dialog);
        log(`❌ 恢复工作区异常: ${error.message}`, 'error');
        showMessage(`恢复工作区异常: ${error.message}`, 'error');
      }
    };
    
    // 保留当前状态按钮
    const keepBtn = document.createElement('button');
    keepBtn.textContent = '保留当前状态';
    keepBtn.style.cssText = `
      padding: 10px 20px;
      background: #4caf50;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
    `;
    keepBtn.onclick = () => {
      log('用户选择保留当前工作区状态', 'info');
      document.body.removeChild(dialog);
    };
    
    // 移除ESC键关闭功能
    
    // 组装对话框
    content.appendChild(titleDiv);
    content.appendChild(workspaceInfo);
    content.appendChild(messageDiv);
    content.appendChild(buttonContainer);
    buttonContainer.appendChild(restoreBtn);
    buttonContainer.appendChild(keepBtn);
    dialog.appendChild(content);
    document.body.appendChild(dialog);
    
    // 禁用ESC键关闭功能，强制用户通过按钮选择
  } catch (error) {
    console.error('showConflictResolutionDialog 执行出错:', error);
    throw error;
  }
}



// 推送错误专用对话框（显示完整错误日志）
function showPushErrorDialog(message) {
  try {
    // 创建自定义对话框容器
    const dialog = document.createElement('div');
    dialog.id = 'push-error-dialog';
    dialog.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.7);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 2000;
      // 禁止点击遮罩关闭
      pointer-events: none;
    `;

    // 创建对话框内容
    const content = document.createElement('div');
    content.style.cssText = `
      background: #2d2d2d;
      border-radius: 8px;
      padding: 24px;
      max-width: 700px;
      width: 90%;
      max-height: 85vh;
      overflow-y: auto;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
      // 允许内容区域接收点击事件
      pointer-events: auto;
    `;
    
    // 添加标题
    const titleDiv = document.createElement('div');
    titleDiv.style.cssText = `
      color: #f44336;
      font-size: 18px;
      font-weight: bold;
      margin-bottom: 16px;
      text-align: center;
    `;
    titleDiv.textContent = '❌ 推送操作失败';
    
    // 添加完整的错误日志显示
    const messageDiv = document.createElement('div');
    messageDiv.style.cssText = `
      white-space: pre-wrap;
      word-break: break-word;
      margin-bottom: 20px;
      color: #e0e0e0;
      line-height: 1.5;
      font-family: "Consolas", "Monaco", monospace;
      background-color: #1e1e1e;
      padding: 16px;
      border-radius: 4px;
      border: 1px solid #333;
      max-height: 300px;
      overflow-y: auto;
    `;
    
    // 显示完整的错误信息
    messageDiv.textContent = message;
    
    // 添加操作提示
    const hintDiv = document.createElement('div');
    hintDiv.style.cssText = `
      color: #4fc3f7;
      font-size: 14px;
      margin-bottom: 24px;
      text-align: center;
      background: rgba(79, 195, 247, 0.1);
      padding: 12px;
      border-radius: 4px;
      border-left: 3px solid #4fc3f7;
    `;
    hintDiv.innerHTML = `
      <div style="font-weight: bold; margin-bottom: 8px;">💡 操作状态</div>
      <div>✅ Cherry-pick 拣选操作已完成</div>
      <div>❌ 但推送到远程失败</div>
      <div style="margin-top: 8px;">请根据上方错误信息解决相关问题后</div>
      <div>使用 <strong>UGit</strong> 工具手动执行推送操作</div>
    `;
    
    // 创建确认按钮
    const confirmBtn = document.createElement('button');
    confirmBtn.textContent = '我知道了';
    confirmBtn.style.cssText = `
      display: block;
      margin: 0 auto;
      padding: 12px 32px;
      background: #4caf50;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 16px;
      font-weight: bold;
    `;
    confirmBtn.onclick = () => {
      log('用户确认了解推送错误信息', 'info');
      // 恢复页面滚动
      document.body.style.overflow = '';
      document.body.removeChild(dialog);
    };
    
    // 组装对话框
    content.appendChild(titleDiv);
    content.appendChild(messageDiv);
    content.appendChild(hintDiv);
    content.appendChild(confirmBtn);
    dialog.appendChild(content);
    document.body.appendChild(dialog);
    
  } catch (error) {
    console.error('showPushErrorDialog 执行出错:', error);
    alert(message); // 后备方案
  }
}

// 通用错误处理对话框（用于非冲突错误）
function showErrorResolutionDialog(message, repoPath, originalBranch) {
  try {
    // 创建自定义对话框容器
    const dialog = document.createElement('div');
    dialog.id = 'custom-error-dialog';
    dialog.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.7);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 2000;
      // 禁止点击遮罩关闭
      pointer-events: none;
    `;

    // 创建对话框内容
    const content = document.createElement('div');
    content.style.cssText = `
      background: #2d2d2d;
      border-radius: 8px;
      padding: 24px;
      max-width: 600px;
      width: 90%;
      max-height: 80vh;
      overflow-y: auto;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
      // 允许内容区域接收点击事件
      pointer-events: auto;
    `;
    
    // 添加标题
    const titleDiv = document.createElement('div');
    titleDiv.style.cssText = `
      color: #f44336;
      font-size: 18px;
      font-weight: bold;
      margin-bottom: 16px;
      text-align: center;
    `;
    titleDiv.textContent = '❌ Git操作执行失败';
    
    // 添加消息内容
    const messageDiv = document.createElement('div');
    
    // 设置样式确保换行符正确显示
    messageDiv.style.whiteSpace = 'pre-wrap';
    messageDiv.style.wordBreak = 'break-word';
    messageDiv.style.marginBottom = '24px';
    messageDiv.style.color = '#e0e0e0';
    messageDiv.style.lineHeight = '1.5';
    messageDiv.style.fontFamily = '"Consolas", "Monaco", monospace';
    messageDiv.style.backgroundColor = '#1e1e1e';
    messageDiv.style.padding = '12px';
    messageDiv.style.borderRadius = '4px';
    messageDiv.style.border = '1px solid #333';
    
    // 简单处理换行符
    let processedMessage = message
      .replace(/\\n/g, '\n')
      .replace(/\\r\\n/g, '\n')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    
    messageDiv.textContent = processedMessage;
    
    // 添加提示信息
    const hintDiv = document.createElement('div');
    hintDiv.style.cssText = `
      color: #ffa726;
      font-size: 14px;
      margin-bottom: 20px;
      text-align: center;
    `;
    hintDiv.textContent = '操作过程中可能修改了工作区，您可以选择恢复到操作前的状态';
    
    // 创建按钮容器
    const buttonContainer = document.createElement('div');
    buttonContainer.style.display = 'flex';
    buttonContainer.style.gap = '12px';
    buttonContainer.style.justifyContent = 'center';
    
    // 恢复工作区按钮
    const restoreBtn = document.createElement('button');
    restoreBtn.textContent = '🔄 恢复工作区';
    restoreBtn.style.cssText = `
      padding: 10px 20px;
      background: #ff9800;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
    `;
    restoreBtn.onclick = async () => {
      try {
        showLoading('正在恢复工作区...');
        log('🔄 正在调用恢复工作区功能...', 'info');
        const result = await window.electronAPI.restoreWorkspace(repoPath, originalBranch);
        hideLoading();
        
        // 立即关闭弹窗
        document.body.removeChild(dialog);
        
        // 使用非阻塞方式显示结果
        if (result.success) {
          log('✅ 工作区已恢复到操作前状态', 'success');
          showMessage('工作区已成功恢复！', 'success');
        } else {
          log(`❌ 工作区恢复失败: ${result.error}`, 'error');
          showMessage(`工作区恢复失败: ${result.error}`, 'error');
        }
      } catch (error) {
        console.error('恢复工作区异常:', error);
        hideLoading();
        document.body.removeChild(dialog);
        log(`❌ 恢复工作区异常: ${error.message}`, 'error');
        showMessage(`恢复工作区异常: ${error.message}`, 'error');
      }
    };
    
    // 保留当前状态按钮
    const keepBtn = document.createElement('button');
    keepBtn.textContent = '保留当前状态';
    keepBtn.style.cssText = `
      padding: 10px 20px;
      background: #4caf50;
      color: white;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
    `;
    keepBtn.onclick = () => {
      log('用户选择保留当前工作区状态', 'info');
      document.body.removeChild(dialog);
    };
    
    // 移除关闭按钮，用户可通过ESC键或点击遮罩关闭
    
    // 组装对话框
    buttonContainer.appendChild(restoreBtn);
    buttonContainer.appendChild(keepBtn);
    content.appendChild(titleDiv);
    content.appendChild(messageDiv);
    content.appendChild(hintDiv);
    content.appendChild(buttonContainer);
    dialog.appendChild(content);
    document.body.appendChild(dialog);
    
    // 禁用ESC键关闭功能，强制用户通过按钮选择
  } catch (error) {
    console.error('showErrorResolutionDialog 执行出错:', error);
    throw error;
  }
}

// ============== IPC 通信 ==============
if (window.electronAPI) {
  // 监听日志消息
  window.electronAPI.onLog((event, data) => {
    const { message, type } = data;
    if (type === 'cmd') {
      logCmd(message);
    } else {
      log(message, type);
    }
  });
}

// ============== 初始化 ==============
function init() {
  try {
    loadState();
    applyStoredState();
    updateRepoDropdowns();
    updateConfigDropdown();
    updateTargetList();
    
    // 显示 package.json 中的应用版本；获取失败时不伪造旧版本号
    const versionElement = document.getElementById('app-version');
    if (versionElement && window.electronAPI) {
      window.electronAPI.getAppVersion().then(version => {
        versionElement.textContent = `v${version}`;
      }).catch(err => {
        console.log('获取版本号失败:', err);
        versionElement.textContent = '版本未知';
      });
    }
    
    log('应用已启动', 'info');
  } catch (error) {
    console.error('初始化错误:', error);
    log(`初始化失败: ${error.message}`, 'error');
  }
}

init();

// 刷新所有仓库的分支缓存
async function refreshAllRepoBranches() {
  if (!window.electronAPI) return;

  try {
    // 一个配置可以有多个目标分支指向同一仓库；按路径去重后每个仓库只查询一次。
    const normalizeRepoKey = repoPath => repoPath.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    const reposToRefresh = new Map();
    if (state.sourceRepo) {
      const sourceRepo = state.repos.find(repo => repo.path === state.sourceRepo);
      reposToRefresh.set(normalizeRepoKey(state.sourceRepo), {
        path: state.sourceRepo,
        name: sourceRepo ? sourceRepo.name : state.sourceRepo,
        roles: ['源仓库']
      });
    }

    for (const target of state.targets) {
      if (!target.repoPath) continue;
      const key = normalizeRepoKey(target.repoPath);
      const existing = reposToRefresh.get(key);
      if (existing) {
        if (!existing.roles.includes('目标仓库')) existing.roles.push('目标仓库');
      } else {
        reposToRefresh.set(key, {
          path: target.repoPath,
          name: target.repoName || target.repoPath,
          roles: ['目标仓库']
        });
      }
    }

    for (const repoToRefresh of reposToRefresh.values()) {
      try {
        const branches = await window.electronAPI.getBranches(repoToRefresh.path);
        const repoIndex = state.repos.findIndex(r => normalizeRepoKey(r.path) === normalizeRepoKey(repoToRefresh.path));
        if (repoIndex !== -1) {
          state.repos[repoIndex].branches = branches;
        }
        log(`${repoToRefresh.roles.join('/')} ${repoToRefresh.name} 分支已刷新: ${branches.length} 个分支`, 'info');
      } catch (error) {
        log(`仓库 ${repoToRefresh.name} 分支刷新失败: ${error.message}`, 'error');
      }
    }

    // 重新渲染目标列表以显示最新分支
    updateTargetList();
  } catch (error) {
    console.error('刷新分支缓存错误:', error);
  }
}
