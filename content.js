// ==================== Twitter Auto Quote Content Script ====================
// 自动引用热门推文，生成高质量 Quote Post

console.log('[Twitter Auto Quote] Content Script 已加载');

// ==================== 配置 ====================
let config = {
  enabled: false,
  autoScroll: true,
  likeThreshold: 500,
  retweetThreshold: 100,
  maxPerHour: 8,
  maxPerDay: 40,
  scrollInterval: 10000,
  quoteProbability: 0.6,
  maxTweetAge: 180, // 最大推文年龄（分钟），默认 3 小时
};

// ==================== 状态 ====================
const processedTweets = new Set();
let autoScrollTimer = null;
let isAutoRunning = false;
let quotesThisSession = 0;

// 用于等待 AI 回复的 Promise
let pendingQuoteResolve = null;
let pendingTweetId = null;
let cachedQuote = null;
let isWaitingForQuote = false;

// ==================== Twitter DOM 选择器 ====================
const SELECTORS = {
  tweet: 'article[data-testid="tweet"]',
  tweetText: '[data-testid="tweetText"]',
  likeCount: '[data-testid="like"] span span, [data-testid="unlike"] span span',
  retweetCount: '[data-testid="retweet"] span span',
  retweetButton: '[data-testid="retweet"]',
  quoteMenuItem: '[data-testid="Dropdown"] a[href*="compose/tweet"], [role="menuitem"]:nth-child(2), div[role="menuitem"]',
  tweetInput: '[data-testid="tweetTextarea_0"]',
  sendButton: '[data-testid="tweetButton"], [data-testid="tweetButtonInline"]',
  closeButton: '[data-testid="app-bar-close"], [aria-label="Close"], [aria-label="关闭"], [aria-label="閉じる"]',
};

// ==================== 工具函数 ====================
function parseCount(element) {
  if (!element) return 0;
  const text = element.textContent.trim();
  if (!text) return 0;
  
  const num = parseFloat(text.replace(/,/g, ''));
  if (text.includes('K') || text.includes('千')) return num * 1000;
  if (text.includes('M') || text.includes('万')) return num * 10000;
  return num || 0;
}

function detectLanguage(text) {
  const zhRegex = /[\u4e00-\u9fa5]/g;
  const jaRegex = /[\u3040-\u309f\u30a0-\u30ff]/g;
  
  const zhCount = (text.match(zhRegex) || []).length;
  const jaCount = (text.match(jaRegex) || []).length;
  
  if (jaCount > 5) return 'ja';
  if (zhCount > 5) return 'zh';
  return 'en';
}

function generateTweetId(text, likes, retweets) {
  const str = text.substring(0, 150).trim();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return hash.toString(36);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==================== 清理弹窗和对话框 ====================
async function clearPopupsAndDialogs() {
  for (let i = 0; i < 5; i++) {
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true
    }));
    await sleep(80);
  }
  
  await sleep(150);
  
  const closeSelectors = [
    '[data-testid="app-bar-close"]',
    '[aria-label="Close"]',
    '[aria-label="关闭"]',
    '[aria-label="閉じる"]',
    '[data-testid="confirmationSheetCancel"]',
    '[data-testid="confirmationSheetConfirm"]',
  ];
  
  for (const selector of closeSelectors) {
    const btn = document.querySelector(selector);
    if (btn) {
      btn.click();
      await sleep(100);
    }
  }
  
  for (let i = 0; i < 3; i++) {
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true
    }));
    await sleep(80);
  }
  
  await sleep(100);
}

// ==================== 提取推文数据 ====================
function extractTweetData(tweetElement) {
  const textElement = tweetElement.querySelector(SELECTORS.tweetText);
  const likeElement = tweetElement.querySelector(SELECTORS.likeCount);
  const retweetElement = tweetElement.querySelector(SELECTORS.retweetCount);
  const replyElement = tweetElement.querySelector('[data-testid="reply"] span span');
  
  const text = textElement?.textContent || '';
  const likes = parseCount(likeElement);
  const retweets = parseCount(retweetElement);
  const replies = parseCount(replyElement);
  const tweetId = generateTweetId(text, likes, retweets);
  
  const hasVideo = !!(
    tweetElement.querySelector('video') ||
    tweetElement.querySelector('[data-testid="videoPlayer"]') ||
    tweetElement.querySelector('[data-testid="videoComponent"]') ||
    tweetElement.querySelector('[aria-label*="video"]') ||
    tweetElement.querySelector('[aria-label*="Video"]') ||
    tweetElement.querySelector('[data-testid="tweetPhoto"] video')
  );
  
  let tweetUrl = null;
  let publishTime = null;
  let minutesAgo = null;
  
  const timeElement = tweetElement.querySelector('a[href*="/status/"] time');
  if (timeElement) {
    const datetime = timeElement.getAttribute('datetime');
    if (datetime) {
      publishTime = datetime;
      const publishDate = new Date(datetime);
      minutesAgo = Math.floor((Date.now() - publishDate.getTime()) / 60000);
    }
    if (timeElement.parentElement?.href) {
      tweetUrl = timeElement.parentElement.href;
    }
  }
  
  if (!tweetUrl) {
    const statusLink = tweetElement.querySelector('a[href*="/status/"]');
    if (statusLink?.href) {
      tweetUrl = statusLink.href;
    }
  }
  
  let authorName = null;
  let authorHandle = null;
  let isVerified = false;
  let isBlueVerified = false;
  
  const userNameElement = tweetElement.querySelector('[data-testid="User-Name"]');
  if (userNameElement) {
    const nameSpan = userNameElement.querySelector('span span');
    if (nameSpan) {
      authorName = nameSpan.textContent?.trim();
    }
    
    const handleLink = userNameElement.querySelector('a[href^="/"]');
    if (handleLink) {
      const href = handleLink.getAttribute('href');
      if (href && href.startsWith('/')) {
        authorHandle = href.substring(1).split('/')[0];
      }
    }
    
    const verifiedBadge = userNameElement.querySelector('svg[aria-label*="Verified"], svg[aria-label*="認証済み"], svg[aria-label*="已验证"], svg[data-testid="icon-verified"]');
    if (verifiedBadge) {
      isVerified = true;
      const badgeColor = verifiedBadge.querySelector('path')?.getAttribute('fill') || '';
      isBlueVerified = badgeColor.includes('#1D9BF0') || badgeColor.includes('rgb(29, 155, 240)');
    }
    
    if (!isVerified) {
      isVerified = !!(
        userNameElement.querySelector('[aria-label*="Verified"]') ||
        userNameElement.querySelector('[aria-label*="verified"]') ||
        userNameElement.querySelector('[data-testid="icon-verified"]')
      );
    }
  }
  
  const engagementRatio = likes > 0 ? ((replies + retweets) / likes * 100).toFixed(1) : 0;
  
  return {
    element: tweetElement,
    text,
    likes,
    retweets,
    replies,
    tweetId,
    language: detectLanguage(text),
    hasVideo,
    tweetUrl,
    publishTime,
    minutesAgo,
    authorName,
    authorHandle,
    isVerified,
    isBlueVerified,
    engagementRatio,
  };
}

// ==================== 检查是否为热门帖（Quote 要求更高） ====================
function isHotTweet(tweetData) {
  // 检查时间：必须在 maxTweetAge 分钟内
  if (tweetData.minutesAgo !== null && tweetData.minutesAgo > config.maxTweetAge) {
    return false;
  }
  
  // 检查互动量
  return tweetData.likes >= config.likeThreshold || 
         tweetData.retweets >= config.retweetThreshold;
}

// ==================== 通知提示 ====================
function showNotification(message, type = 'info') {
  const existing = document.querySelector('.twitter-ai-notification');
  if (existing) existing.remove();
  
  const notification = document.createElement('div');
  notification.className = `twitter-ai-notification twitter-ai-notification-${type}`;
  notification.textContent = message;
  document.body.appendChild(notification);
  
  setTimeout(() => {
    notification.classList.add('twitter-ai-notification-hide');
    setTimeout(() => notification.remove(), 300);
  }, 4000);
}

// ==================== 倒计时通知 ====================
function showCountdownNotification(message) {
  let notification = document.querySelector('.twitter-ai-countdown');
  
  if (!notification) {
    notification = document.createElement('div');
    notification.className = 'twitter-ai-notification twitter-ai-notification-warning twitter-ai-countdown';
    notification.style.cssText = 'position: fixed; bottom: 80px; right: 20px; z-index: 10001;';
    document.body.appendChild(notification);
  }
  
  notification.textContent = message;
  return notification;
}

function removeCountdownNotification() {
  const notification = document.querySelector('.twitter-ai-countdown');
  if (notification) {
    notification.classList.add('twitter-ai-notification-hide');
    setTimeout(() => notification.remove(), 300);
  }
}

// ==================== 等待上限重置 ====================
async function waitForLimitReset(remainingSeconds, currentCount, maxCount, limitType) {
  console.log(`[Twitter Auto Quote] 等待${limitType}上限重置，剩余 ${remainingSeconds} 秒`);
  
  const wasAutoRunning = isAutoRunning;
  isAutoRunning = false;
  
  const limitName = limitType === 'hour' ? '每小时' : '每日';
  showNotification(`已达到${limitName}上限 (${currentCount}/${maxCount})，等待重置...`, 'warning');
  
  let remaining = remainingSeconds;
  
  while (remaining > 0) {
    const hours = Math.floor(remaining / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    const seconds = remaining % 60;
    
    let timeStr;
    if (hours > 0) {
      timeStr = `${hours}时${minutes}分${seconds}秒`;
    } else if (minutes > 0) {
      timeStr = `${minutes}分${seconds}秒`;
    } else {
      timeStr = `${seconds}秒`;
    }
    
    showCountdownNotification(`⏳ Quote 上限 - 重置倒计时: ${timeStr}`);
    
    await sleep(1000);
    remaining--;
    
    if (remaining % 30 === 0 && !config.enabled) {
      console.log('[Twitter Auto Quote] 用户停止了自动模式，取消倒计时');
      removeCountdownNotification();
      return;
    }
  }
  
  removeCountdownNotification();
  console.log('[Twitter Auto Quote] 上限重置，准备刷新页面');
  showNotification('上限已重置，刷新页面...', 'success');
  
  await sleep(1000);
  window.location.reload();
}

// ==================== 模拟键盘输入 ====================
async function simulateTyping(element, text) {
  console.log('[Twitter Auto Quote] simulateTyping 开始, 文本长度:', text.length);
  
  const draftEditor = document.querySelector('[data-testid="tweetTextarea_0"]');
  const editableDiv = draftEditor?.querySelector('[contenteditable="true"]') ||
                      document.querySelector('[role="textbox"][contenteditable="true"]') ||
                      element.querySelector('[contenteditable="true"]') ||
                      element;
  
  console.log('[Twitter Auto Quote] 目标元素:', editableDiv?.tagName, editableDiv?.className);
  
  if (!editableDiv) {
    console.error('[Twitter Auto Quote] 找不到编辑器');
    return;
  }
  
  editableDiv.focus();
  await sleep(200);
  
  try {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', text);
    
    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer,
    });
    
    editableDiv.dispatchEvent(new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertFromPaste',
      data: text,
      dataTransfer: dataTransfer,
    }));
    
    const pasteResult = editableDiv.dispatchEvent(pasteEvent);
    console.log('[Twitter Auto Quote] paste 事件结果:', pasteResult);
    
    await sleep(300);
    
    let currentText = editableDiv.textContent || '';
    console.log('[Twitter Auto Quote] paste 后内容长度:', currentText.length);
    
    if (currentText.length >= text.length * 0.8) {
      console.log('[Twitter Auto Quote] paste 方式成功');
      return;
    }
  } catch (e) {
    console.log('[Twitter Auto Quote] paste 方式失败:', e.message);
  }
  
  console.log('[Twitter Auto Quote] 使用逐字符 + Selection 方式');
  
  editableDiv.focus();
  editableDiv.innerHTML = '';
  await sleep(100);
  
  const textNode = document.createTextNode('');
  editableDiv.appendChild(textNode);
  
  const selection = window.getSelection();
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    
    editableDiv.dispatchEvent(new KeyboardEvent('keydown', {
      key: char,
      bubbles: true,
      cancelable: true,
    }));
    
    editableDiv.dispatchEvent(new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data: char,
    }));
    
    textNode.textContent += char;
    
    range.setStart(textNode, textNode.length);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    
    editableDiv.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      cancelable: false,
      inputType: 'insertText',
      data: char,
    }));
    
    editableDiv.dispatchEvent(new KeyboardEvent('keyup', {
      key: char,
      bubbles: true,
    }));
    
    if (i % 5 === 0) {
      await sleep(10);
    }
  }
  
  await sleep(300);
  console.log('[Twitter Auto Quote] 最终内容长度:', editableDiv.textContent?.length || 0);
}

// ==================== 标记开始等待 Quote ====================
function startWaitingForQuote(tweetId) {
  console.log('[Twitter Auto Quote] 开始等待 Quote，tweetId:', tweetId);
  isWaitingForQuote = true;
  pendingTweetId = tweetId;
  cachedQuote = null;
  pendingQuoteResolve = null;
}

// ==================== 设置 Quote 回调 ====================
function setupQuoteCallback(tweetId, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    if (cachedQuote !== null) {
      console.log('[Twitter Auto Quote] 使用缓存的 Quote:', cachedQuote.text?.substring(0, 30));
      const { text, error } = cachedQuote;
      cachedQuote = null;
      isWaitingForQuote = false;
      pendingTweetId = null;
      
      if (error) {
        reject(new Error(error));
      } else if (text) {
        resolve(text);
      } else {
        reject(new Error('收到空内容'));
      }
      return;
    }
    
    pendingQuoteResolve = (text, error) => {
      pendingQuoteResolve = null;
      pendingTweetId = null;
      isWaitingForQuote = false;
      
      if (error) {
        reject(new Error(error));
      } else if (text) {
        resolve(text);
      } else {
        reject(new Error('收到空内容'));
      }
    };
    
    setTimeout(() => {
      if (pendingQuoteResolve) {
        pendingQuoteResolve = null;
        pendingTweetId = null;
        cachedQuote = null;
        isWaitingForQuote = false;
        reject(new Error('等待 AI 生成 Quote 超时'));
      }
    }, timeoutMs);
  });
}

// ==================== 在视图中查找热门推文 ====================
function findHotTweetInView() {
  const tweets = document.querySelectorAll(SELECTORS.tweet);
  
  for (const tweetElement of tweets) {
    const rect = tweetElement.getBoundingClientRect();
    const isVisible = rect.top >= 50 && rect.top <= window.innerHeight - 200;
    
    if (!isVisible) continue;
    
    const tweetData = extractTweetData(tweetElement);
    
    if (processedTweets.has(tweetData.tweetId)) continue;
    if (!isHotTweet(tweetData)) continue;
    if (!tweetData.text || tweetData.text.length < 10) continue;
    
    if (tweetData.hasVideo) {
      console.log('[Twitter Auto Quote] 跳过视频推文');
      processedTweets.add(tweetData.tweetId);
      continue;
    }
    
    if (Math.random() > config.quoteProbability) {
      console.log('[Twitter Auto Quote] 随机跳过此推文');
      processedTweets.add(tweetData.tweetId);
      continue;
    }
    
    return tweetData;
  }
  
  return null;
}

// ==================== 打开 Quote 编辑器 ====================
async function openQuoteEditor(tweetData) {
  console.log('[Twitter Auto Quote] 步骤2: 点击转推按钮');
  const retweetButton = tweetData.element.querySelector(SELECTORS.retweetButton);
  if (!retweetButton) {
    throw new Error('找不到转推按钮');
  }
  
  retweetButton.click();
  await sleep(1000);
  
  // 查找"引用推文"菜单项
  console.log('[Twitter Auto Quote] 步骤3: 查找引用推文选项');
  
  // 多种选择器尝试
  const menuSelectors = [
    '[data-testid="Dropdown"] a[href*="compose"]',
    'div[role="menu"] div[role="menuitem"]:nth-child(2)',
    'div[role="menu"] a[role="menuitem"]',
    '[role="menuitem"]',
  ];
  
  let quoteOption = null;
  
  for (const selector of menuSelectors) {
    const items = document.querySelectorAll(selector);
    for (const item of items) {
      const text = item.textContent?.toLowerCase() || '';
      // 匹配 "Quote" / "引用" / "引用推文" / "Quote Tweet"
      if (text.includes('quote') || text.includes('引用') || text.includes('引用ポスト')) {
        quoteOption = item;
        break;
      }
    }
    if (quoteOption) break;
  }
  
  // 如果没找到，尝试获取第二个菜单项（通常是引用）
  if (!quoteOption) {
    const menuItems = document.querySelectorAll('div[role="menu"] div[role="menuitem"]');
    if (menuItems.length >= 2) {
      quoteOption = menuItems[1]; // 第二项通常是引用
    }
  }
  
  if (!quoteOption) {
    // 关闭菜单
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    throw new Error('找不到引用推文选项');
  }
  
  console.log('[Twitter Auto Quote] 点击引用推文选项');
  quoteOption.click();
  await sleep(2000);
  
  // 确认编辑器打开
  const tweetInput = document.querySelector(SELECTORS.tweetInput);
  if (!tweetInput) {
    await sleep(1000);
    const tweetInput2 = document.querySelector(SELECTORS.tweetInput);
    if (!tweetInput2) {
      throw new Error('Quote 编辑器未能打开');
    }
  }
  
  console.log('[Twitter Auto Quote] Quote 编辑器已打开');
  return true;
}

// ==================== 完整的 Quote 流程 ====================
async function quoteTweet(tweetData) {
  console.log('[Twitter Auto Quote] ========== 开始 Quote 流程 ==========');
  console.log('[Twitter Auto Quote] 原推文:', tweetData.text.substring(0, 50));
  console.log('[Twitter Auto Quote] 作者:', tweetData.authorHandle, '点赞:', tweetData.likes);
  
  processedTweets.add(tweetData.tweetId);
  console.log('[Twitter Auto Quote] 标记推文 ID:', tweetData.tweetId, '已处理总数:', processedTweets.size);
  
  try {
    // 1. 滚动到推文
    console.log('[Twitter Auto Quote] 步骤1: 滚动到推文');
    tweetData.element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await sleep(1500);
    
    // 2-3. 打开 Quote 编辑器
    await openQuoteEditor(tweetData);
    
    // 4. 发送到 AI 并等待回复
    console.log('[Twitter Auto Quote] 步骤4: 发送请求到 AI');
    showNotification('正在生成 Quote 内容，请等待...', 'info');
    
    startWaitingForQuote(tweetData.tweetId);
    
    let sendResult;
    try {
      sendResult = await chrome.runtime.sendMessage({
        type: 'GENERATE_QUOTE',
        tweetText: tweetData.text,
        tweetId: tweetData.tweetId,
        language: tweetData.language,
        tweetUrl: tweetData.tweetUrl,
        metadata: {
          likes: tweetData.likes,
          retweets: tweetData.retweets,
          replies: tweetData.replies,
          minutesAgo: tweetData.minutesAgo,
          authorName: tweetData.authorName,
          authorHandle: tweetData.authorHandle,
          isVerified: tweetData.isVerified,
          isBlueVerified: tweetData.isBlueVerified,
          engagementRatio: tweetData.engagementRatio,
        },
      });
      console.log('[Twitter Auto Quote] Background 返回:', JSON.stringify(sendResult));
    } catch (e) {
      isWaitingForQuote = false;
      pendingQuoteResolve = null;
      pendingTweetId = null;
      cachedQuote = null;
      console.error('[Twitter Auto Quote] 发送消息失败:', e);
      throw new Error('无法连接到 Background: ' + e.message);
    }
    
    if (!sendResult) {
      isWaitingForQuote = false;
      pendingQuoteResolve = null;
      pendingTweetId = null;
      cachedQuote = null;
      throw new Error('Background 没有响应');
    }
    
    // 检查是否达到上限
    if (sendResult.limitReached) {
      console.log(`[Twitter Auto Quote] 达到${sendResult.limitType}上限，暂停浏览`);
      pendingQuoteResolve = null;
      pendingTweetId = null;
      
      // 关闭编辑器
      await clearPopupsAndDialogs();
      
      // 计算等待时间
      let waitSeconds;
      if (sendResult.limitType === 'hour') {
        waitSeconds = sendResult.remainingSeconds;
      } else {
        // 每日上限，等到第二天
        const now = new Date();
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        tomorrow.setHours(0, 0, 0, 0);
        waitSeconds = Math.ceil((tomorrow - now) / 1000);
      }
      
      await waitForLimitReset(waitSeconds, sendResult.currentCount, sendResult.maxCount, sendResult.limitType);
      return false;
    }
    
    if (!sendResult.success) {
      isWaitingForQuote = false;
      pendingQuoteResolve = null;
      pendingTweetId = null;
      cachedQuote = null;
      throw new Error(sendResult.error || '发送到 AI 失败');
    }
    
    // 5. 等待 AI 返回 Quote 内容
    console.log('[Twitter Auto Quote] 步骤5: 等待 AI 生成 Quote...');
    const quoteText = await setupQuoteCallback(tweetData.tweetId, 120000);
    
    console.log('[Twitter Auto Quote] 收到 Quote 内容:', quoteText.substring(0, 50));
    
    // 检查是否为跳过
    if (quoteText === '__SKIP__') {
      console.log('[Twitter Auto Quote] 内容过滤，关闭编辑器继续浏览');
      await clearPopupsAndDialogs();
      await clearPopupsAndDialogs();
      window.scrollBy(0, 400);
      await sleep(500);
      return false;
    }
    
    // 6. 确保编辑器还在
    console.log('[Twitter Auto Quote] 步骤6: 确认编辑器状态');
    let tweetInput = document.querySelector(SELECTORS.tweetInput);
    if (!tweetInput) {
      console.log('[Twitter Auto Quote] 编辑器已关闭，重新打开');
      await openQuoteEditor(tweetData);
      tweetInput = document.querySelector(SELECTORS.tweetInput);
    }
    
    if (!tweetInput) {
      throw new Error('编辑器丢失');
    }
    
    // 7. 输入 Quote 内容
    console.log('[Twitter Auto Quote] 步骤7: 输入 Quote 内容');
    showNotification('正在输入 Quote...', 'info');
    await simulateTyping(tweetInput, quoteText);
    await sleep(1000);
    
    // 8. 点击发送
    console.log('[Twitter Auto Quote] 步骤8: 等待发送按钮可用...');
    
    let sendButton = null;
    for (let i = 0; i < 20; i++) {
      sendButton = document.querySelector(SELECTORS.sendButton);
      console.log('[Twitter Auto Quote] 发送按钮状态:', sendButton ? `disabled=${sendButton.disabled}` : '未找到');
      
      if (sendButton && !sendButton.disabled) {
        break;
      }
      await sleep(500);
    }
    
    if (!sendButton) {
      throw new Error('找不到发送按钮');
    }
    
    if (sendButton.disabled) {
      console.log('[Twitter Auto Quote] 按钮仍禁用，尝试重新触发输入事件');
      const tweetInput2 = document.querySelector(SELECTORS.tweetInput);
      if (tweetInput2) {
        tweetInput2.focus();
        tweetInput2.dispatchEvent(new InputEvent('input', { bubbles: true, data: quoteText }));
        await sleep(1000);
      }
      
      sendButton = document.querySelector(SELECTORS.sendButton);
      if (!sendButton || sendButton.disabled) {
        throw new Error('发送按钮不可用，输入可能未被识别');
      }
    }
    
    console.log('[Twitter Auto Quote] 点击发送按钮');
    sendButton.click();
    quotesThisSession++;
    
    await sleep(2000);
    
    // 关闭可能残留的对话框
    await clearPopupsAndDialogs();
    
    showNotification(`Quote 发送成功！(本次: ${quotesThisSession} 条)`, 'success');
    console.log('[Twitter Auto Quote] ========== Quote 完成 ==========');
    console.log('[Twitter Auto Quote] 已处理推文数:', processedTweets.size);
    
    // 滚动离开当前推文
    window.scrollBy(0, 600);
    await sleep(1000);
    
    return true;
    
  } catch (error) {
    console.error('[Twitter Auto Quote] Quote 失败:', error.message);
    showNotification('Quote 失败: ' + error.message, 'error');
    
    await clearPopupsAndDialogs();
    
    return false;
  }
}

// ==================== 主循环 ====================
async function mainLoop() {
  console.log('[Twitter Auto Quote] 开始主循环');
  
  await clearPopupsAndDialogs();
  
  while (isAutoRunning && config.enabled) {
    await clearPopupsAndDialogs();
    
    const hotTweet = findHotTweetInView();
    
    if (hotTweet) {
      console.log('[Twitter Auto Quote] 发现热门推文，开始处理');
      
      // Quote 前等待（5-10秒，不需要太长）
      const waitBefore = Math.floor(Math.random() * 5000) + 5000;
      showNotification(`发现热门推文，${Math.round(waitBefore/1000)}秒后开始处理...`, 'info');
      await sleep(waitBefore);
      
      if (!isAutoRunning) break;
      
      await clearPopupsAndDialogs();
      
      const quoteSuccess = await quoteTweet(hotTweet);
      
      if (isAutoRunning) {
        if (quoteSuccess) {
          // Quote 成功后等待较长时间（30-60秒）
          const waitAfter = Math.floor(Math.random() * 30000) + 30000;
          console.log(`[Twitter Auto Quote] Quote 成功，等待 ${waitAfter/1000} 秒后继续`);
          showNotification(`Quote 成功！${Math.round(waitAfter/1000)} 秒后继续...`, 'success');
          await sleep(waitAfter);
        } else {
          // 跳过/失败后只等待 2-4 秒立即继续
          const waitAfter = Math.floor(Math.random() * 2000) + 2000;
          console.log(`[Twitter Auto Quote] 跳过，${waitAfter/1000} 秒后继续浏览`);
          await sleep(waitAfter);
        }
      }
      
    } else {
      const scrollDistance = Math.floor(Math.random() * 400) + 300;
      window.scrollBy({ top: scrollDistance, behavior: 'smooth' });
      console.log(`[Twitter Auto Quote] 滚动 ${scrollDistance}px`);
      
      await sleep(config.scrollInterval);
    }
  }
  
  console.log('[Twitter Auto Quote] 主循环结束');
}

// ==================== 启动/停止 ====================
function startAutoMode() {
  if (isAutoRunning) return;
  
  isAutoRunning = true;
  console.log('[Twitter Auto Quote] 启动自动 Quote 模式');
  showNotification('自动 Quote 模式已启动', 'success');
  
  mainLoop();
}

function stopAutoMode() {
  isAutoRunning = false;
  console.log('[Twitter Auto Quote] 停止自动 Quote 模式');
  showNotification('自动 Quote 模式已停止', 'warning');
}

// ==================== 消息监听 ====================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Twitter Auto Quote] 收到消息:', message.type);
  
  switch (message.type) {
    case 'FILL_QUOTE':
      console.log('[Twitter Auto Quote] FILL_QUOTE 详情:', {
        messageId: message.tweetId,
        pendingId: pendingTweetId,
        hasResolve: !!pendingQuoteResolve,
        isWaiting: isWaitingForQuote,
        text: message.text?.substring(0, 30),
        error: message.error
      });
      
      if (pendingQuoteResolve) {
        console.log('[Twitter Auto Quote] 收到 AI Quote，准备 resolve');
        const callback = pendingQuoteResolve;
        pendingQuoteResolve = null;
        pendingTweetId = null;
        isWaitingForQuote = false;
        
        if (message.error) {
          callback(null, message.error);
        } else {
          callback(message.text, null);
        }
      } else if (isWaitingForQuote) {
        console.log('[Twitter Auto Quote] API 响应太快，缓存 Quote');
        cachedQuote = {
          text: message.text,
          error: message.error,
          tweetId: message.tweetId
        };
      } else {
        console.log('[Twitter Auto Quote] 没有等待中的请求，忽略此消息');
      }
      sendResponse({ success: true });
      break;
    
    case 'CONFIG_UPDATED':
      config = { ...config, ...message.config };
      console.log('[Twitter Auto Quote] 配置已更新');
      sendResponse({ success: true });
      break;
    
    case 'START_AUTO':
      config.enabled = true;
      config.autoScroll = true;
      startAutoMode();
      sendResponse({ success: true });
      break;
    
    case 'STOP_AUTO':
      config.enabled = false;
      stopAutoMode();
      sendResponse({ success: true });
      break;
    
    case 'GET_STATUS':
      sendResponse({
        isRunning: isAutoRunning,
        quotesThisSession,
        processedCount: processedTweets.size,
      });
      break;
    
    case 'SKIP_QUOTE':
      let skipReason;
      if (message.reason === 'low_score') {
        skipReason = `评分 ${message.score} 分，跳过`;
      } else if (message.reason === 'language') {
        skipReason = '非目标语言，跳过';
      } else if (message.reason === 'category') {
        skipReason = '不属于指定话题，跳过';
      } else {
        skipReason = '不符合条件，跳过';
      }
      console.log(`[Twitter Auto Quote] SKIP_QUOTE: ${message.message || skipReason}`);
      
      (async () => {
        try {
          showNotification(skipReason, 'warning');
          
          console.log('[Twitter Auto Quote] 尝试关闭对话框...');
          
          for (let i = 0; i < 8; i++) {
            document.dispatchEvent(new KeyboardEvent('keydown', { 
              key: 'Escape', 
              code: 'Escape',
              keyCode: 27,
              which: 27,
              bubbles: true,
              cancelable: true
            }));
            await sleep(100);
          }
          
          await sleep(300);
          
          const closeSelectors = [
            '[data-testid="app-bar-close"]',
            '[aria-label="Close"]',
            '[aria-label="关闭"]',
            '[aria-label="閉じる"]',
            'div[role="dialog"] button[aria-label]',
            '[data-testid="confirmationSheetConfirm"]',
            '[data-testid="confirmationSheetCancel"]',
          ];
          
          for (const selector of closeSelectors) {
            const btn = document.querySelector(selector);
            if (btn) {
              console.log('[Twitter Auto Quote] 点击关闭按钮:', selector);
              btn.click();
              await sleep(200);
            }
          }
          
          for (let i = 0; i < 3; i++) {
            document.dispatchEvent(new KeyboardEvent('keydown', { 
              key: 'Escape', 
              code: 'Escape',
              keyCode: 27,
              which: 27,
              bubbles: true,
              cancelable: true
            }));
            await sleep(100);
          }
          
          await sleep(300);
          
          console.log('[Twitter Auto Quote] 滚动继续浏览');
          window.scrollBy(0, 500);
          await sleep(500);
          
          console.log('[Twitter Auto Quote] SKIP_QUOTE 处理完成');
          
        } catch (e) {
          console.error('[Twitter Auto Quote] 关闭对话框失败:', e);
        }
      })();
      
      if (pendingQuoteResolve) {
        console.log('[Twitter Auto Quote] 通知等待中的 Promise');
        const callback = pendingQuoteResolve;
        pendingQuoteResolve = null;
        pendingTweetId = null;
        isWaitingForQuote = false;
        callback('__SKIP__', null);
      } else if (isWaitingForQuote) {
        console.log('[Twitter Auto Quote] 缓存跳过信号');
        cachedQuote = {
          text: '__SKIP__',
          error: null,
          tweetId: pendingTweetId
        };
      } else {
        console.log('[Twitter Auto Quote] 没有等待中的 Promise');
      }
      sendResponse({ success: true });
      break;
  }
  
  return true;
});

// ==================== 初始化 ====================
async function init() {
  console.log('[Twitter Auto Quote] 初始化...');
  
  const result = await chrome.storage.local.get(['botConfig']);
  if (result.botConfig) {
    config = { ...config, ...result.botConfig };
  }
  
  chrome.runtime.sendMessage({ type: 'TWITTER_READY' });
  
  if (config.enabled && config.autoScroll) {
    setTimeout(() => startAutoMode(), 3000);
  }
  
  console.log('[Twitter Auto Quote] 初始化完成');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
