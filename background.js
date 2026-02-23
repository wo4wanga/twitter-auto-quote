// ==================== 状态管理 ====================
let twitterTabId = null;
let pendingRequest = null;
let isProcessing = false;

// 统计数据
let stats = {
  quotesThisHour: 0,
  lastHourReset: Date.now(),
  totalQuotes: 0,
  quotesToday: 0,
  lastDayReset: Date.now(),
};

// ==================== 人设配置 ====================
const PERSONA = {
  name: 'AI Agent Developer',
  bio: `AI Agent Developer 🤖
Tech / Crypto / US Stocks 📈
中日友好 ｜ 程序员 ｜ 日本在住
Soccer ⚽️ & Games 🎮
最新のAIトレンドと投資戦略を検証中。`,
  gender: '男性',
  expertise: ['AI/科技', '加密货币/Web3', '美股投资', '编程开发'],
  location: '日本',
  languages: ['日语', '中文', '英语'],
  style: '专业但不失幽默，有独到见解，敢于表态',
};

// ==================== 侧边栏设置 ====================
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// 监听标签页更新
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    if (tab.url.includes('twitter.com') || tab.url.includes('x.com')) {
      twitterTabId = tabId;
      await chrome.sidePanel.setOptions({
        tabId,
        path: 'sidepanel.html',
        enabled: true,
      });
    }
  }
});

// 标签页关闭时清理
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === twitterTabId) {
    twitterTabId = null;
  }
});

// ==================== 消息路由 ====================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Background] 消息:', message.type);
  
  switch (message.type) {
    case 'GET_STATUS':
      sendResponse({
        twitterReady: twitterTabId !== null,
        isProcessing,
        stats,
      });
      return true;
    
    case 'GET_STATS':
      checkTimeReset();
      sendResponse(stats);
      return true;
    
    case 'GENERATE_QUOTE':
      handleGenerateQuote(message, sender.tab?.id).then(sendResponse);
      return true;
    
    case 'TWITTER_READY':
      twitterTabId = sender.tab?.id;
      broadcastToSidePanel({ type: 'TWITTER_CONNECTED', tabId: twitterTabId });
      sendResponse({ success: true });
      return true;
    
    case 'TEST_API':
      testApiConnection(message).then(sendResponse);
      return true;
  }
  
  return false;
});

// ==================== 测试 API 连接 ====================
async function testApiConnection({ baseUrl, apiKey, model }) {
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Hi' }],
        max_tokens: 10,
      }),
    });
    
    if (!response.ok) {
      const error = await response.text();
      return { success: false, error: `HTTP ${response.status}: ${error}` };
    }
    
    const data = await response.json();
    return { success: true, model: data.model };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

// ==================== 处理生成 Quote 请求 ====================
async function handleGenerateQuote(message, sourceTabId) {
  console.log('[Background] ===== 处理 Quote 请求 =====');
  
  // 获取当前配置
  const { botConfig } = await chrome.storage.local.get(['botConfig']);
  const maxPerHour = botConfig?.maxPerHour || 8;
  const maxPerDay = botConfig?.maxPerDay || 40;
  const apiConfig = botConfig?.apiConfig;
  
  // 检查 API 配置
  if (!apiConfig?.apiKey) {
    return { success: false, error: '请先配置 API Key' };
  }
  
  // 频率检查
  checkTimeReset();
  
  // 每小时限制
  if (stats.quotesThisHour >= maxPerHour) {
    const elapsed = Date.now() - stats.lastHourReset;
    const remaining = Math.max(0, 3600000 - elapsed);
    const remainingSeconds = Math.ceil(remaining / 1000);
    
    console.log(`[Background] 已达小时上限 ${stats.quotesThisHour}/${maxPerHour}`);
    
    broadcastToSidePanel({ 
      type: 'LIMIT_REACHED', 
      limitType: 'hour',
      currentCount: stats.quotesThisHour,
      maxCount: maxPerHour,
      remainingSeconds: remainingSeconds
    });
    
    return { 
      success: false, 
      error: '已达到每小时 Quote 上限',
      limitReached: true,
      limitType: 'hour',
      remainingSeconds: remainingSeconds
    };
  }
  
  // 每日限制
  if (stats.quotesToday >= maxPerDay) {
    console.log(`[Background] 已达每日上限 ${stats.quotesToday}/${maxPerDay}`);
    
    broadcastToSidePanel({ 
      type: 'LIMIT_REACHED', 
      limitType: 'day',
      currentCount: stats.quotesToday,
      maxCount: maxPerDay
    });
    
    return { 
      success: false, 
      error: '已达到每日 Quote 上限',
      limitReached: true,
      limitType: 'day'
    };
  }
  
  if (isProcessing) {
    return { success: false, error: '正在处理中' };
  }
  
  // 调用 API 生成 Quote
  return await handleApiGenerateQuote(message, sourceTabId, apiConfig);
}

// ==================== API 生成 Quote ====================
async function handleApiGenerateQuote(message, sourceTabId, apiConfig) {
  isProcessing = true;
  
  const prompt = await buildQuotePrompt(message.tweetText, message.language, message.tweetUrl, message.metadata);
  
  pendingRequest = {
    sourceTabId,
    tweetId: message.tweetId,
    timestamp: Date.now(),
  };
  
  broadcastToSidePanel({ 
    type: 'PROCESSING_START', 
    tweetText: message.tweetText.substring(0, 50) + '...' 
  });
  
  try {
    console.log('[Background] 调用 API:', apiConfig.baseUrl);
    
    const response = await fetch(`${apiConfig.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiConfig.apiKey}`,
      },
      body: JSON.stringify({
        model: apiConfig.model || 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 400,
        temperature: 0.85,
      }),
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
    
    const data = await response.json();
    const quoteText = data.choices?.[0]?.message?.content?.trim();
    
    if (!quoteText) {
      throw new Error('API 返回空内容');
    }
    
    console.log('[Background] API 返回:', quoteText);
    
    // 检查是否为跳过响应
    const skipInfo = parseSkipResponse(quoteText);
    if (skipInfo) {
      console.log('[Background] 跳过:', skipInfo.message);
      isProcessing = false;
      pendingRequest = null;
      
      broadcastToSidePanel({ 
        type: 'CONTENT_FILTERED', 
        reason: skipInfo.message,
        score: skipInfo.score 
      });
      
      chrome.tabs.sendMessage(sourceTabId, {
        type: 'SKIP_QUOTE',
        tweetId: message.tweetId,
        reason: skipInfo.reason,
        score: skipInfo.score,
        message: skipInfo.message,
      }).catch(e => console.error('[Background] 发送跳过消息失败:', e));
      
      return { success: true, skipped: true, reason: skipInfo.reason, score: skipInfo.score };
    }
    
    // 清理 Quote 文本（处理新的 THINK 字段）
    let cleanText = quoteText;
    
    // 提取 THINK 思考过程（仅用于日志）
    const thinkMatch = cleanText.match(/THINK:\s*(.+?)(?:\n|$)/i);
    if (thinkMatch) {
      console.log('[Background] AI 思考过程:', thinkMatch[1].trim());
    }
    
    // 移除 THINK 行和格式标记
    cleanText = cleanText
      .replace(/^---\s*/gm, '')
      .replace(/\s*---$/gm, '')
      .replace(/THINK:\s*.+?\n/i, '')
      .replace(/^["'「」『』]|["'「」『』]$/g, '')
      .replace(/^(Quote|引用)[：:]\s*/i, '')
      .replace(/^\*\*.*?\*\*\s*/, '')
      .trim();
    
    // Quote 可以更长，限制在 280 字符
    if (cleanText.length > 280) {
      cleanText = cleanText.substring(0, 277) + '...';
    }
    
    // 更新统计
    stats.quotesThisHour++;
    stats.quotesToday++;
    stats.totalQuotes++;
    saveStats();
    
    broadcastToSidePanel({ type: 'QUOTE_GENERATED', text: cleanText });
    
    // 发送到 Twitter
    chrome.tabs.sendMessage(sourceTabId, {
      type: 'FILL_QUOTE',
      text: cleanText,
      tweetId: message.tweetId,
    }).catch(e => console.error('[Background] 发送到 Twitter 失败:', e));
    
    isProcessing = false;
    pendingRequest = null;
    
    return { success: true };
    
  } catch (error) {
    console.error('[Background] API 调用失败:', error.message);
    isProcessing = false;
    pendingRequest = null;
    
    chrome.tabs.sendMessage(sourceTabId, {
      type: 'FILL_QUOTE',
      text: null,
      tweetId: message.tweetId,
      error: error.message,
    }).catch(() => {});
    
    return { success: false, error: 'API 调用失败: ' + error.message };
  }
}

// ==================== 解析跳过响应 ====================
function parseSkipResponse(text) {
  const lower = text.toLowerCase().trim();
  
  if (!lower.startsWith('false')) {
    return null;
  }
  
  const parts = lower.split(':');
  
  if (parts.length >= 3 && parts[1] === 'score') {
    const score = parseInt(parts[2]) || 0;
    return {
      isSkip: true,
      reason: 'low_score',
      score: score,
      message: `评分 ${score} 分，未达阈值`
    };
  } else if (parts.length >= 2 && parts[1] === 'language') {
    return {
      isSkip: true,
      reason: 'language',
      score: null,
      message: '非目标语言'
    };
  } else if (parts.length >= 2 && parts[1] === 'category') {
    return {
      isSkip: true,
      reason: 'category',
      score: null,
      message: '不属于指定类别'
    };
  } else {
    return {
      isSkip: true,
      reason: 'unknown',
      score: null,
      message: '不符合条件'
    };
  }
}

// ==================== 内容类别映射 ====================
const CATEGORY_MAP = {
  web3: 'Web3/加密货币/区块链/NFT/DeFi',
  tech: '科技/AI/编程/互联网/软件',
  finance: '经济/金融/股票/投资/理财',
  news: '时事/新闻/政治/社会热点',
  gaming: '游戏/电竞/主机/手游',
  entertainment: '娱乐/明星/影视/音乐',
  sports: '体育/运动/健身/赛事',
  lifestyle: '生活/日常/美食/旅行',
};

// ==================== 语言名称映射 ====================
const LANGUAGE_MAP = {
  zh: '中文',
  ja: '日文',
  en: '英文',
};

// ==================== 构建 Quote Prompt ====================
async function buildQuotePrompt(tweetText, language, tweetUrl = null, metadata = null) {
  const { contentCategories, botConfig, targetLanguages } = await chrome.storage.local.get(['contentCategories', 'botConfig', 'targetLanguages']);
  const categories = contentCategories || botConfig?.categories || ['web3', 'tech', 'finance'];
  const languages = targetLanguages || botConfig?.languages || ['zh', 'ja', 'en'];
  const quoteThreshold = botConfig?.quoteThreshold || 85;
  
  const categoryList = categories.map(cat => CATEGORY_MAP[cat] || cat).join('、');
  const languageList = languages.map(l => LANGUAGE_MAP[l] || l).join('、');
  
  let urlInfo = tweetUrl ? `\n原推链接：${tweetUrl}` : '';
  
  return `你需要判断这条推文是否值得引用（Quote），并生成日语评论。

【原推文】${urlInfo}
"${tweetText}"

【筛选条件】
1. 语言：原推必须是 ${languageList} 之一 → 否则回复 false:language
2. 话题：原推必须关于 ${categoryList} → 否则回复 false:category
3. 评分（0-100）：是否有值得评论的点？→ 低于 ${quoteThreshold} 分回复 false:score:XX

【写作风格】
- 性别：男
- 背景：日本在住，从事 AI/开发工作，关注科技和投资
- 语气：成熟、理性、有见地，偶尔带点幽默
- 口吻：像一个有经验的从业者在分享观点，不是网红博主在蹭热度
- 文体：以「だ・である」体（简体）为主，显得自信有职人感，避免「です・ます」的客服式日语

注意：
- 不要每次都强调自己的身份或背景
- 只有在涉及中日对比、或以中国市场/经验举例时，才提到中国视角
- 不要滥用网络流行语，保持自然

【内容方向】（选最合适的一种）
1. 分析解读：从专业角度补充见解
2. 经验分享：简短提及相关经历
3. 提出观点：表达自己的立场或看法
4. 理性质疑：指出原推可能忽略的问题
5. 延伸讨论：抛出相关问题引发思考

【格式要求】
- 用日语，80-180字
- 分 2-3 个段落，段落间空行
- emoji 最多 1 个，可以不用

【Hook 原则 - 最重要】
第一句话决定生死。必须在 0.5 秒内抓住读者：
- 直接抛出结论或反直觉观点
- 或引发共鸣的情绪/疑问
- 严禁用「〇〇について」「私は〇〇と思う」「このツイートは」等废话开头

好的开头示例：
「これ、実は逆だ。」「見落としがちだけど...」「3年前なら正解だった。今は違う。」

【禁止】
- 一整段不换行
- 每次都用「マジで」「草」「やばい」
- 每次都提"我是程序员""我在日本"
- 无脑附和或夸赞
- AI 腔调的总结
- 单纯复述原推内容（必须提供增量信息：底层逻辑、避坑指南、相关案例、技术演进等）

【输出】
不通过：false:language / false:category / false:score:XX
通过：先输出一行思考，再输出正文
---
THINK: [1句话：原推核心点？我的增量信息？切入角度？]
[日语正文内容]
---`;
}

// ==================== 工具函数 ====================
function broadcastToSidePanel(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

function checkTimeReset() {
  const now = Date.now();
  
  // 每小时重置
  if (now - stats.lastHourReset > 3600000) {
    stats.quotesThisHour = 0;
    stats.lastHourReset = now;
  }
  
  // 每天重置（自然日，0:00 重置）
  const today = new Date().toDateString();
  const lastResetDay = new Date(stats.lastDayReset).toDateString();
  
  if (today !== lastResetDay) {
    console.log('[Background] 新的一天，重置每日计数');
    stats.quotesToday = 0;
    stats.lastDayReset = now;
  }
  
  saveStats();
}

function saveStats() {
  chrome.storage.local.set({ quoteStats: stats });
}

chrome.storage.local.get(['quoteStats'], (result) => {
  if (result.quoteStats) {
    stats = { ...stats, ...result.quoteStats };
    checkTimeReset();
  }
});

console.log('[Background] Twitter Auto Quote 启动');
