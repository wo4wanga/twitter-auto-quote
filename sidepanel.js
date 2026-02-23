// ==================== DOM 元素 ====================
const elements = {
  twitterStatus: document.getElementById('twitter-status'),
  twitterStatusText: document.getElementById('twitter-status-text'),
  apiStatus: document.getElementById('api-status'),
  apiStatusText: document.getElementById('api-status-text'),
  startAutoBtn: document.getElementById('start-auto-btn'),
  stopAutoBtn: document.getElementById('stop-auto-btn'),
  runningStatus: document.getElementById('running-status'),
  currentTask: document.getElementById('current-task'),
  taskContent: document.getElementById('task-content'),
  statHour: document.getElementById('stat-hour'),
  statToday: document.getElementById('stat-today'),
  statTotal: document.getElementById('stat-total'),
  autoReplyToggle: document.getElementById('auto-reply-toggle'),
  likeThreshold: document.getElementById('like-threshold'),
  retweetThreshold: document.getElementById('retweet-threshold'),
  maxTweetAge: document.getElementById('max-tweet-age'),
  maxPerHour: document.getElementById('max-per-hour'),
  maxPerDay: document.getElementById('max-per-day'),
  replyThreshold: document.getElementById('reply-threshold'),
  thresholdValue: document.getElementById('threshold-value'),
  saveConfigBtn: document.getElementById('save-config-btn'),
  logContainer: document.getElementById('log-container'),
  clearLog: document.getElementById('clear-log'),
  // API 配置
  apiBaseUrl: document.getElementById('api-base-url'),
  apiKey: document.getElementById('api-key'),
  apiModel: document.getElementById('api-model'),
  testApiBtn: document.getElementById('test-api-btn'),
  apiTestResult: document.getElementById('api-test-result'),
  // 搜索配置
  searchTime: document.getElementById('search-time'),
  minLikes: document.getElementById('min-likes'),
  minRetweets: document.getElementById('min-retweets'),
  searchLang: document.getElementById('search-lang'),
  excludeReplies: document.getElementById('exclude-replies'),
  openSearchBtn: document.getElementById('open-search-btn'),
};

// ==================== 状态管理 ====================
let state = {
  twitterConnected: false,
  apiConfigured: false,
  isProcessing: false,
  isAutoRunning: false,
};

// ==================== 日志函数 ====================
function log(message, type = 'info') {
  const time = new Date().toLocaleTimeString('zh-CN', { 
    hour: '2-digit', 
    minute: '2-digit', 
    second: '2-digit' 
  });
  
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-${type}">${message}</span>
  `;
  
  elements.logContainer.insertBefore(entry, elements.logContainer.firstChild);
  
  while (elements.logContainer.children.length > 50) {
    elements.logContainer.removeChild(elements.logContainer.lastChild);
  }
}

// ==================== 更新状态显示 ====================
function updateStatusUI() {
  // Twitter 状态
  elements.twitterStatus.className = 'status-dot' + (state.twitterConnected ? ' connected' : '');
  elements.twitterStatusText.textContent = state.twitterConnected ? '已连接' : '未连接';
  
  // API 状态
  elements.apiStatus.className = 'status-dot' + (state.apiConfigured ? ' connected' : '');
  elements.apiStatusText.textContent = state.apiConfigured ? '已配置' : '未配置';
  
  updateAutoModeUI();
}

function updateAutoModeUI() {
  if (state.isAutoRunning) {
    elements.startAutoBtn.style.display = 'none';
    elements.stopAutoBtn.style.display = 'block';
    elements.runningStatus.style.display = 'flex';
  } else {
    elements.startAutoBtn.style.display = 'block';
    elements.stopAutoBtn.style.display = 'none';
    elements.runningStatus.style.display = 'none';
  }
  
  // 检查是否可以启动
  const hasApiKey = elements.apiKey?.value?.length > 10;
  const canStart = state.twitterConnected && hasApiKey;
  
  elements.startAutoBtn.disabled = !canStart;
  
  if (!state.twitterConnected) {
    elements.startAutoBtn.textContent = '请先打开 Twitter';
  } else if (!hasApiKey) {
    elements.startAutoBtn.textContent = '请先配置 API Key';
  } else {
    elements.startAutoBtn.textContent = '💬 启动自动 Quote 模式';
  }
}

// API Key 输入变化时更新状态
elements.apiKey?.addEventListener('input', () => {
  state.apiConfigured = elements.apiKey.value.length > 10;
  updateStatusUI();
});

// ==================== 测试 API 连接 ====================
elements.testApiBtn?.addEventListener('click', async () => {
  const baseUrl = elements.apiBaseUrl.value.trim() || 'https://api.hodlai.fun/v1';
  const apiKey = elements.apiKey.value.trim();
  const model = elements.apiModel.value;
  
  if (!apiKey) {
    elements.apiTestResult.innerHTML = '<span style="color: #e0245e;">请输入 API Key</span>';
    return;
  }
  
  elements.testApiBtn.disabled = true;
  elements.testApiBtn.textContent = '测试中...';
  elements.apiTestResult.innerHTML = '<span style="color: #ffad1f;">正在连接...</span>';
  
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'TEST_API',
      baseUrl,
      apiKey,
      model,
    });
    
    if (response.success) {
      elements.apiTestResult.innerHTML = '<span style="color: #17bf63;">连接成功！</span>';
      log('API 连接测试成功', 'success');
      state.apiConfigured = true;
      updateStatusUI();
      
      // 保存配置
      chrome.storage.local.set({
        apiConfig: { baseUrl, apiKey, model }
      });
    } else {
      elements.apiTestResult.innerHTML = `<span style="color: #e0245e;">失败: ${response.error}</span>`;
      log(`API 测试失败: ${response.error}`, 'error');
    }
  } catch (error) {
    elements.apiTestResult.innerHTML = `<span style="color: #e0245e;">错误: ${error.message}</span>`;
  }
  
  elements.testApiBtn.disabled = false;
  elements.testApiBtn.textContent = '测试 API 连接';
});

// ==================== 打开搜索页面 ====================
elements.openSearchBtn?.addEventListener('click', async () => {
  const searchUrl = buildSearchUrl();
  const hours = elements.searchTime?.value || '3';
  log(`搜索 ${hours} 小时内的热门推文`, 'info');
  
  // 在新标签页打开搜索结果
  chrome.tabs.create({ url: searchUrl });
});

function buildSearchUrl() {
  const hours = parseInt(elements.searchTime?.value) || 3;
  const minLikes = parseInt(elements.minLikes?.value) || 0;
  const minRetweets = parseInt(elements.minRetweets?.value) || 0;
  const lang = elements.searchLang?.value || '';
  const excludeReplies = elements.excludeReplies?.checked ?? true;
  
  // 构建搜索查询
  let queryParts = [];
  
  // 时间范围：计算 X 小时前的 Unix 时间戳（秒）
  const sinceTime = Math.floor((Date.now() - hours * 60 * 60 * 1000) / 1000);
  queryParts.push(`since_time:${sinceTime}`);
  
  if (minLikes > 0) {
    queryParts.push(`min_faves:${minLikes}`);
  }
  
  if (minRetweets > 0) {
    queryParts.push(`min_retweets:${minRetweets}`);
  }
  
  if (lang) {
    queryParts.push(`lang:${lang}`);
  }
  
  if (excludeReplies) {
    queryParts.push('-filter:replies');
  }
  
  // URL 编码
  const query = queryParts.join(' ');
  const encodedQuery = encodeURIComponent(query);
  
  // 默认按热门排序
  return `https://x.com/search?q=${encodedQuery}`;
}

// ==================== 一键启动自动 Quote 模式 ====================
elements.startAutoBtn.addEventListener('click', async () => {
  if (!state.twitterConnected) {
    log('请先打开 Twitter 页面', 'error');
    return;
  }
  
  const apiKey = elements.apiKey.value.trim();
  if (!apiKey) {
    log('请先配置 API Key', 'error');
    return;
  }
  
  const categories = getSelectedCategories();
  const languages = getSelectedLanguages();
  
  if (categories.length === 0) {
    log('请至少选择一个专业领域', 'error');
    return;
  }
  
  if (languages.length === 0) {
    log('请至少选择一种扫描语言', 'error');
    return;
  }
  
  const langNames = { zh: '中文', ja: '日文', en: '英文' };
  const langStr = languages.map(l => langNames[l] || l).join('/');
  
  log('正在启动自动 Quote 模式...', 'info');
  log(`扫描语言: ${langStr}，领域: ${categories.join(', ')}`, 'info');
  
  // 保存配置并启用
  const maxTweetAgeHours = parseInt(elements.maxTweetAge?.value) || 3;
  const config = {
    enabled: true,
    autoScroll: true,
    likeThreshold: parseInt(elements.likeThreshold.value) || 500,
    retweetThreshold: parseInt(elements.retweetThreshold.value) || 100,
    maxTweetAge: maxTweetAgeHours * 60, // 转换为分钟
    maxPerHour: parseInt(elements.maxPerHour.value) || 8,
    maxPerDay: parseInt(elements.maxPerDay.value) || 40,
    quoteThreshold: parseInt(elements.replyThreshold.value) || 85,
    categories: categories,
    languages: languages,
    apiConfig: {
      baseUrl: elements.apiBaseUrl.value.trim() || 'https://api.hodlai.fun/v1',
      apiKey: apiKey,
      model: elements.apiModel.value,
    },
  };
  
  await chrome.storage.local.set({ botConfig: config, contentCategories: categories, targetLanguages: languages });
  
  // 通知 Twitter 页面启动
  try {
    const tabs = await chrome.tabs.query({ url: ['*://twitter.com/*', '*://x.com/*'] });
    
    if (tabs.length === 0) {
      log('找不到 Twitter 标签页', 'error');
      return;
    }
    
    for (const tab of tabs) {
      await chrome.tabs.sendMessage(tab.id, { type: 'START_AUTO' }).catch(() => {});
    }
    
    state.isAutoRunning = true;
    updateAutoModeUI();
    log('自动 Quote 模式已启动！', 'success');
    log('Bot 将自动滚动浏览并 Quote 热门推文', 'info');
    
  } catch (error) {
    log(`启动失败: ${error.message}`, 'error');
  }
});

// ==================== 停止自动模式 ====================
elements.stopAutoBtn.addEventListener('click', async () => {
  try {
    const tabs = await chrome.tabs.query({ url: ['*://twitter.com/*', '*://x.com/*'] });
    
    for (const tab of tabs) {
      await chrome.tabs.sendMessage(tab.id, { type: 'STOP_AUTO' }).catch(() => {});
    }
    
    state.isAutoRunning = false;
    updateAutoModeUI();
    log('自动 Quote 模式已停止', 'warning');
    
  } catch (error) {
    log(`停止失败: ${error.message}`, 'error');
  }
});

// ==================== 获取选中的类别和语言 ====================
function getSelectedCategories() {
  const checkboxes = document.querySelectorAll('input[name="category"]:checked');
  return Array.from(checkboxes).map(cb => cb.value);
}

function getSelectedLanguages() {
  const checkboxes = document.querySelectorAll('input[name="language"]:checked');
  return Array.from(checkboxes).map(cb => cb.value);
}

// ==================== Quote 阈值滑块实时更新 ====================
elements.replyThreshold.addEventListener('input', () => {
  elements.thresholdValue.textContent = elements.replyThreshold.value;
});

// ==================== 保存配置 ====================
elements.saveConfigBtn.addEventListener('click', async () => {
  const categories = getSelectedCategories();
  const languages = getSelectedLanguages();
  
  if (categories.length === 0) {
    log('请至少选择一个专业领域', 'error');
    return;
  }
  
  if (languages.length === 0) {
    log('请至少选择一种扫描语言', 'error');
    return;
  }
  
  const quoteThreshold = parseInt(elements.replyThreshold.value) || 85;
  const maxTweetAgeHours = parseInt(elements.maxTweetAge?.value) || 3;
  
  const config = {
    enabled: elements.autoReplyToggle.checked,
    autoScroll: elements.autoReplyToggle.checked,
    likeThreshold: parseInt(elements.likeThreshold.value) || 500,
    retweetThreshold: parseInt(elements.retweetThreshold.value) || 100,
    maxTweetAge: maxTweetAgeHours * 60, // 转换为分钟
    maxPerHour: parseInt(elements.maxPerHour.value) || 8,
    maxPerDay: parseInt(elements.maxPerDay.value) || 40,
    quoteThreshold: quoteThreshold,
    categories: categories,
    languages: languages,
    apiConfig: {
      baseUrl: elements.apiBaseUrl.value.trim() || 'https://api.hodlai.fun/v1',
      apiKey: elements.apiKey.value.trim(),
      model: elements.apiModel.value,
    },
  };
  
  // 搜索配置
  const searchConfig = {
    timeHours: parseInt(elements.searchTime?.value) || 3,
    minLikes: parseInt(elements.minLikes?.value) || 500,
    minRetweets: parseInt(elements.minRetweets?.value) || 100,
    lang: elements.searchLang?.value || '',
    excludeReplies: elements.excludeReplies?.checked ?? true,
  };
  
  await chrome.storage.local.set({ 
    botConfig: config, 
    contentCategories: categories, 
    targetLanguages: languages,
    searchConfig: searchConfig 
  });
  log('配置已保存', 'success');
  
  const langNames = { zh: '中文', ja: '日文', en: '英文' };
  const langStr = languages.map(l => langNames[l] || l).join('/');
  log(`扫描语言: ${langStr}，阈值: ${quoteThreshold}分`, 'info');
  
  // 通知 content script
  chrome.tabs.query({ url: ['*://twitter.com/*', '*://x.com/*'] }, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, { type: 'CONFIG_UPDATED', config }).catch(() => {});
    });
  });
});

// ==================== 清空日志 ====================
elements.clearLog.addEventListener('click', () => {
  elements.logContainer.innerHTML = '';
  log('日志已清空', 'info');
});

// ==================== 加载配置 ====================
async function loadConfig() {
  const result = await chrome.storage.local.get(['botConfig', 'apiConfig', 'contentCategories', 'targetLanguages', 'searchConfig']);
  const config = result.botConfig || {};
  
  elements.autoReplyToggle.checked = config.enabled || false;
  elements.likeThreshold.value = config.likeThreshold || 500;
  elements.retweetThreshold.value = config.retweetThreshold || 100;
  elements.maxPerHour.value = config.maxPerHour || 8;
  
  // 加载推文时效（存储为分钟，显示为小时）
  if (elements.maxTweetAge) {
    const maxTweetAgeMinutes = config.maxTweetAge || 180;
    elements.maxTweetAge.value = Math.round(maxTweetAgeMinutes / 60);
  }
  
  if (elements.maxPerDay) {
    elements.maxPerDay.value = config.maxPerDay || 40;
  }
  
  // 加载 Quote 阈值
  const quoteThreshold = config.quoteThreshold || 85;
  elements.replyThreshold.value = quoteThreshold;
  elements.thresholdValue.textContent = quoteThreshold;
  
  state.isAutoRunning = config.enabled && config.autoScroll;
  
  // 加载 API 配置
  const apiConfig = result.apiConfig || config.apiConfig || {};
  if (elements.apiBaseUrl) {
    elements.apiBaseUrl.value = apiConfig.baseUrl || 'https://api.hodlai.fun/v1';
  }
  if (elements.apiKey) {
    elements.apiKey.value = apiConfig.apiKey || '';
    state.apiConfigured = apiConfig.apiKey?.length > 10;
  }
  if (elements.apiModel && apiConfig.model) {
    elements.apiModel.value = apiConfig.model;
  }
  
  // 加载专业领域
  const categories = result.contentCategories || config.categories || ['web3', 'tech', 'finance'];
  document.querySelectorAll('input[name="category"]').forEach(cb => {
    cb.checked = categories.includes(cb.value);
  });
  
  // 加载扫描语言
  const languages = result.targetLanguages || config.languages || ['zh', 'ja', 'en'];
  document.querySelectorAll('input[name="language"]').forEach(cb => {
    cb.checked = languages.includes(cb.value);
  });
  
  // 加载搜索配置
  const searchConfig = result.searchConfig || {};
  if (elements.searchTime) {
    elements.searchTime.value = searchConfig.timeHours || 3;
  }
  if (elements.minLikes) {
    elements.minLikes.value = searchConfig.minLikes || 500;
  }
  if (elements.minRetweets) {
    elements.minRetweets.value = searchConfig.minRetweets || 100;
  }
  if (elements.searchLang) {
    elements.searchLang.value = searchConfig.lang || '';
  }
  if (elements.excludeReplies) {
    elements.excludeReplies.checked = searchConfig.excludeReplies !== false;
  }
}

// ==================== 更新统计 ====================
async function updateStats() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATS' });
    if (response) {
      elements.statHour.textContent = response.quotesThisHour || 0;
      if (elements.statToday) {
        elements.statToday.textContent = response.quotesToday || 0;
      }
      elements.statTotal.textContent = response.totalQuotes || 0;
    }
  } catch (e) {
    // 忽略错误
  }
}

// ==================== 检查状态 ====================
async function checkStatus() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    if (response) {
      state.twitterConnected = response.twitterReady;
      state.isProcessing = response.isProcessing;
      updateStatusUI();
    }
  } catch (e) {
    // 忽略错误
  }
}

// ==================== 消息监听 ====================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const sidepanelMessages = [
    'TWITTER_CONNECTED', 'PROCESSING_START', 
    'QUOTE_GENERATED', 'QUOTE_SENT', 'ERROR', 'CONTENT_FILTERED',
    'LIMIT_REACHED'
  ];
  
  if (!sidepanelMessages.includes(message.type)) {
    return false;
  }
  
  switch (message.type) {
    case 'TWITTER_CONNECTED':
      state.twitterConnected = true;
      updateStatusUI();
      log('Twitter 已连接', 'success');
      break;
    
    case 'PROCESSING_START':
      state.isProcessing = true;
      elements.currentTask.classList.add('active');
      elements.taskContent.textContent = `正在生成 Quote: ${message.tweetText}`;
      log(`处理推文: ${message.tweetText}`, 'info');
      break;
    
    case 'QUOTE_GENERATED':
      log(`Quote 已生成: ${message.text?.substring(0, 50)}...`, 'success');
      updateStats();
      break;
    
    case 'QUOTE_SENT':
      state.isProcessing = false;
      elements.currentTask.classList.remove('active');
      log('Quote 已发送', 'success');
      updateStats();
      break;
    
    case 'ERROR':
      state.isProcessing = false;
      elements.currentTask.classList.remove('active');
      log(`错误: ${message.message}`, 'error');
      break;
    
    case 'CONTENT_FILTERED':
      state.isProcessing = false;
      elements.currentTask.classList.remove('active');
      log(`跳过: ${message.reason}，继续浏览`, 'warning');
      break;
    
    case 'LIMIT_REACHED':
      if (message.limitType === 'hour') {
        log(`已达小时上限 (${message.currentCount}/${message.maxCount})，${Math.ceil(message.remainingSeconds/60)} 分钟后重置`, 'warning');
      } else {
        log(`已达每日上限 (${message.currentCount}/${message.maxCount})，明天重置`, 'warning');
      }
      break;
  }
  
  sendResponse({ received: true });
  return true;
});

// ==================== 初始化 ====================
async function init() {
  log('Twitter Auto Quote 已启动', 'info');
  
  await loadConfig();
  await checkStatus();
  await updateStats();
  
  // 定时更新
  setInterval(checkStatus, 5000);
  setInterval(updateStats, 10000);
}

init();
